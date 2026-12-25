const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const ArteMembro = require('../../db/models/arteMembro');
const PerfilMembro = require('../../db/models/perfilMembro');
const { visaoOrganizacao } = require('../../features/arte/service');

// Organização: fila da arte de membro sem expor dado privado.
// Instagram é publicação manual no app (foto+música não vai via API):
// aqui a arte/legenda/música ficam prontas e a publicação é marcada.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('arte-membro')
    .setDescription('Organização: fila da arte de membro e pacote do Instagram')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) => s.setName('fila').setDescription('Contagem por estado e fila de publicação'))
    .addSubcommand((s) => s.setName('pacote').setDescription('Legenda e música prontas de um membro aprovado')
      .addUserOption((o) => o.setName('membro').setDescription('Membro aprovado na fila').setRequired(true)))
    .addSubcommand((s) => s.setName('publicada').setDescription('Marca a arte como publicada manualmente no Instagram')
      .addUserOption((o) => o.setName('membro').setDescription('Membro publicado').setRequired(true))),
  async execute(interaction) {
    if (!interaction.member?.permissions?.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: '❌ Só a organização (Administrator).', flags: 64 });
    }
    const sub = interaction.options.getSubcommand();
    if (sub === 'fila') {
      const todos = await ArteMembro.find({ guildId: interaction.guildId }).lean();
      const { contagem, fila } = visaoOrganizacao(todos);
      const estados = Object.entries(contagem).map(([e, n]) => `• ${e}: ${n}`).join('\n') || '• nenhum rascunho';
      const filaTexto = fila.length
        ? fila.map((f) => `${f.posicao}. <@${f.userId}> — prévia v${f.previaVersao ?? '-'}${f.temMusica ? ' 🎵' : ''}`).join('\n')
        : 'Fila vazia.';
      return interaction.reply({ content: `🎨 **Arte de membro**\n${estados}\n\n**Fila de publicação**\n${filaTexto}`, flags: 64 });
    }
    const membro = interaction.options.getUser('membro');
    const arte = await ArteMembro.findOne({ guildId: interaction.guildId, userId: membro.id });
    if (!arte) return interaction.reply({ content: '⚠️ Esse membro não tem arte em andamento.', flags: 64 });
    if (sub === 'pacote') {
      if (arte.estado !== 'aprovada-na-fila' || !arte.instagram?.prontaEm) {
        return interaction.reply({ content: `⚠️ Arte ainda não aprovada na fila (estado: ${arte.estado}).`, flags: 64 });
      }
      const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: membro.id }).lean().catch(() => null);
      return interaction.reply({
        content: [
          `📦 **Pacote Instagram — ${perfil?.nick_principal || membro.username}** (publicar manualmente no app, anexando a música)`,
          `🎵 Música: ${arte.instagram.musicaTexto || 'sem música'}`,
          '📝 Legenda pronta:',
          '```',
          arte.instagram.legenda || '',
          '```'
        ].join('\n'),
        flags: 64
      });
    }
    // publicada
    if (arte.estado !== 'aprovada-na-fila') {
      return interaction.reply({ content: `⚠️ Só marca publicada quem está aprovado na fila (estado: ${arte.estado}).`, flags: 64 });
    }
    arte.estado = 'publicada';
    arte.instagram.publicadaEm = new Date();
    arte.instagram.publicadaPor = interaction.user.id;
    await arte.save();
    return interaction.reply({ content: `✅ Arte de <@${membro.id}> marcada como publicada. Ω`, flags: 64 });
  }
};
