const { SlashCommandBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');
const { embedCentralCampeonatos } = require('../../features/campeonato/embeds');
const config = require('../../config');
const PainelCentralCampeonatos = require('../../db/models/painelCentralCampeonatos');

const ASSET_DIR = path.join(__dirname, '..', '..', 'features', 'campeonato', 'assets');

function temPermissaoOrganizador(member) {
  if (!member) return false;
  if (member.permissions?.has?.('Administrator')) return true;
  const orgRoleId = config.campeonato.cargoOrganizacaoId;
  return member.roles?.cache?.has?.(orgRoleId) || false;
}

async function buildPayload() {
  const e = embedCentralCampeonatos();
  const components = (e.components || []).map((row) => {
    const actionRow = new ActionRowBuilder();
    for (const btn of row) {
      actionRow.addComponents(
        new ButtonBuilder()
          .setCustomId(btn.custom_id)
          .setLabel(btn.label)
          .setStyle(btn.style === 3 ? ButtonStyle.Success : btn.style)
          .setEmoji(btn.emoji.name)
      );
    }
    return actionRow;
  });
  const imageNames = ['trofeu_dourado', 'omega_logo'];
  const files = await Promise.all(imageNames.map(async (name) => {
    const svg = await fs.readFile(path.join(ASSET_DIR, `${name}.svg`));
    const png = await sharp(svg).png().toBuffer();
    return new AttachmentBuilder(png, { name: `${name}.png` });
  }));
  return { embeds: e.embeds, components, files };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('painel-campeonato')
    .setDescription('Publica ou atualiza a Central de Campeonatos (painel único)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addBooleanOption((opt) => opt
      .setName('silencioso')
      .setDescription('Não envia confirmação efêmera (default: false)')
      .setRequired(false)
    ),

  async execute(interaction) {
    if (!temPermissaoOrganizador(interaction.member)) {
      return interaction.reply({
        content: '❌ Apenas `@OrganizadorCamps` ou administradores podem postar o painel de campeonato.',
        flags: 64
      });
    }
    await interaction.deferReply({ flags: 64 });
    try {
      const payload = await buildPayload();
      // Um único painel Central vivo: se já existe um registrado e a
      // mensagem continua no servidor, atualiza ela no lugar em vez de
      // postar outra cópia. Para mover de canal, apague a mensagem antiga
      // e rode o comando no canal novo.
      const registro = await PainelCentralCampeonatos.findOne({ guildId: interaction.guildId }).catch(() => null);
      if (registro) {
        const canal = await interaction.guild.channels.fetch(registro.canalId).catch(() => null);
        const mensagem = canal?.messages
          ? await canal.messages.fetch(registro.mensagemId).catch(() => null)
          : null;
        if (mensagem) {
          await mensagem.edit(payload);
          return interaction.editReply({
            content: `✅ Central de Campeonatos atualizada no painel existente: ${mensagem.url}`
          });
        }
      }
      const mensagem = await interaction.channel.send(payload);
      await PainelCentralCampeonatos.findOneAndUpdate(
        { guildId: interaction.guildId },
        { $set: { canalId: interaction.channelId, mensagemId: mensagem.id } },
        { upsert: true }
      );
      return interaction.editReply({
        content: `✅ Central de Campeonatos publicada: ${mensagem.url}`
      });
    } catch (err) {
      console.error('ERRO /painel-campeonato:', err);
      return interaction.editReply({ content: `❌ Erro: ${err.message}`, flags: 64 });
    }
  },
  buildPayload
};
