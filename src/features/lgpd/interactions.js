// Tela de privacidade (efêmera, só do dono): interruptores e saída
// com select menu antes de confirmar. Nada público.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const PerfilMembro = require('../../db/models/perfilMembro');
const AvaliacaoPerfil = require('../../db/models/avaliacaoPerfil');
const PessoaOmega = require('../../db/models/pessoaOmega');
const VinculoIdentidade = require('../../db/models/vinculoIdentidade');
const AuditoriaIdentidade = require('../../db/models/auditoriaIdentidade');
const ArteMembro = require('../../db/models/arteMembro');
const { responderEfemero } = require('../hub/efemero');
const { aplicarSaida, apagarFotoBanner } = require('./service');
const { pessoaDoDiscord } = require('../identidade/service');

function payloadPrivacidade(perfil) {
  const select = new StringSelectMenuBuilder()
    .setCustomId('lgpd_saida_select')
    .setPlaceholder('Sair da Ômega: o que fazer com meus dados?')
    .addOptions([
      { label: 'Apagar tudo', value: 'apagar-tudo', description: 'Apaga perfil, vínculos e histórico' },
      { label: 'Anonimizar histórico', value: 'anonimizar-historico', description: 'Apaga vínculos/dados; títulos ficam nome da época + Ω' },
      { label: 'Manter histórico com meu nick', value: 'manter-historico-nick', description: 'Apaga dados pessoais; histórico fica com o nick' }
    ]);
  const botoes = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('lgpd_toggle_avaliacao').setLabel(perfil?.avaliacaoVisivel === false ? 'Mostrar minha autoavaliação' : 'Esconder minha autoavaliação').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('lgpd_apagar_avaliacao').setLabel('Apagar minha autoavaliação').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('lgpd_apagar_foto').setLabel('Apagar foto do banner').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('hub_voltar_principal').setLabel('← Voltar').setStyle(ButtonStyle.Secondary)
  );
  return {
    content: [
      '🔒 **Privacidade** — só você vê esta tela.',
      'Sua identidade pública é o nick. Nome real é opcional e não aparece para membros.',
      'A autoavaliação de 75 indicadores é sua: você edita, esconde ou apaga quando quiser.',
      '',
      'Se um dia sair pelo bot, escolha abaixo o destino dos seus dados. A escolha fica registrada com data, **mas não é renúncia de direito: você pode mudar de ideia depois e pedir exclusão.**'
    ].join('\n'),
    embeds: [],
    components: [new ActionRowBuilder().addComponents(select), botoes]
  };
}

async function onAbrirPrivacidade(interaction) {
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: interaction.user.id }).lean().catch(() => null);
  return responderEfemero(interaction, payloadPrivacidade(perfil));
}
async function onToggleAvaliacao(interaction) {
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: interaction.user.id });
  if (perfil) { perfil.avaliacaoVisivel = perfil.avaliacaoVisivel === false; await perfil.save(); }
  return responderEfemero(interaction, payloadPrivacidade(perfil?.toObject ? perfil.toObject() : perfil));
}
async function onApagarAvaliacao(interaction) {
  await AvaliacaoPerfil.deleteMany({ guildId: interaction.guildId, userId: interaction.user.id });
  await PerfilMembro.updateMany({ guildId: interaction.guildId, userId: interaction.user.id },
    { $set: { indicadoresDetalhados: {}, indicadores: {} } });
  return responderEfemero(interaction, { content: '🗑️ Autoavaliação apagada. Você pode refazer quando quiser.', embeds: [], components: [] });
}
async function onApagarFoto(interaction) {
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: interaction.user.id });
  if (perfil) { await apagarFotoBanner(perfil); await perfil.save(); }
  return responderEfemero(interaction, { content: '🗑️ Foto do banner apagada (arquivo e consentimento). Seu banner usa o avatar do Discord.', embeds: [], components: [] });
}
async function onSaidaSelect(interaction) {
  const escolha = interaction.values?.[0];
  const pessoaId = await pessoaDoDiscord({ guildId: interaction.guildId, discordId: interaction.user.id }).catch(() => null);
  const r = await aplicarSaida(
    { guildId: interaction.guildId, pessoaId, userId: interaction.user.id, escolha },
    { Pessoa: PessoaOmega, Vinculo: VinculoIdentidade, Perfil: PerfilMembro, Avaliacao: AvaliacaoPerfil, Auditoria: AuditoriaIdentidade, Arte: ArteMembro }
  );
  return responderEfemero(interaction, {
    content: `✅ Escolha registrada em ${r.registradaEm.toLocaleDateString('pt-BR')}: **${r.escolha}**. Você pode mudar de ideia depois e pedir exclusão a qualquer momento. Obrigado por ter feito parte da Ômega Ω`,
    embeds: [], components: []
  });
}
function register(registry) {
  registry.button('btn_privacidade', onAbrirPrivacidade);
  registry.button('lgpd_toggle_avaliacao', onToggleAvaliacao);
  registry.button('lgpd_apagar_avaliacao', onApagarAvaliacao);
  registry.button('lgpd_apagar_foto', onApagarFoto);
  if (typeof registry.select === 'function') registry.select('lgpd_saida_select', onSaidaSelect);
}
module.exports = { register, payloadPrivacidade, onAbrirPrivacidade, onSaidaSelect };
