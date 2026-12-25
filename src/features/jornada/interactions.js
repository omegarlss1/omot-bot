const {
  ActionRowBuilder, EmbedBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle
} = require('discord.js');
const JornadaMembro = require('../../db/models/jornadaMembro');
const PerfilMembro = require('../../db/models/perfilMembro');
const { responderEfemero } = require('../hub/efemero');
const {
  ETAPAS, calcularEtapa, barraProgresso, proximaAcao, diasParticipacao,
  dadosMinimosCompletos, gerarCodigoPareamento, precisaToque48h
} = require('./service');

const { configEnv, resolverEstruturaJornada } = require('./estrutura');

const COR_OMEGA = 0xC9A227;

// Estrutura do servidor: env tem prioridade; sem env, o Ômot resolve
// cargos/canal por nome exato na guild (estrutura.js), ligando na
// estrutura real sem duplicar nada. Sem estrutura encontrada, a jornada
// funciona no banco e na tela; nada é criado sem o desenho mandar.
function configJornada() {
  return configEnv();
}

async function obterJornada(guildId, userId) {
  let jornada = await JornadaMembro.findOne({ guildId, userId });
  if (!jornada) jornada = await JornadaMembro.create({ guildId, userId });
  return jornada;
}

async function sincronizarEtapa(jornada, interaction) {
  const etapa = calcularEtapa(jornada);
  if (jornada.etapa !== etapa) {
    jornada.historico.push({ de: jornada.etapa, para: etapa, em: new Date() });
    jornada.etapa = etapa;
    if (etapa === 'membro') jornada.missaoAvaliacao75 = true;
    await jornada.save();
    await aplicarCargo(interaction, etapa).catch(() => null);
  }
  return etapa;
}

async function aplicarCargo(interaction, etapa) {
  const cfg = await resolverEstruturaJornada(interaction?.guild).catch(() => configJornada());
  const cargoId = {
    curioso: cfg.cargoCuriosoId,
    aspirante: cfg.cargoAspiranteId,
    membro: cfg.cargoMembroId
  }[etapa];
  if (!cargoId || !interaction?.member?.roles?.add) return false;
  await interaction.member.roles.add(cargoId);
  return true;
}

function buildMinhaJornada(jornada) {
  const { etapa, pct, barra } = barraProgresso(jornada);
  const atual = ETAPAS.find((e) => e.id === etapa);
  const linhasEtapas = ETAPAS.map((e) => {
    const marca = e.id === etapa ? '▶' : (ETAPAS.indexOf(e) < ETAPAS.indexOf(atual) ? '✅' : '🔒');
    return `${marca} ${e.emoji} **${e.nome}**`;
  });
  const embed = new EmbedBuilder()
    .setTitle('🧭 Minha Jornada — ÔMEGA')
    .setColor(COR_OMEGA)
    .setDescription([
      `Você está em: ${atual.emoji} **${atual.nome}**`,
      `\`${barra}\` ${pct}%`,
      '',
      ...linhasEtapas,
      '',
      `🎯 **Próxima ação:** ${proximaAcao(jornada)}`,
      etapa !== 'visitante'
        ? `📅 Participações em dias diferentes: **${diasParticipacao(jornada)}**`
        : ''
    ].filter(Boolean).join('\n'))
    .setFooter({ text: 'Ômot • sua jornada é por atitude, nunca por habilidade' });

  const botoes = [];
  if (etapa === 'visitante') {
    botoes.push(
      new ButtonBuilder().setCustomId('jornada_aderir').setLabel('Quero aderir à Ômega').setEmoji('🏛️').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('jornada_conhecer').setLabel('Conhecer a Ômega').setEmoji('🏛️').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('jornada_desbloqueia').setLabel('O que desbloqueia').setEmoji('🔓').setStyle(ButtonStyle.Secondary)
    );
  } else {
    if (!jornada.simboloAssumidoEm) {
      botoes.push(new ButtonBuilder().setCustomId('jornada_simbolo').setLabel('Assumir o símbolo Ω').setStyle(ButtonStyle.Success));
    }
    if (etapa === 'aspirante' || (etapa === 'curioso' && jornada.simboloAssumidoEm)) {
      botoes.push(new ButtonBuilder().setCustomId('jornada_dados_minimos').setLabel('Completar dados mínimos').setEmoji('📋').setStyle(ButtonStyle.Primary));
    }
    botoes.push(
      new ButtonBuilder().setCustomId('jornada_parear').setLabel('Parear WhatsApp').setEmoji('📱').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('jornada_desbloqueia').setLabel('O que desbloqueia').setEmoji('🔓').setStyle(ButtonStyle.Secondary)
    );
  }
  const rows = [];
  for (let i = 0; i < botoes.length; i += 3) {
    rows.push(new ActionRowBuilder().addComponents(botoes.slice(i, i + 3)));
  }
  return { embeds: [embed], components: rows };
}

async function onMinhaJornada(interaction) {
  const jornada = await obterJornada(interaction.guildId, interaction.user.id);
  jornada.ultimoRetornoEm = new Date();
  await jornada.save();
  await sincronizarEtapa(jornada, interaction);
  return responderEfemero(interaction, buildMinhaJornada(jornada));
}

function buildModalApresentacao() {
  const modal = new ModalBuilder()
    .setCustomId('jornada_modal_apresentacao')
    .setTitle('Apresentação curta — ÔMEGA');
  const campo = (id, label, required, max = 60) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(id).setLabel(label)
      .setStyle(TextInputStyle.Short).setRequired(required).setMaxLength(max)
  );
  modal.addComponents(
    campo('nick', 'Seu nick no jogo', true, 32),
    campo('rank', 'Seu rank (ex.: Diamante)', true, 32),
    campo('local', 'Estado/país (opcional)', false, 48),
    campo('quemTrouxe', 'Quem te trouxe pra Ômega?', false, 48)
  );
  return modal;
}

async function onAderir(interaction) {
  return interaction.showModal(buildModalApresentacao());
}

async function onApresentacao(interaction) {
  const jornada = await obterJornada(interaction.guildId, interaction.user.id);
  jornada.apresentacao = {
    nick: interaction.fields.getTextInputValue('nick').trim(),
    rank: interaction.fields.getTextInputValue('rank').trim(),
    local: interaction.fields.getTextInputValue('local').trim() || null,
    quemTrouxe: interaction.fields.getTextInputValue('quemTrouxe').trim() || null,
    em: jornada.apresentacao?.em || new Date()
  };
  jornada.ultimoRetornoEm = new Date();
  if (!jornada.codigoPareamento) jornada.codigoPareamento = gerarCodigoPareamento();
  await jornada.save();
  const etapa = await sincronizarEtapa(jornada, interaction);

  // Apresentação visível no #primeiros-passos, se o canal já estiver
  // configurado. Sem canal, nada é postado em lugar errado.
  const { canalCuriososId } = await resolverEstruturaJornada(interaction.guild)
    .catch(() => configJornada());
  if (canalCuriososId && interaction.guild) {
    const canal = await interaction.guild.channels.fetch(canalCuriososId).catch(() => null);
    if (canal?.send) {
      const a = jornada.apresentacao;
      await canal.send([
        `🌱 **Nova apresentação na Ômega!**`,
        `**${a.nick}** • rank ${a.rank}${a.local ? ` • ${a.local}` : ''}`,
        a.quemTrouxe ? `Chegou pela mão de: ${a.quemTrouxe}` : 'Chegou por conta própria — recebe bem!',
        `(<@${interaction.user.id}>)`
      ].join('\n')).catch(() => null);
    }
  }

  const payload = buildMinhaJornada(jornada);
  payload.content = etapa === 'curioso'
    ? '🌱 Apresentação feita! Você está **Chegando** agora — o #primeiros-passos e o hub são seus.'
    : '✅ Apresentação registrada!';
  return responderEfemero(interaction, payload);
}

async function onConhecer(interaction) {
  return responderEfemero(interaction, {
    content: [
      '🏛️ **A Ômega** é uma comunidade de Rocket League Sideswipe feita por amigos desde 07/01/2024.',
      'A missão: representar a comunidade, incluir milhares de jogadores e trazer de volta quem parou — gente boa e ativa, com limites pra toxicidade.',
      'Aqui ninguém é pai de ninguém: a organização monta a estrutura, a comunidade devolve paciência e respeito.',
      'Quando quiser entrar de verdade, toca em **Quero aderir à Ômega** na Minha Jornada.'
    ].join('\n'),
    embeds: [], components: []
  });
}

async function onDesbloqueia(interaction) {
  return responderEfemero(interaction, {
    content: [
      '🔓 **O que cada etapa desbloqueia**',
      '👀 **Visitante** — vitrine: boas-vindas, regras, avisos e a história da Ômega.',
      '🌱 **Chegando** — #primeiros-passos, Procurar Players, casual e x1 casual, avisos só do que você pode jogar.',
      'Ω **Aspirante** — perfil em construção, prévia do banner oficial e casual com oficiais.',
      '🏛️ **Membro Ômega** — geral, calls oficiais, rankings, busca de perfis, campeonato oficial, banner oficial e post de Novo Membro.'
    ].join('\n'),
    embeds: [], components: []
  });
}

async function onSimbolo(interaction) {
  const jornada = await obterJornada(interaction.guildId, interaction.user.id);
  if (!jornada.simboloAssumidoEm) {
    jornada.simboloAssumidoEm = new Date();
    await jornada.save();
  }
  const etapa = await sincronizarEtapa(jornada, interaction);
  const payload = buildMinhaJornada(jornada);
  payload.content = etapa === 'aspirante'
    ? 'Ω Símbolo assumido — você é **Aspirante**! Falta completar os dados mínimos pra virar Membro.'
    : 'Ω Símbolo registrado! Participa em 2 dias diferentes e você vira Aspirante.';
  return responderEfemero(interaction, payload);
}

async function onDadosMinimos(interaction) {
  const jornada = await obterJornada(interaction.guildId, interaction.user.id);
  const perfil = await PerfilMembro.findOne({
    guildId: interaction.guildId, userId: interaction.user.id
  }).lean().catch(() => null);
  if (!dadosMinimosCompletos(perfil)) {
    return responderEfemero(interaction, {
      content: '📋 Ainda faltam dados mínimos no seu perfil (nick, nome, estado/país e rank). Abre **Meu Perfil** no hub, completa lá e volta aqui.',
      embeds: [], components: []
    });
  }
  if (!jornada.dadosMinimosEm) {
    jornada.dadosMinimosEm = new Date();
    await jornada.save();
  }
  const etapa = await sincronizarEtapa(jornada, interaction);
  const payload = buildMinhaJornada(jornada);
  // Post de Novo Membro: porte segurado por Alex — não dispara aqui ainda.
  payload.content = etapa === 'membro'
    ? '🏛️ **Você é Membro Ômega!** Primeira missão: sua avaliação de 75 indicadores no perfil — sem pressa, ela não é barreira.'
    : '📋 Dados mínimos completos! Com símbolo assumido e 2 dias de participação, a virada acontece.';
  return responderEfemero(interaction, payload);
}

async function onParear(interaction) {
  const jornada = await obterJornada(interaction.guildId, interaction.user.id);
  if (!jornada.codigoPareamento) {
    jornada.codigoPareamento = gerarCodigoPareamento();
    await jornada.save();
  }
  return responderEfemero(interaction, {
    content: [
      '📱 **Pareamento WhatsApp → Discord**',
      `Seu código: \`${jornada.codigoPareamento}\``,
      'Guarda esse código: ele liga sua apresentação do WhatsApp a esta conta do Discord, sem refazer cadastro.',
      jornada.whatsappPareadoEm ? '✅ WhatsApp já pareado.' : 'O pareamento fecha quando a frente WhatsApp ligar o grupo de entrada.'
    ].join('\n'),
    embeds: [], components: []
  });
}

// Monitor do toque único de 48h. Roda de hora em hora, manda no máximo
// uma DM por pessoa que começou e não voltou.
async function verificarToques48h(client, modelo = JornadaMembro) {
  const candidatas = await modelo.find({
    'apresentacao.em': { $ne: null },
    toque48hEnviadoEm: null,
    etapa: { $ne: 'membro' }
  }).limit(50);
  let enviados = 0;
  for (const jornada of candidatas) {
    if (!precisaToque48h(jornada)) continue;
    const user = await client.users.fetch(jornada.userId).catch(() => null);
    if (!user) continue;
    const ok = await user.send(
      '🌱 Oi! Aqui é o Ômot, da Ômega. Sua jornada começou e a arena continua aberta pra você — '
      + 'quando quiser, abre o hub e toca em **Minha Jornada** pra ver sua próxima ação. Sem cobrança, no seu ritmo. Ω'
    ).then(() => true).catch(() => false);
    if (ok) {
      jornada.toque48hEnviadoEm = new Date();
      await jornada.save();
      enviados += 1;
    }
  }
  return enviados;
}

function agendarToque48h(client) {
  const rodar = () => verificarToques48h(client).catch((err) => {
    console.error('Erro no monitor de toque 48h da jornada:', err?.message);
  });
  const timer = setInterval(rodar, 60 * 60 * 1000);
  if (timer.unref) timer.unref();
  return timer;
}

// Participação real (LFG, call, casual) alimenta a jornada: conta o dia,
// atualiza retorno e promove quando o critério fecha. Best-effort.
async function registrarParticipacaoMembro(guildId, userId, tipo) {
  try {
    const { registrarParticipacao } = require('./service');
    const jornada = await obterJornada(guildId, userId);
    registrarParticipacao(jornada, tipo);
    await jornada.save();
    const etapa = calcularEtapa(jornada);
    if (jornada.etapa !== etapa) {
      jornada.historico.push({ de: jornada.etapa, para: etapa, em: new Date() });
      jornada.etapa = etapa;
      if (etapa === 'membro') jornada.missaoAvaliacao75 = true;
      await jornada.save();
    }
    return jornada;
  } catch (err) {
    console.error('[jornada] falha ao registrar participação:', err?.message);
    return null;
  }
}

function register(registry) {
  registry.button('hub_btn_jornada', onMinhaJornada);
  registry.button('jornada_aderir', onAderir);
  registry.button('jornada_conhecer', onConhecer);
  registry.button('jornada_desbloqueia', onDesbloqueia);
  registry.button('jornada_simbolo', onSimbolo);
  registry.button('jornada_dados_minimos', onDadosMinimos);
  registry.button('jornada_parear', onParear);
  registry.modal('jornada_modal_apresentacao', onApresentacao);
}

module.exports = {
  register,
  buildMinhaJornada,
  buildModalApresentacao,
  configJornada,
  verificarToques48h,
  agendarToque48h,
  registrarParticipacaoMembro
};
