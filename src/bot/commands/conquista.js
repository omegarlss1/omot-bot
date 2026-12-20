const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { CONQUISTAS, conquistaPorId } = require('../../features/conquistas/catalogo');
const { registrarConquista } = require('../../features/conquistas/motor');
const ConquistaMembro = require('../../db/models/conquistaMembro');
const { registrarAuditoria } = require('../../features/campeonato/services/organizadorExtras');
const { hasPermissaoAdmin } = require('../../features/perfil/validation');

// Concessão/revogação manual de conquista pela staff, com auditoria.
// Fundador Original é só da Direção: exige Administrator de verdade.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('conquista')
    .setDescription('Staff: concede ou revoga uma conquista do Mural')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub
      .setName('conceder')
      .setDescription('Acende uma conquista no mural de um membro')
      .addUserOption((o) => o.setName('membro').setDescription('Quem recebe').setRequired(true))
      .addStringOption((o) => o.setName('conquista').setDescription('Nome da conquista').setRequired(true).setAutocomplete(true))
      .addIntegerOption((o) => o.setName('quantidade').setDescription('Quanto somar (repetíveis)').setMinValue(1).setMaxValue(100))
      .addStringOption((o) => o.setName('evidencia').setDescription('Link/print validado, se houver').setMaxLength(300)))
    .addSubcommand((sub) => sub
      .setName('revogar')
      .setDescription('Apaga uma conquista do mural de um membro')
      .addUserOption((o) => o.setName('membro').setDescription('De quem apagar').setRequired(true))
      .addStringOption((o) => o.setName('conquista').setDescription('Nome da conquista').setRequired(true).setAutocomplete(true))),

  async autocomplete(interaction) {
    const termo = String(interaction.options.getFocused() || '').toLowerCase();
    const opcoes = CONQUISTAS
      .filter((c) => !termo || c.nome.toLowerCase().includes(termo) || c.categoria.toLowerCase().includes(termo))
      .slice(0, 25)
      .map((c) => ({ name: `${c.numero}. ${c.nome} (${c.categoria})`.slice(0, 100), value: c.id }));
    return interaction.respond(opcoes);
  },

  async execute(interaction) {
    if (!hasPermissaoAdmin(interaction.member)) {
      return interaction.reply({ content: '❌ Só a staff mexe no Mural de Conquistas.', flags: 64 });
    }
    const sub = interaction.options.getSubcommand();
    const membro = interaction.options.getUser('membro');
    const def = conquistaPorId(interaction.options.getString('conquista'));
    if (!def) {
      return interaction.reply({ content: '❌ Conquista não encontrada — escolhe da lista do autocomplete.', flags: 64 });
    }
    if (def.numero === 183 && !interaction.member?.permissions?.has?.('Administrator')) {
      return interaction.reply({ content: '❌ Fundador Original é decisão só da Direção (Administrator).', flags: 64 });
    }

    if (sub === 'conceder') {
      const quantidade = interaction.options.getInteger('quantidade') || 1;
      const evidencia = interaction.options.getString('evidencia') || null;
      const doc = await registrarConquista({
        guildId: interaction.guildId,
        userId: membro.id,
        conquistaId: def.id,
        quantidade,
        origem: 'manual-staff',
        evidencia
      });
      await registrarAuditoria({
        guildId: interaction.guildId,
        atorId: interaction.user.id,
        acao: 'conceder_conquista',
        alvoTipo: 'membro',
        alvoId: membro.id,
        detalhes: `${def.nome}${def.repetivel ? ` x${doc?.contador || quantidade}` : ''}`
      });
      return interaction.reply({
        content: `✨ **${def.nome}** acesa no mural de ${membro}${def.repetivel ? ` (contador: x${doc?.contador || quantidade})` : ''}.`,
        flags: 64
      });
    }

    const removida = await ConquistaMembro.findOneAndDelete({
      guildId: interaction.guildId, userId: membro.id, conquistaId: def.id
    });
    await registrarAuditoria({
      guildId: interaction.guildId,
      atorId: interaction.user.id,
      acao: 'revogar_conquista',
      alvoTipo: 'membro',
      alvoId: membro.id,
      detalhes: def.nome
    });
    return interaction.reply({
      content: removida
        ? `🔒 **${def.nome}** apagada do mural de ${membro}.`
        : `ℹ️ ${membro} não tinha **${def.nome}** acesa.`,
      flags: 64
    });
  }
};
