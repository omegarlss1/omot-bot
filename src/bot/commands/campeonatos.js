const { SlashCommandBuilder } = require('discord.js');
const { listarCampeonatosAbertos } = require('../../features/hub/painelHub');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('campeonatos')
    .setDescription('Mostra os campeonatos com inscrições abertas'),
  async execute(interaction) {
    const content = await listarCampeonatosAbertos(interaction.guildId);
    return interaction.reply({ content, flags: 64 });
  }
};
