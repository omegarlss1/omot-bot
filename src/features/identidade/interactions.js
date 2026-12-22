// Fluxo visível no hub: troca de conta e reivindicação de histórico.
// Tudo efêmero/privado; nunca expõe telefone, ID interno ou dado de
// outro membro. Nick parecido sozinho não transfere nada.
const { ActionRowBuilder, EmbedBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { responderEfemero } = require('../hub/efemero');
const svc = require('./service');
const COR = 0xC9A227;
const embed = (titulo, linhas) => new EmbedBuilder().setTitle(titulo).setColor(COR)
  .setDescription(linhas.join('\n')).setFooter({ text: 'ÔMEGA • privado, só você vê • sua história é uma só, em qualquer conta Ω' });
const btn = (id, label, emoji, style = ButtonStyle.Primary) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(style);

function buildConta() {
  return {
    embeds: [embed('Ω Conta e histórico — ÔMEGA', [
      'Sua história na Ômega é **uma só**, mesmo trocando de conta do Discord.',
      '',
      '🔁 **Troquei de conta** — traga nível, conquistas e títulos pra conta nova.',
      '🏛️ **Fiz história antes** — reivindique seu histórico antigo (validação humana quando há título).',
      '',
      'Conta secundária declarada não duplica inscrição, voto nem benefício.'
    ])],
    components: [new ActionRowBuilder().addComponents(
      btn('identidade_btn_troca', 'Troquei de conta', '🔁'),
      btn('identidade_btn_reivindicar', 'Tenho histórico na Ômega', '🏛️', ButtonStyle.Secondary)
    )]
  };
}
function buildTroca() {
  return {
    embeds: [embed('🔁 Trocar de conta — ÔMEGA', [
      '**Ainda tem acesso à conta antiga?** Gere o código nela e digite aqui na conta nova.',
      '**Perdeu o acesso?** Peça aprovação da direção contando quem você era.',
      '',
      'A conta antiga vira substituída, a nova vira principal e o histórico fica intacto.'
    ])],
    components: [
      new ActionRowBuilder().addComponents(
        btn('identidade_btn_gerar_codigo', 'Gerar código (conta antiga)', '🔑'),
        btn('identidade_btn_usar_codigo', 'Tenho um código', '✅', ButtonStyle.Success)
      ),
      new ActionRowBuilder().addComponents(
        btn('identidade_btn_pedir_aprovacao', 'Perdi o acesso — pedir aprovação', '🆘', ButtonStyle.Secondary)
      )
    ]
  };
}
const modal = (id, titulo, campos) => {
  const m = new ModalBuilder().setCustomId(id).setTitle(titulo);
  for (const [cid, label, style, max] of campos) {
    m.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId(cid).setLabel(label).setStyle(style).setRequired(true).setMaxLength(max)));
  }
  return m;
};

async function onConta(interaction) { return responderEfemero(interaction, buildConta()); }
async function onTroca(interaction) { return responderEfemero(interaction, buildTroca()); }
async function onGerarCodigo(interaction) {
  const r = await svc.gerarCodigoTroca({ guildId: interaction.guildId, discordId: interaction.user.id });
  const texto = r.ok
    ? `🔑 Seu código de troca: **${r.codigo}**\nVale por 30 minutos. Entra na conta nova, abre Conta e histórico → Tenho um código e digita ele. Não compartilha com ninguém.`
    : '⚠️ Só a conta principal ativa gera código. Se esta já é sua conta nova, usa “Tenho um código” ou pede aprovação da direção.';
  return responderEfemero(interaction, { content: texto, embeds: [], components: [] });
}
async function onUsarCodigo(interaction) {
  return interaction.showModal(modal('identidade_modal_codigo', 'Código da conta antiga',
    [['codigo', 'Código de 8 caracteres', TextInputStyle.Short, 16]]));
}
async function onModalCodigo(interaction) {
  const r = await svc.usarCodigoTroca({
    guildId: interaction.guildId, novoDiscordId: interaction.user.id,
    codigo: interaction.fields.getTextInputValue('codigo')
  });
  const texto = r.ok
    ? '✅ Conta trocada! Esta virou sua principal e seu histórico veio junto. A antiga ficou substituída.'
    : r.motivo === 'conflito-manual'
      ? '⚠️ Essa conta já pertence a outra história na Ômega. Nada foi transferido — fala com a direção no privado pra resolver manualmente.'
      : '⚠️ Código inválido ou expirado. Gera um novo na conta antiga e tenta de novo.';
  return responderEfemero(interaction, { content: texto, embeds: [], components: [] });
}
async function onPedirAprovacao(interaction) {
  return interaction.showModal(modal('identidade_modal_aprovacao', 'Pedir aprovação da direção', [
    ['nick_antigo', 'Seu nick/conta antiga na Ômega', TextInputStyle.Short, 64],
    ['prova', 'Como a direção confirma que é você?', TextInputStyle.Paragraph, 500]
  ]));
}
async function onModalAprovacao(interaction) {
  await svc.criarSolicitacao({
    guildId: interaction.guildId, tipo: 'troca-aprovacao', solicitanteDiscordId: interaction.user.id,
    nickHistorico: interaction.fields.getTextInputValue('nick_antigo'),
    prova: interaction.fields.getTextInputValue('prova')
  });
  return responderEfemero(interaction, {
    content: '📨 Pedido enviado em privado pra direção. Nada muda até aprovarem — quando aprovar, esta conta vira sua principal com o histórico junto.',
    embeds: [], components: []
  });
}
async function onReivindicar(interaction) {
  return interaction.showModal(modal('identidade_modal_reivindicar', 'Reivindicar meu histórico', [
    ['nick_historico', 'Seu nick na época (CopaFácil/jogo)', TextInputStyle.Short, 64],
    ['nick_atual', 'Seu nick atual no jogo', TextInputStyle.Short, 64],
    ['prova', 'Evidências (nunca senha/documento)', TextInputStyle.Paragraph, 500]
  ]));
}
async function onModalReivindicar(interaction) {
  await svc.criarSolicitacao({
    guildId: interaction.guildId, tipo: 'reivindicacao', solicitanteDiscordId: interaction.user.id,
    nickHistorico: interaction.fields.getTextInputValue('nick_historico'),
    nickAtualJogo: interaction.fields.getTextInputValue('nick_atual'),
    prova: interaction.fields.getTextInputValue('prova')
  });
  return responderEfemero(interaction, {
    content: '🏛️ Reivindicação enviada em privado. Nick parecido sozinho não transfere nada: a direção valida (principalmente quando há título) e só então o histórico cola na sua conta.',
    embeds: [], components: []
  });
}
function register(registry) {
  require('./direcao').register(registry);
  registry.button('hub_btn_conta', onConta);
  registry.button('identidade_btn_troca', onTroca);
  registry.button('identidade_btn_gerar_codigo', onGerarCodigo);
  registry.button('identidade_btn_usar_codigo', onUsarCodigo);
  registry.button('identidade_btn_pedir_aprovacao', onPedirAprovacao);
  registry.button('identidade_btn_reivindicar', onReivindicar);
  registry.modal('identidade_modal_codigo', onModalCodigo);
  registry.modal('identidade_modal_aprovacao', onModalAprovacao);
  registry.modal('identidade_modal_reivindicar', onModalReivindicar);
}
module.exports = { register, buildConta, buildTroca };
