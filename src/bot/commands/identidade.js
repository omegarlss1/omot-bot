const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const Solicitacao = require('../../db/models/solicitacaoIdentidade');
const { decidirSolicitacao, desvincularDisputa, pessoaDoDiscord } = require('../../features/identidade/service');
const { iniciarVinculo } = require('../../features/identidade/direcao');
// Direção: pedidos privados de troca de conta / reivindicação.
// Aprovar é validação humana; conflito nunca transfere automático.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('identidade')
    .setDescription('Direção: troca de conta e reivindicação de histórico')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('pendentes').setDescription('Lista pedidos aguardando decisão'))
    .addSubcommand((s) => s.setName('vincular').setDescription('Vincula membro ao histórico por busca e clique')
      .addUserOption((o) => o.setName('membro').setDescription('Quem entrou no Discord').setRequired(true)))
    .addSubcommand((s) => s.setName('desfazer').setDescription('Desfaz vínculo (só direção, com motivo)')
      .addUserOption((o) => o.setName('membro').setDescription('Conta vinculada').setRequired(true))
      .addStringOption((o) => o.setName('motivo').setDescription('Motivo registrado').setRequired(true).setMaxLength(300)))
    .addSubcommand((s) => s.setName('decidir').setDescription('Aprova ou recusa um pedido')
      .addStringOption((o) => o.setName('id').setDescription('ID do pedido (da lista)').setRequired(true))
      .addBooleanOption((o) => o.setName('aprovar').setDescription('Aprovar?').setRequired(true))),
  async execute(interaction) {
    if (!interaction.member?.permissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: '❌ Só a direção (Administrator).', flags: 64 });
    }
    const sub = interaction.options.getSubcommand();
    if (sub === 'vincular') return iniciarVinculo(interaction, interaction.options.getUser('membro').id);
    if (sub === 'desfazer') {
      const membro = interaction.options.getUser('membro');
      const pessoaId = await pessoaDoDiscord({ guildId: interaction.guildId, discordId: membro.id });
      const r = pessoaId
        ? await desvincularDisputa({ guildId: interaction.guildId, pessoaId, discordId: membro.id, atorId: interaction.user.id })
        : { ok: false, motivo: 'sem-vinculo' };
      return interaction.reply({ content: r.ok ? '✅ Vínculo desfeito e auditado; histórico voltou a aguardando vínculo.' : `⚠️ Não deu: ${r.motivo}.`, flags: 64 });
    }
    if (sub === 'pendentes') {
      const lista = await Solicitacao.find({ guildId: interaction.guildId, status: 'pendente', tipo: { $ne: 'codigo-troca' } })
        .sort({ createdAt: 1 }).limit(20).lean();
      const texto = lista.length ? lista.map((s) =>
        `• \`${s._id}\` ${s.tipo} de <@${s.solicitanteDiscordId}> nick antigo: ${s.nickHistorico || '-'}${s.pessoaAlvoId ? ' (histórico localizado)' : ''}\n  prova: ${String(s.prova || '').slice(0, 200)}`
      ).join('\n') : 'Nenhum pedido pendente. Ω';
      return interaction.reply({ content: `Ω **Pedidos de identidade**\n${texto}`, flags: 64 });
    }
    const r = await decidirSolicitacao({
      guildId: interaction.guildId,
      solicitacaoId: interaction.options.getString('id'),
      aprovar: interaction.options.getBoolean('aprovar'),
      atorId: interaction.user.id
    });
    return interaction.reply({
      content: r.ok ? `✅ Pedido ${r.status}.` : `⚠️ Não deu: ${r.motivo}. Nada foi transferido.`,
      flags: 64
    });
  }
};
