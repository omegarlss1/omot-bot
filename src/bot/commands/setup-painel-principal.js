const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { publicarPainel } = require('../../features/hub/painelHub');

// Alias legado de /painel-hub. Antes este comando criava hub + mensagem de
// funcionalidade pública compartilhada (e apagava as mensagens registradas);
// agora só publica/atualiza o hub único, sem mensagem de funcionalidade e
// sem apagar nada. Manter o nome evita quebrar o hábito de quem já usa e
// dispensa re-registrar comandos para aposentar o slash.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('setup-painel-principal')
    .setDescription('Publica/atualiza o hub do Ômot neste canal (painel único, alias de /painel-hub)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    await interaction.deferReply({ flags: 64 });
    try {
      const { editado } = await publicarPainel(interaction.channel, interaction.guildId, 'hub');
      return interaction.editReply(editado
        ? '✅ Hub atualizado no painel existente.'
        : '✅ Hub publicado e registrado como painel único deste canal.');
    } catch (err) {
      console.error('ERRO /setup-painel-principal:', err);
      return interaction.editReply(`❌ Erro: ${err.message}`);
    }
  }
};
