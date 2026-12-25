const { ActionRowBuilder, EmbedBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const Campeonato = require('../../db/models/campeonato');
const PainelVivo = require('../../db/models/painelVivo');
const { deferirPainelMutavel, mostrarPainelMutavel } = require('./efemero');

const COR_OMEGA = 0xC9A227; // dourado ÔMEGA

function buildHub() {
  const embed = new EmbedBuilder()
    .setTitle('Ω ÔMEGA — Hub do Ômot')
    .setDescription([
      '🏛️ Bem-vindo à arena! Tudo que você precisa está aqui, num toque só.',
      '',
      '👤 **Meu Perfil** — seu perfil de membro',
      '🎨 **Continuar minha arte** — sua arte de membro, salva do ponto onde parou',
      '🏆 **Campeonatos** — o que está com inscrições abertas',
      '🎮 **Procurar Time** — chama a galera pra jogar',
      '🔊 **Call temporária** — sua sala de voz na hora',
      '🔎 **Buscar Jogador** — acha qualquer membro',
      '🧭 **Minha Jornada** — onde você está na Ômega e sua próxima ação',
      '🛡️ **Denunciar** — passou do limite? Relato anônimo, em privado',
      '🔑 **Conta e histórico** — trocou de conta ou fez história antes? Cola aqui',
      '🆘 **Ajuda** — travou em algo? Começa aqui'
    ].join('\n'))
    .setColor(COR_OMEGA)
    .setFooter({ text: 'Ômot • painel único — sempre aqui, sem caçar mensagem fixada' });

  const linha1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('btn_iniciar_ficha').setLabel('Meu Perfil').setEmoji('👤').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('hub_btn_campeonatos').setLabel('Campeonatos').setEmoji('🏆').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('btn_abrir_modal_jogar').setLabel('Procurar Time').setEmoji('🎮').setStyle(ButtonStyle.Primary)
  );
  const linha2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('hub_btn_call').setLabel('Call temporária').setEmoji('🔊').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('btn_abrir_busca_nick').setLabel('Buscar Jogador').setEmoji('🔎').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('hub_btn_ajuda').setLabel('Ajuda').setEmoji('🆘').setStyle(ButtonStyle.Secondary)
  );
  const linha3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('hub_btn_jornada').setLabel('Minha Jornada').setEmoji('🧭').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('hub_btn_rankings').setLabel('Rankings').setEmoji('📊').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('hub_btn_denunciar').setLabel('Denunciar').setEmoji('🛡️').setStyle(ButtonStyle.Secondary)
  );
  const linha4 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('hub_btn_conta').setLabel('Conta e histórico').setEmoji('🔑').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('hub_btn_arte').setLabel('Continuar minha arte').setEmoji('🎨').setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [embed], components: [linha1, linha2, linha3, linha4] };
}

function buildPainelLfg() {
  const embed = new EmbedBuilder()
    .setTitle('🎮 Procurar Time — ÔMEGA')
    .setDescription('Quer jogar agora? Toca em **Chama Time**, escolhe o jogo e quantas vagas faltam — o Ômot avisa a galera.')
    .setColor(COR_OMEGA)
    .setFooter({ text: 'Ômot • este painel se mantém sempre no fim da conversa' });
  const linha = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('btn_abrir_modal_jogar').setLabel('Chama Time').setEmoji('🎮').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('btn_iniciar_ficha').setLabel('Meu Perfil').setEmoji('👤').setStyle(ButtonStyle.Secondary)
  );
  return { embeds: [embed], components: [linha] };
}

const BUILDERS = { hub: buildHub, lfg: buildPainelLfg };

// Publica ou atualiza o painel registrado do tipo no canal. Nunca duplica:
// se a mensagem registrada existe no mesmo canal, edita; se sumiu, reposta
// e atualiza o registro.
async function publicarPainel(canal, guildId, tipo, modelo = PainelVivo) {
  const payload = BUILDERS[tipo]();
  const registro = await modelo.findOne({ guildId, canalId: canal.id, tipo }).catch(() => null);
  if (registro?.mensagemId) {
    const existente = await canal.messages.fetch(registro.mensagemId).catch(() => null);
    if (existente) {
      await existente.edit(payload);
      return { mensagem: existente, editado: true };
    }
  }
  const mensagem = await canal.send(payload);
  await modelo.findOneAndUpdate(
    { guildId, canalId: canal.id, tipo },
    { guildId, canalId: canal.id, tipo, mensagemId: mensagem.id, mensagensDesdePainel: 0 },
    { upsert: true, new: true }
  );
  return { mensagem, editado: false };
}

async function listarCampeonatosAbertos(guildId) {
  const campeonatos = await Campeonato.find({
    status: 'INSCRICOES_ABERTAS',
    guildId,
    $or: [{ dataLimiteInscricoes: null }, { dataLimiteInscricoes: { $gte: new Date() } }]
  }).sort({ criadoEm: -1 }).lean();
  if (!campeonatos.length) {
    return '🏆 Nenhum campeonato com inscrições abertas agora. Fica de olho nos avisos — quando abrir, aparece aqui.';
  }
  const linhas = campeonatos.map((c) => {
    const canal = c.canais?.inscricoes ? ` → <#${c.canais.inscricoes}>` : '';
    return `• **${c.nome}** (${c.modo || ''} ${c.rank || ''})${canal}`;
  });
  return `🏆 **Campeonatos com inscrições abertas (${campeonatos.length})**\n${linhas.join('\n')}\n\nToca no canal de inscrições pra entrar.`;
}

async function onHubCampeonatos(interaction) {
  // Painel estático + mutável efêmera abaixo, editada no lugar.
  await deferirPainelMutavel(interaction);
  const content = await listarCampeonatosAbertos(interaction.guildId).catch(() => '🏆 Não consegui listar agora — tenta de novo em instantes.');
  return mostrarPainelMutavel(interaction, { content, embeds: [], components: [] });
}

async function onHubCall(interaction) {
  const gatilhos = interaction.client.stores?.gatilhos;
  const canais = gatilhos ? [...gatilhos.canais] : [];
  const lista = canais.length
    ? canais.map((id) => `• <#${id}> (${gatilhos.tipo(id) === 'diversos' ? 'Jogos Diversos' : 'RL SideSwipe'})`).join('\n')
    : '• os canais de voz marcados como gatilho na categoria de calls';
  await deferirPainelMutavel(interaction);
  return mostrarPainelMutavel(interaction, {
    content: `🔊 **Call temporária**\nEntra num canal-gatilho que o Ômot cria sua sala na hora e te move pra ela:\n${lista}\n\nA sala some sozinha quando esvazia.`,
    embeds: [], components: []
  });
}

async function onHubAjuda(interaction) {
  await deferirPainelMutavel(interaction);
  return mostrarPainelMutavel(interaction, {
    content: [
      '🆘 **Ajuda rápida**',
      '• **Perfil:** botão Meu Perfil aqui no hub.',
      '• **Jogar agora:** Procurar Time chama a galera; Call temporária cria sua sala.',
      '• **Campeonato:** botão Campeonatos mostra os abertos; dentro do campeonato, o botão 🆘 do card chama a organização.',
      '• **Outra coisa:** chama um admin no canal de ajuda do servidor — sem vergonha, a gente resolve junto.'
    ].join('\n'),
    embeds: [], components: []
  });
}

function registerHub(registry) {
  registry.button('hub_btn_campeonatos', onHubCampeonatos);
  registry.button('hub_btn_call', onHubCall);
  registry.button('hub_btn_ajuda', onHubAjuda);
}

module.exports = { buildHub, buildPainelLfg, publicarPainel, listarCampeonatosAbertos, registerHub, BUILDERS };
