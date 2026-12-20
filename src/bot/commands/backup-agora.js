const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { executarBackup, configurado } = require('../../features/backup/backup');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('backup-agora')
    .setDescription('Faz agora um backup criptografado do banco do Ômot')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async execute(interaction) {
    if (!interaction.member?.permissions?.has?.('Administrator')) {
      return interaction.reply({ content: 'Só administradores podem pedir backup.', flags: 64 });
    }
    if (!configurado()) {
      return interaction.reply({
        content: 'Backup ainda não configurado: faltam BACKUP_CHANNEL_ID e/ou BACKUP_ENCRYPTION_KEY no ambiente.',
        flags: 64
      });
    }
    await interaction.deferReply({ flags: 64 });
    const resultado = await executarBackup(interaction.client, 'manual');
    return interaction.editReply(
      resultado.ok
        ? `Backup feito: ${resultado.totalDocs} documentos, ${(resultado.bytes / 1024).toFixed(1)} KB. Arquivo postado no canal de bastidores.`
        : `Backup não saiu: ${resultado.motivo}`
    );
  }
};
