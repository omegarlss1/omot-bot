const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { publicarPainel } = require('../../features/hub/painelHub');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('painel-hub')
    .setDescription('Publica/atualiza o hub do Ômot neste canal (painel único, nunca duplica)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    await interaction.deferReply({ flags: 64 });
    try {
      const { editado } = await publicarPainel(interaction.channel, interaction.guildId, 'hub');
      return interaction.editReply(editado
        ? '✅ Hub atualizado no painel existente.'
        : '✅ Hub publicado e registrado como painel único deste canal.');
    } catch (err) {
      console.error('ERRO /painel-hub:', err);
      return interaction.editReply(`❌ Erro: ${err.message}`);
    }
  }
};
