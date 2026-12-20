const fs = require('fs');
const { obterFrase } = require('./catalogo');

// Voz do Ômot em call: toca Ogg Opus pré-codificado (passthrough), sem
// ffmpeg nem encoder nativo na hospedagem. Fila por guild, cooldown entre
// falas e saída da call ao terminar a fila.
const COOLDOWN_MS = 10_000;
const FILA_MAX = 3;
const STATUS_AO_VIVO = ['AGUARDANDO_PLACAR', 'EM_DISPUTA_ORGANIZADOR'];

const filas = new Map(); // guildId -> { itens: [], tocando: bool, ultimoFim: ts }

function estadoGuild(guildId) {
  if (!filas.has(guildId)) filas.set(guildId, { itens: [], tocando: false, ultimoFim: 0 });
  return filas.get(guildId);
}

async function campeonatoAoVivo(guildId, PartidaModel) {
  const Partida = PartidaModel || require('../../db/models/partida');
  const partida = await Partida.findOne({ guildId, status: { $in: STATUS_AO_VIVO } }).lean();
  return Boolean(partida);
}

// Validações puras, separadas para teste.
function validarPedido({ fraseId, canalVoz, permissoesBot, aoVivo, estado, agora = Date.now() }) {
  const frase = obterFrase(fraseId);
  if (!frase) return { ok: false, motivo: 'Frase não encontrada no catálogo da voz.' };
  if (!fs.existsSync(frase.caminhoOpus)) return { ok: false, motivo: 'Arquivo de voz não encontrado no servidor.' };
  if (!canalVoz) return { ok: false, motivo: 'Entre numa call primeiro, aí eu entro e falo lá.' };
  if (permissoesBot && (!permissoesBot.connect || !permissoesBot.speak)) {
    return { ok: false, motivo: 'Não tenho permissão de conectar/falar nessa call.' };
  }
  if (aoVivo) return { ok: false, motivo: 'Tem partida ao vivo agora; não vou interromper. Chama de novo quando acabar.' };
  if (estado.itens.length >= FILA_MAX) return { ok: false, motivo: 'Fila de falas cheia, espera um pouquinho.' };
  const espera = COOLDOWN_MS - (agora - estado.ultimoFim);
  if (!estado.tocando && estado.ultimoFim && espera > 0) {
    return { ok: false, motivo: `Calma, acabei de falar. Tenta de novo em ${Math.ceil(espera / 1000)}s.` };
  }
  return { ok: true, frase };
}

async function tocarNaCall({ guild, canalVoz, fraseId, PartidaModel }) {
  const estado = estadoGuild(guild.id);
  const permissoes = canalVoz?.permissionsFor?.(guild.members.me);
  const validacao = validarPedido({
    fraseId,
    canalVoz,
    permissoesBot: permissoes
      ? { connect: permissoes.has('Connect'), speak: permissoes.has('Speak') }
      : null,
    aoVivo: await campeonatoAoVivo(guild.id, PartidaModel),
    estado
  });
  if (!validacao.ok) return validacao;

  estado.itens.push(validacao.frase);
  if (!estado.tocando) {
    // Não bloqueia a resposta do comando; a fila anda em segundo plano.
    processarFila(guild, canalVoz).catch((erro) => {
      console.error('[Voz] fila falhou:', erro?.message);
      estado.tocando = false;
      estado.itens = [];
    });
  }
  return { ok: true, frase: validacao.frase, posicao: estado.itens.length };
}

async function processarFila(guild, canalVoz) {
  const estado = estadoGuild(guild.id);
  estado.tocando = true;
  const {
    joinVoiceChannel, createAudioPlayer, createAudioResource,
    AudioPlayerStatus, VoiceConnectionStatus, entersState, StreamType
  } = require('@discordjs/voice');

  const conexao = joinVoiceChannel({
    channelId: canalVoz.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: true
  });
  try {
    await entersState(conexao, VoiceConnectionStatus.Ready, 15_000);
    const player = createAudioPlayer();
    conexao.subscribe(player);
    while (estado.itens.length) {
      const frase = estado.itens.shift();
      const recurso = createAudioResource(fs.createReadStream(frase.caminhoOpus), {
        inputType: StreamType.OggOpus
      });
      player.play(recurso);
      await entersState(player, AudioPlayerStatus.Playing, 5_000).catch(() => {});
      await entersState(player, AudioPlayerStatus.Idle, (frase.duracaoSeg + 10) * 1000);
      estado.ultimoFim = Date.now();
    }
  } finally {
    estado.tocando = false;
    estado.ultimoFim = Date.now();
    try { conexao.destroy(); } catch { /* já saiu */ }
  }
}

module.exports = {
  COOLDOWN_MS, FILA_MAX, STATUS_AO_VIVO,
  estadoGuild, campeonatoAoVivo, validarPedido, tocarNaCall
};
