const { SlashCommandBuilder } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ficha')
    .setDescription('Abre seu Perfil de membro'),
  async execute(interaction) {
    const { onIniciarFicha } = require('../../features/perfil/interactions');
    if (typeof onIniciarFicha !== 'function') {
      return interaction.reply({ content: '👤 Abre o hub do Ômot e toca em Meu Perfil.', flags: 64 });
    }
    return onIniciarFicha(interaction);
  }
};
