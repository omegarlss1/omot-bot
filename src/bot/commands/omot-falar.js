const { SlashCommandBuilder, PermissionFlagsBits, AttachmentBuilder } = require('discord.js');
const { listarFrases, obterFrase } = require('../../features/voz/catalogo');
const { tocarNaCall } = require('../../features/voz/voz');

// Bastidores: voz oficial do Ômot (frases em cache, sem síntese ao vivo).
module.exports = {
  data: new SlashCommandBuilder()
    .setName('omot-falar')
    .setDescription('Ômot fala uma frase aprovada (bastidores)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((opcao) => opcao
      .setName('frase')
      .setDescription('Frase do catálogo')
      .setRequired(true)
      .addChoices(...listarFrases().map((f) => ({ name: f.titulo, value: f.id }))))
    .addStringOption((opcao) => opcao
      .setName('destino')
      .setDescription('Onde falar')
      .setRequired(true)
      .addChoices(
        { name: 'Na minha call', value: 'call' },
        { name: 'Arquivo neste canal', value: 'arquivo' },
        { name: 'Arquivo na minha DM', value: 'dm' }
      )),

  async execute(interaction) {
    if (!interaction.member?.permissions?.has?.('Administrator')) {
      return interaction.reply({ content: 'Só administradores podem mandar o Ômot falar.', flags: 64 });
    }
    const fraseId = interaction.options.getString('frase');
    const destino = interaction.options.getString('destino');
    const frase = obterFrase(fraseId);
    if (!frase) return interaction.reply({ content: 'Frase não encontrada.', flags: 64 });

    if (destino === 'call') {
      const canalVoz = interaction.member?.voice?.channel;
      const resultado = await tocarNaCall({ guild: interaction.guild, canalVoz, fraseId });
      return interaction.reply({
        content: resultado.ok
          ? `🎙️ Entrando na call para falar: ${frase.titulo}`
          : resultado.motivo,
        flags: 64
      });
    }

    const anexo = new AttachmentBuilder(frase.caminhoMp3, { name: `omot-${frase.id}.mp3` });
    if (destino === 'dm') {
      try {
        await interaction.user.send({ content: `🎙️ ${frase.titulo}`, files: [anexo] });
        return interaction.reply({ content: 'Mandei na sua DM.', flags: 64 });
      } catch {
        return interaction.reply({ content: 'Não consegui mandar DM (talvez esteja fechada).', flags: 64 });
      }
    }
    return interaction.reply({ content: `🎙️ ${frase.titulo}`, files: [anexo] });
  }
};
