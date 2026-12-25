const { SlashCommandBuilder } = require('discord.js');

// Nome público decidido por Alex (25/12/2026): só "Perfil".
// /ficha segue como atalho legado invisível, sem quebrar costume.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('perfil')
    .setDescription('Abre seu Perfil de membro'),
  async execute(interaction) {
    const { onIniciarFicha } = require('../../features/perfil/interactions');
    if (typeof onIniciarFicha !== 'function') {
      return interaction.reply({ content: '👤 Abre o hub do Ômot e toca em Meu Perfil.', flags: 64 });
    }
    return onIniciarFicha(interaction);
  }
};
