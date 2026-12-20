// Vigia de check-in: lembretes (abertura, faltando 5 min, vencimento) e
// decisão ao vencer a tolerância conforme as regras de Alex:
// x1 Discord ausente = W.O. automático; x1 WhatsApp/manual ou dupla
// ausência ou capitão 2x2+ ausente = revisão do organizador.
const Partida = require('../../../db/models/partida');
const Time = require('../../../db/models/time');
const Campeonato = require('../../../db/models/campeonato');
const { decidirCheckInVencido, origemLado, capitaoDoTime, textoWhatsApp } = require('./torreControle');
const { registrarWO, abrirRevisaoWO } = require('./checkin');

function mencoesCapitaes(timeA, timeB) {
  return [timeA, timeB].map((time) => {
    const capitao = capitaoDoTime(time);
    return capitao && origemLado(time) === 'DISCORD' ? `<@${capitao.userId}>` : null;
  }).filter(Boolean).join(' ');
}

async function avisar(client, campeonato, partida, timeA, timeB, texto) {
  const canalId = partida.canalDiscordId || campeonato?.canais?.organizador;
  if (!canalId || !client) return;
  const canal = await client.channels.fetch(canalId).catch(() => null);
  if (canal?.isTextBased?.()) await canal.send({ content: texto }).catch(() => {});
}

async function varrerCheckIns(client, agora = new Date()) {
  const partidas = await Partida.find({
    status: 'AGUARDANDO_CHECKIN',
    timeA: { $ne: null },
    timeB: { $ne: null },
    'janelaCheckIn.inicio': { $lte: new Date(agora.getTime() + 6 * 60 * 1000) }
  }).limit(100).lean();
  let acoes = 0;
  for (const partida of partidas) {
    const [campeonato, timeA, timeB] = await Promise.all([
      Campeonato.findById(partida.campeonatoId).lean(),
      Time.findById(partida.timeA).lean(),
      Time.findById(partida.timeB).lean()
    ]);
    if (!campeonato || !timeA || !timeB) continue;
    const inicio = new Date(partida.janelaCheckIn.inicio);
    const fim = new Date(partida.janelaCheckIn.fim);
    const faltando = [
      partida.checkIns?.timeA?.fez ? null : timeA,
      partida.checkIns?.timeB?.fez ? null : timeB
    ].filter(Boolean);
    if (!faltando.length) continue;
    const confronto = `${timeA.nome || 'Time A'} x ${timeB.nome || 'Time B'}`;
    const lembretes = partida.lembretesCheckIn || {};
    const marcar = async (campo) => Partida.updateOne({ _id: partida._id }, { $set: { [`lembretesCheckIn.${campo}`]: true } });

    if (agora >= inicio && agora <= fim && !lembretes.abertura) {
      await marcar('abertura'); acoes += 1;
      await avisar(client, campeonato, partida, timeA, timeB,
        `✅ **Check-in aberto** — ${confronto}. ${mencoesCapitaes(timeA, timeB)} confirmem presença no card da partida até <t:${Math.floor(fim / 1000)}:t>.`);
    }
    if (agora <= fim && fim - agora <= 5 * 60 * 1000 && !lembretes.cincoMin) {
      await marcar('cincoMin'); acoes += 1;
      const textosWhats = faltando.filter((t) => origemLado(t) === 'WHATSAPP')
        .map((t) => `\n📱 Texto p/ WhatsApp (${t.nome || 'manual'}): ${textoWhatsApp({ campeonato, partida, time: t, adversario: t === timeA ? timeB : timeA })}`).join('');
      await avisar(client, campeonato, partida, timeA, timeB,
        `⏰ **Check-in vence em 5 min** — ${confronto}. Falta confirmar: ${faltando.map((t) => t.nome || 'time').join(', ')}. ${mencoesCapitaes(...faltando)}${textosWhats}`);
    }
    if (agora > fim) {
      const decisao = decidirCheckInVencido({ campeonato, partida, timeA, timeB, agora });
      if (decisao.acao === 'wo_automatico') {
        const vencedor = decisao.vencedorLado === 'A' ? timeA : timeB;
        await registrarWO({
          partidaId: partida._id, timeVencedorId: vencedor._id,
          motivo: decisao.motivo, declaranteId: 'sistema-checkin', juiz: true
        }).catch(() => {});
        acoes += 1;
        await avisar(client, campeonato, partida, timeA, timeB,
          `🚫 **W.O. registrado** — ${confronto}. ${decisao.motivo} Vitória de **${vencedor.nome || 'time vencedor'}**.`);
      } else if (decisao.acao === 'revisao_manual' || decisao.acao === 'revisao_dupla') {
        const { ok } = await abrirRevisaoWO(partida._id, decisao.motivo);
        if (ok) {
          acoes += 1;
          await avisar(client, campeonato, partida, timeA, timeB,
            `⚠️ **Check-in vencido, em revisão** — ${confronto}. ${decisao.motivo} Organizador decide pelo painel.`);
        }
      }
    }
  }
  return { verificadas: partidas.length, acoes };
}

function agendarMonitorCheckIn(client) {
  const rodar = () => varrerCheckIns(client).catch((err) => console.error('[checkin-monitor]', err.message));
  rodar();
  const timer = setInterval(rodar, 60 * 1000);
  timer.unref?.();
  return timer;
}

module.exports = { varrerCheckIns, agendarMonitorCheckIn };
