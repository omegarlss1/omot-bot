const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const Denuncia = require('../../db/models/denuncia');
const LimitacaoParticipacao = require('../../db/models/limitacaoParticipacao');
const { CATEGORIAS, categoriaPorId } = require('../../features/denuncias/categorias');
const {
  denunciasDoAlvo, limitacaoAtivaDe, formatarDataBR, anonimizarTexto
} = require('../../features/denuncias/service');
const { statusDenuncias } = require('../../features/denuncias/canalDirecao');
const {
  ehDirecao, montarTextoLista, agruparPorAlvo, montarDmLimitacao,
  aplicarLimitacao, registrarRestaurativa, desbloquear, defesasPendentes
} = require('../../features/denuncias/direcao');

// Direção apenas (Administrator): lista/contagem de denúncias sem
// denunciante, limitação sem exposição, defesa e caminho de volta.
// Todas as respostas são efêmeras.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('denuncias')
    .setDescription('Direção: denúncias anônimas, limitação e caminho de volta')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) => sub
      .setName('lista')
      .setDescription('Contagem e relatos anonimizados (sem membro = visão geral)')
      .addUserOption((o) => o.setName('membro').setDescription('De quem conferir'))
      .addStringOption((o) => o.setName('nick').setDescription('Nick denunciado, se não resolveu para conta').setMaxLength(64)))
    .addSubcommand((sub) => sub
      .setName('limitar')
      .setDescription('Limita a participação oficial e avisa por DM, sem exposição')
      .addUserOption((o) => o.setName('membro').setDescription('Quem será limitado').setRequired(true))
      .addStringOption((o) => o.setName('categoria').setDescription('Fato por categoria').setRequired(true)
        .addChoices(...CATEGORIAS.map((c) => ({ name: `${c.rotulo} (${c.severidade})`, value: c.id })))))
    .addSubcommand((sub) => sub
      .setName('defesas')
      .setDescription('Defesas enviadas por quem está limitado'))
    .addSubcommand((sub) => sub
      .setName('restaurativa')
      .setDescription('Registra a ação restaurativa do caminho de volta')
      .addUserOption((o) => o.setName('membro').setDescription('Quem fez a ação').setRequired(true))
      .addStringOption((o) => o.setName('descricao').setDescription('O que foi feito').setRequired(true).setMaxLength(300)))
    .addSubcommand((sub) => sub
      .setName('desbloquear')
      .setDescription('Encerra a limitação (prazo + restaurativa, ou motivo registrado)')
      .addUserOption((o) => o.setName('membro').setDescription('Quem volta').setRequired(true))
      .addStringOption((o) => o.setName('motivo').setDescription('Só para desbloquear antes do caminho completo').setMaxLength(300))),

  async execute(interaction) {
    if (!ehDirecao(interaction.member)) {
      return interaction.reply({ content: '❌ Só a direção (Administrator) acessa denúncias.', flags: 64 });
    }
    const sub = interaction.options.getSubcommand();
    try {
      if (sub === 'lista') return await lista(interaction);
      if (sub === 'limitar') return await limitar(interaction);
      if (sub === 'defesas') return await defesas(interaction);
      if (sub === 'restaurativa') return await restaurativa(interaction);
      if (sub === 'desbloquear') return await desbloquearCmd(interaction);
    } catch (err) {
      console.error('[denuncias] falha no comando da direção:', { name: err?.name, code: err?.code });
      const payload = { content: '❌ Não consegui concluir. Tenta de novo em instantes.', flags: 64 };
      return interaction.deferred || interaction.replied
        ? interaction.followUp(payload) : interaction.reply(payload);
    }
    return null;
  }
};

async function lista(interaction) {
  const membro = interaction.options.getUser('membro');
  const nick = interaction.options.getString('nick');
  if (!membro && !nick) {
    const status = statusDenuncias();
    const ativas = await Denuncia.find({ guildId: interaction.guildId, status: 'ativa' })
      .sort({ createdAt: -1 }).limit(200).lean();
    const grupos = agruparPorAlvo(ativas);
    const limitacoes = await LimitacaoParticipacao.find({
      guildId: interaction.guildId, status: 'ativa'
    }).sort({ fimEm: 1 }).lean();
    const linhas = [
      '🛡️ **Denúncias — visão geral da direção**',
      `Configuração: segredo do hash ${status.segredoConfigurado ? '✅ configurado' : '⛔ AUSENTE (denúncia desligada)'}`
        + ` · canal da direção ${status.canalResolvido ? '✅ resolvido e privado' : `⚠️ não resolvido (${status.motivo})`}`,
      `Alertas pendentes (sem canal para postar): **${ativas.filter((d) => d.alertaPendente).length}**`,
      ''
    ];
    if (grupos.length) {
      linhas.push('**Alvos com denúncias ativas (90 dias):**');
      for (const g of grupos.slice(0, 15)) {
        const s = g.contagem.severidades;
        linhas.push(
          `• **${anonimizarTexto(g.alvoNick)}**${g.alvoUserId ? ` (<@${g.alvoUserId}>)` : ' (nick não resolvido)'}`
          + ` — grave ${s.grave.pessoas}/4 · média ${s.media.pessoas}/6 · leve ${s.leve.pessoas}/8`
          + (g.alertasPendentes ? ` · ${g.alertasPendentes} alerta(s) pendente(s)` : '')
        );
      }
    } else {
      linhas.push('Nenhuma denúncia ativa.');
    }
    if (limitacoes.length) {
      linhas.push('', '**Limitações ativas:**');
      for (const l of limitacoes) {
        linhas.push(
          `• <@${l.userId}> (${l.severidade}, ${categoriaPorId(l.categoria)?.rotulo || l.categoria})`
          + ` até ${formatarDataBR(l.fimEm)} · defesa ${l.defesaEm ? 'recebida' : 'não'}`
          + ` · restaurativa ${l.restaurativa?.em ? 'ok' : 'pendente'}`
        );
      }
    }
    linhas.push('', 'Detalhe: `/denuncias lista membro:@pessoa` ou `nick:...`. Quem denunciou é anônimo de verdade.');
    return interaction.reply({ content: linhas.join('\n').slice(0, 1900), flags: 64 });
  }

  const denuncias = await denunciasDoAlvo({
    guildId: interaction.guildId,
    alvoUserId: membro?.id || null,
    alvoNick: nick || null
  });
  const limitacaoAtiva = membro
    ? await limitacaoAtivaDe(interaction.guildId, membro.id) : null;
  return interaction.reply({
    content: montarTextoLista({
      alvoRotulo: membro ? `<@${membro.id}>` : `nick "${anonimizarTexto(nick)}"`,
      denuncias,
      limitacaoAtiva
    }),
    flags: 64
  });
}

async function limitar(interaction) {
  const membro = interaction.options.getUser('membro');
  const categoriaId = interaction.options.getString('categoria');
  const resultado = await aplicarLimitacao({
    guildId: interaction.guildId,
    userId: membro.id,
    categoriaId,
    aplicadaPor: interaction.user.id
  });
  if (!resultado.ok) {
    return interaction.reply({ content: `❌ ${resultado.mensagem}`, flags: 64 });
  }
  const { limitacao } = resultado;
  let dmOk = false;
  try {
    const usuario = await interaction.client.users.fetch(membro.id);
    await usuario.send(montarDmLimitacao(limitacao));
    dmOk = true;
  } catch { /* DM fechada: direção avisa em privado */ }
  limitacao.dmEnviada = dmOk;
  await limitacao.save().catch(() => null);
  return interaction.reply({
    content: [
      `⏸️ **${membro} limitado** (${limitacao.severidade}, ${limitacao.prazoDias} dias${limitacao.reincidencia ? ', reincidência' : ''}) até **${formatarDataBR(limitacao.fimEm)}**.`,
      dmOk
        ? 'DM enviada com fato por categoria, defesa em 7 dias e caminho de volta.'
        : '⚠️ DM não entregue (fechada). Avisa a pessoa em privado, sem expor: fato por categoria, prazo, defesa e caminho de volta.',
      'Inscrição em campeonato oficial pausada até o desbloqueio registrado. Nada foi anunciado.'
    ].join('\n'),
    flags: 64
  });
}

async function defesas(interaction) {
  const listaDefesas = await defesasPendentes(interaction.guildId);
  if (!listaDefesas.length) {
    return interaction.reply({ content: '📩 Nenhuma defesa aguardando leitura.', flags: 64 });
  }
  const linhas = ['📩 **Defesas recebidas** (sem nenhum dado de quem denunciou)'];
  for (const l of listaDefesas.slice(0, 5)) {
    linhas.push(
      '',
      `• <@${l.userId}> — limitação ${l.severidade} até ${formatarDataBR(l.fimEm)}, defesa em ${formatarDataBR(l.defesaEm)}:`,
      anonimizarTexto(l.defesaTexto).slice(0, 600)
    );
  }
  linhas.push('', 'Para reverter/encurtar: `/denuncias desbloquear` com o motivo registrado.');
  return interaction.reply({ content: linhas.join('\n').slice(0, 1900), flags: 64 });
}

async function restaurativa(interaction) {
  const membro = interaction.options.getUser('membro');
  const resultado = await registrarRestaurativa({
    guildId: interaction.guildId,
    userId: membro.id,
    descricao: interaction.options.getString('descricao'),
    registradaPor: interaction.user.id
  });
  if (!resultado.ok) {
    return interaction.reply({ content: `❌ ${resultado.mensagem}`, flags: 64 });
  }
  const { limitacao } = resultado;
  const prazoCumprido = new Date(limitacao.fimEm).getTime() <= Date.now();
  return interaction.reply({
    content: `🌱 Ação restaurativa de ${membro} registrada. `
      + (prazoCumprido
        ? 'Prazo já cumprido: pode desbloquear com `/denuncias desbloquear`.'
        : `Falta cumprir o prazo até **${formatarDataBR(limitacao.fimEm)}** para desbloquear.`),
    flags: 64
  });
}

async function desbloquearCmd(interaction) {
  const membro = interaction.options.getUser('membro');
  const resultado = await desbloquear({
    guildId: interaction.guildId,
    userId: membro.id,
    por: interaction.user.id,
    motivo: interaction.options.getString('motivo')
  });
  if (!resultado.ok) {
    return interaction.reply({ content: `❌ ${resultado.mensagem}`, flags: 64 });
  }
  try {
    const usuario = await interaction.client.users.fetch(membro.id);
    await usuario.send({
      content: 'Ω **ÔMEGA** — sua participação oficial está liberada de novo. '
        + 'Obrigado por cumprir o caminho de volta. Bora jogar junto! 🎮'
    });
  } catch { /* DM fechada não trava o desbloqueio */ }
  return interaction.reply({
    content: `✅ **${membro} desbloqueado**${resultado.antecipado ? ' (antes do caminho completo, motivo registrado)' : ''}. `
      + 'Contador de denúncias zerado; fica só o registro interno para reincidência.',
    flags: 64
  });
}
