const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { publicarPainel } = require('../../features/hub/painelHub');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('painel-lfg')
    .setDescription('Publica/atualiza o painel Procurar Time (se mantém no fim da conversa)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  async execute(interaction) {
    await interaction.deferReply({ flags: 64 });
    try {
      const { editado } = await publicarPainel(interaction.channel, interaction.guildId, 'lfg');
      return interaction.editReply(editado
        ? '✅ Painel Procurar Time atualizado no existente.'
        : '✅ Painel Procurar Time publicado — ele se mantém no fim da conversa.');
    } catch (err) {
      console.error('ERRO /painel-lfg:', err);
      return interaction.editReply(`❌ Erro: ${err.message}`);
    }
  }
};
