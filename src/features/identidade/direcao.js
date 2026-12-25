// Caminho A/B aprovados: direção escolhe pessoas por busca+clique,
// ID interno nunca digitado nem exibido. Conferência lado a lado,
// fundamento em select, confirmar/cancelar, DM ao membro.
const { ActionRowBuilder, EmbedBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder, PermissionFlagsBits } = require('discord.js');
const { responderEfemero } = require('../hub/efemero');
const svc = require('./service');
const PerfilMembro = require('../../db/models/perfilMembro');
const COR = 0xC9A227;
const sessoes = new Map(); // adminId -> { discordId, pessoaId, fundamentos, solicitacaoId }
const ROTULOS = {
  'reconheco-pessoalmente': 'Reconheço pessoalmente',
  'whatsapp-conhecido': 'Contato conhecido no WhatsApp',
  'controle-nick-jogo': 'Controle do nick no jogo provado',
  'aval-vinculado': 'Aval de membro vinculado'
};
const ehDirecao = (i) => Boolean(i.member?.permissions?.has(PermissionFlagsBits.Administrator));

async function iniciarVinculo(interaction, discordId, solicitacaoId = null) {
  sessoes.set(interaction.user.id, { discordId: String(discordId), solicitacaoId });
  const modal = new ModalBuilder().setCustomId('identidade_dir_modal_busca').setTitle('Buscar histórico por nick');
  modal.addComponents(new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId('termo').setLabel('Nick da época ou alias').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(64)));
  return interaction.showModal(modal);
}
async function onModalBusca(interaction) {
  if (!ehDirecao(interaction)) return responderEfemero(interaction, { content: '❌ Só a direção.', embeds: [], components: [] });
  const sessao = sessoes.get(interaction.user.id);
  if (!sessao) return responderEfemero(interaction, { content: '⚠️ Sessão expirada. Roda /identidade vincular de novo.', embeds: [], components: [] });
  const termo = interaction.fields.getTextInputValue('termo');
  const candidatos = await svc.buscarHistoricas({ guildId: interaction.guildId, termo });
  if (!candidatos.length) return responderEfemero(interaction, { content: `🔎 Nenhum histórico aguardando vínculo com “${termo}”. Confere o nick da época.`, embeds: [], components: [] });
  const select = new StringSelectMenuBuilder().setCustomId('identidade_dir_select_candidato')
    .setPlaceholder('Escolha o registro histórico certo')
    .addOptions(candidatos.map((c) => ({
      label: `${c.nomeExibicao || 'Sem nome'}${c.bloqueada ? ' — já vinculada ⛔' : ''}`.slice(0, 100),
      description: `${c.aliases.join(', ') || 'sem aliases'} • ${c.titulos} título(s), ${c.edicoes} edição(ões) • ${c.status}`.slice(0, 100),
      value: c.pessoaId
    })));
  return responderEfemero(interaction, {
    embeds: [new EmbedBuilder().setTitle('🏛️ Qual registro é essa pessoa?').setColor(COR)
      .setDescription(`Busca por “${termo}” — aguardando vínculo primeiro. Já vinculada aparece bloqueada.`)],
    components: [new ActionRowBuilder().addComponents(select)]
  });
}
async function onSelectCandidato(interaction) {
  if (!ehDirecao(interaction)) return responderEfemero(interaction, { content: '❌ Só a direção.', embeds: [], components: [] });
  const sessao = sessoes.get(interaction.user.id);
  if (!sessao) return responderEfemero(interaction, { content: '⚠️ Sessão expirada.', embeds: [], components: [] });
  sessao.pessoaId = interaction.values[0];
  const registro = await svc.resumoHistorica({ guildId: interaction.guildId, pessoaId: sessao.pessoaId }).catch(() => null);
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: sessao.discordId }).lean().catch(() => null);
  const fundamento = new StringSelectMenuBuilder().setCustomId('identidade_dir_select_fundamento')
    .setPlaceholder('Fundamento da decisão (pode marcar mais de um)')
    .setMinValues(1).setMaxValues(4)
    .addOptions(svc.FUNDAMENTOS.map((f) => ({ label: ROTULOS[f], value: f })));
  return responderEfemero(interaction, {
    embeds: [new EmbedBuilder().setTitle('⚖️ Conferência — é a mesma pessoa?').setColor(COR).setDescription([
      `**Discord atual:** <@${sessao.discordId}>${perfil?.nick_principal ? ` • perfil: ${perfil.nick_principal}` : ' • sem perfil ainda'}`,
      `**Registro histórico:** ${registro?.nomeExibicao || 'histórico'} • aliases: ${registro?.aliases.join(', ') || '-'} • ${registro?.titulos ?? '?'} título(s), ${registro?.edicoes ?? '?'} edição(ões) • ${registro?.status || ''}`,
      '',
      'Confirmar funde a pessoa provisória no histórico: cargos/perfil reaplicados, auditoria com seu nome e fundamento, membro avisado por DM.',
      'Título/pódio exige **duas evidências** marcadas.'
    ].join('\n'))],
    components: [
      new ActionRowBuilder().addComponents(fundamento),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('identidade_dir_confirmar').setLabel('Confirmar vínculo').setEmoji('✅').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('identidade_dir_cancelar').setLabel('Cancelar').setStyle(ButtonStyle.Secondary)
      )
    ]
  });
}
async function onSelectFundamento(interaction) {
  const sessao = sessoes.get(interaction.user.id);
  if (sessao) sessao.fundamentos = interaction.values;
  return responderEfemero(interaction, { content: `Fundamento marcado: ${interaction.values.map((f) => ROTULOS[f]).join(' + ')}. Agora confirma ou cancela acima.`, embeds: [], components: [] });
}
async function onConfirmar(interaction) {
  if (!ehDirecao(interaction)) return responderEfemero(interaction, { content: '❌ Só a direção.', embeds: [], components: [] });
  const sessao = sessoes.get(interaction.user.id);
  if (!sessao?.pessoaId) return responderEfemero(interaction, { content: '⚠️ Sessão expirada.', embeds: [], components: [] });
  const r = await svc.vincularManualDirecao({
    guildId: interaction.guildId, discordId: sessao.discordId, pessoaId: sessao.pessoaId,
    fundamentos: sessao.fundamentos || [], atorId: interaction.user.id
  });
  if (!r.ok) {
    const msgs = {
      'evidencias-insuficientes-podio': '⚠️ Histórico com pódio/título exige duas evidências. Marca mais um fundamento.',
      'ja-vinculada-conflito': '⛔ Esse registro já está vinculado a outra conta. Conflito é manual — nada foi transferido.',
      'sem-fundamento': '⚠️ Marca o fundamento antes de confirmar.'
    };
    return responderEfemero(interaction, { content: msgs[r.motivo] || `⚠️ Não deu: ${r.motivo}.`, embeds: [], components: [] });
  }
  await PerfilMembro.updateOne({ guildId: interaction.guildId, userId: sessao.discordId }, { $set: { pessoaId: sessao.pessoaId } }).catch(() => null);
  const membro = await interaction.guild?.members.fetch(sessao.discordId).catch(() => null);
  await membro?.send('Ω Sua história na Ômega foi vinculada à sua conta: nível, conquistas e títulos agora moram juntos. Bem-vindo de volta!').catch(() => null);
  sessoes.delete(interaction.user.id);
  return responderEfemero(interaction, { content: '✅ Vínculo feito, provisória fundida, auditoria registrada e membro avisado por DM.', embeds: [], components: [] });
}
async function onCancelar(interaction) {
  sessoes.delete(interaction.user.id);
  return responderEfemero(interaction, { content: 'Cancelado. Nada foi alterado.', embeds: [], components: [] });
}
function register(registry) {
  registry.modal('identidade_dir_modal_busca', onModalBusca);
  registry.select('identidade_dir_select_candidato', onSelectCandidato);
  registry.select('identidade_dir_select_fundamento', onSelectFundamento);
  registry.button('identidade_dir_confirmar', onConfirmar);
  registry.button('identidade_dir_cancelar', onCancelar);
}
module.exports = { register, iniciarVinculo, ROTULOS };
