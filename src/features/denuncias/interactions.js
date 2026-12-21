// Fluxo do membro: botão Denunciar no hub -> categoria -> formulário
// privado (modal). Tudo efêmero: nada aparece em canal público e nada
// identifica quem denunciou — nem em log (erro aqui nunca loga userId
// nem texto; o registry também redige esses customIds).
const {
  ActionRowBuilder, EmbedBuilder, StringSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle
} = require('discord.js');
const PerfilMembro = require('../../db/models/perfilMembro');
const LimitacaoParticipacao = require('../../db/models/limitacaoParticipacao');
const { responderEfemero } = require('../hub/efemero');
const { CATEGORIAS, categoriaPorId } = require('./categorias');
const {
  denunciaAtiva, registrarDenuncia, denunciasDoAlvo, contagemDenuncias,
  anonimizarTexto, formatarDataBR
} = require('./service');
const { enviarAlertaDirecao, resolverCanalDirecao } = require('./canalDirecao');

const COR_OMEGA = 0xC9A227;

const AVISO_PRIVACIDADE = 'Sua denúncia é anônima de verdade: o Ômot guarda um código embaralhado, '
  + 'nunca seu nome. A direção lê só a categoria e o texto, sem saber quem enviou.';

function buildTelaDenuncia() {
  const embed = new EmbedBuilder()
    .setTitle('🛡️ Denunciar — ÔMEGA')
    .setColor(COR_OMEGA)
    .setDescription([
      'Passou do limite? Conta aqui, em privado. Sem print: só texto, com as suas palavras.',
      '',
      `🔒 ${AVISO_PRIVACIDADE}`,
      '',
      'Primeiro escolhe o que aconteceu:'
    ].join('\n'))
    .setFooter({ text: 'Ômot • farpa entre amigos faz parte; pediu para parar e continuou, passou do limite' });
  const select = new StringSelectMenuBuilder()
    .setCustomId('denuncia_categoria')
    .setPlaceholder('O que aconteceu?')
    .addOptions(CATEGORIAS.map((c) => ({
      label: c.rotulo,
      description: c.descricao.slice(0, 100),
      value: c.id
    })));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(select)] };
}

function buildModalDenuncia(categoriaId) {
  const categoria = categoriaPorId(categoriaId);
  const modal = new ModalBuilder()
    .setCustomId(`denuncia_modal_${categoriaId}`)
    .setTitle(`Denunciar: ${categoria?.rotulo || 'relato'}`.slice(0, 45));
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('quem').setLabel('Quem? (nick da pessoa)')
        .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(64)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('relato').setLabel('O que aconteceu? (sem print)')
        .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('risco').setLabel('Alguém está em risco agora? (sim/não)')
        .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(10)
        .setPlaceholder('sim ou não')
    )
  );
  return modal;
}

async function onBotaoDenunciar(interaction, deps = {}) {
  const ativa = deps.denunciaAtiva ? deps.denunciaAtiva() : denunciaAtiva();
  if (!ativa) {
    return responderEfemero(interaction, {
      content: '🛡️ As denúncias ainda não foram ativadas pela direção. Se alguém está em risco agora, chama um admin no privado — e, em perigo imediato, liga 190.',
      embeds: [], components: []
    });
  }
  return responderEfemero(interaction, buildTelaDenuncia());
}

async function onSelectCategoria(interaction) {
  const categoriaId = interaction.values?.[0];
  if (!categoriaPorId(categoriaId)) {
    return responderEfemero(interaction, {
      content: 'Escolhe uma categoria da lista para continuar.', embeds: [], components: []
    });
  }
  return interaction.showModal(buildModalDenuncia(categoriaId));
}

// Resolve o nick digitado para uma conta, quando dá: ficha do membro
// (nick principal/secundários) ou nome exato no servidor. Sem resolução,
// a denúncia vale pelo nick e a direção lê do mesmo jeito.
async function resolverAlvo(guild, nick, { perfilModelo = PerfilMembro } = {}) {
  const termo = String(nick || '').trim();
  if (!termo || !guild?.id) return null;
  try {
    const escape = termo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^${escape}$`, 'i');
    const perfil = await perfilModelo.findOne({
      guildId: guild.id,
      $or: [{ nick_principal: regex }, { nicks_secundarios: regex }]
    }).select('userId').lean();
    if (perfil?.userId) return String(perfil.userId);
  } catch { /* segue para o servidor */ }
  const membros = guild.members?.cache;
  if (membros) {
    const valores = typeof membros.values === 'function' ? Array.from(membros.values()) : Array.from(membros);
    const achado = valores.find((m) => [m?.user?.username, m?.displayName, m?.nickname]
      .some((nome) => nome && nome.toLowerCase() === termo.toLowerCase()));
    if (achado?.id) return String(achado.id);
  }
  return null;
}

function parseRisco(valor) {
  return /^(s|sim|y|yes|true)\b/i.test(String(valor || '').trim());
}

async function onModalDenuncia(interaction, deps = {}) {
  const registrar = deps.registrarDenuncia || registrarDenuncia;
  const resolver = deps.resolverAlvo || resolverAlvo;
  const alertar = deps.enviarAlertaDirecao || enviarAlertaDirecao;
  const listar = deps.denunciasDoAlvo || denunciasDoAlvo;
  try {
    const categoriaId = String(interaction.customId || '').replace('denuncia_modal_', '');
    const quem = interaction.fields.getTextInputValue('quem');
    const relato = interaction.fields.getTextInputValue('relato');
    const riscoAgora = parseRisco(interaction.fields.getTextInputValue('risco'));
    const alvoUserId = await resolver(interaction.guild, quem).catch(() => null);

    const resultado = await registrar({
      guildId: interaction.guildId,
      denuncianteId: interaction.user.id,
      origem: 'discord',
      alvoUserId,
      alvoNick: quem,
      categoriaId,
      texto: relato,
      riscoAgora
    });
    if (!resultado.ok) {
      return responderEfemero(interaction, {
        content: `🛡️ ${resultado.mensagem}`, embeds: [], components: []
      });
    }

    const { denuncia } = resultado;
    let contagem = null;
    try {
      const doAlvo = await listar({
        guildId: interaction.guildId,
        alvoUserId: denuncia.alvoUserId,
        alvoNick: denuncia.alvoNick
      });
      contagem = contagemDenuncias(doAlvo);
    } catch { /* alerta sai sem contagem */ }

    const alerta = await alertar(interaction.guild, denuncia, contagem)
      .catch(() => ({ enviado: false, motivo: 'falha-envio' }));
    denuncia.alertaEnviadoEm = alerta.enviado ? new Date() : null;
    denuncia.alertaPendente = !alerta.enviado;
    if (typeof denuncia.save === 'function') await denuncia.save().catch(() => null);

    return responderEfemero(interaction, {
      content: [
        '✅ **Denúncia recebida.** Obrigado por cuidar da Ômega.',
        `🔒 ${AVISO_PRIVACIDADE}`,
        riscoAgora
          ? '⚠️ Você marcou risco agora: a direção foi alertada com destaque. Se houver perigo imediato, liga **190** e não apaga nada da conversa.'
          : 'A direção lê em privado e decide sem exposição para ninguém.'
      ].join('\n'),
      embeds: [], components: []
    });
  } catch (err) {
    // Nunca logar quem denunciou nem o relato.
    console.error('[denuncias] falha ao registrar denúncia:', { name: err?.name, code: err?.code });
    return responderEfemero(interaction, {
      content: '🛡️ Não consegui registrar agora. Tenta de novo em instantes — se alguém está em risco, chama um admin no privado.',
      embeds: [], components: []
    }).catch(() => null);
  }
}

// ---- Defesa de quem foi limitado (botão na DM da limitação) ----

function buildModalDefesa(limitacaoId) {
  const modal = new ModalBuilder()
    .setCustomId(`denuncia_defesa_modal_${limitacaoId}`)
    .setTitle('Sua defesa — ÔMEGA');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('defesa').setLabel('Conta o seu lado (texto)')
        .setStyle(TextInputStyle.Paragraph).setRequired(true).setMaxLength(1000)
    )
  );
  return modal;
}

async function buscarLimitacaoDoMembro(id, interaction, modelo = LimitacaoParticipacao) {
  const consulta = modelo.findById(id);
  const limitacao = typeof consulta?.lean === 'function' ? await consulta.lean() : await consulta;
  if (!limitacao || String(limitacao.userId) !== String(interaction.user.id)) return null;
  return limitacao;
}

async function onBotaoDefesa(interaction, deps = {}) {
  const id = String(interaction.customId || '').replace('denuncia_defesa_', '');
  const limitacao = await buscarLimitacaoDoMembro(id, interaction, deps.modelo).catch(() => null);
  if (!limitacao || limitacao.status !== 'ativa') {
    return responderEfemero(interaction, {
      content: 'Essa limitação não está ativa. Se algo parecer errado, chama a direção no privado.',
      embeds: [], components: []
    });
  }
  if (limitacao.defesaEm) {
    return responderEfemero(interaction, {
      content: '✅ Sua defesa já foi enviada e está com a direção. A resposta volta por aqui, sem exposição.',
      embeds: [], components: []
    });
  }
  if (new Date(limitacao.defesaPrazoEm).getTime() < Date.now()) {
    return responderEfemero(interaction, {
      content: `O prazo de defesa terminou em ${formatarDataBR(limitacao.defesaPrazoEm)}. O caminho de volta continua: cumprir o prazo e a ação restaurativa combinada com a direção.`,
      embeds: [], components: []
    });
  }
  return interaction.showModal(buildModalDefesa(id));
}

async function onModalDefesa(interaction, deps = {}) {
  const modelo = deps.modelo || LimitacaoParticipacao;
  try {
    const id = String(interaction.customId || '').replace('denuncia_defesa_modal_', '');
    const texto = String(interaction.fields.getTextInputValue('defesa') || '').trim().slice(0, 1000);
    const limitacao = await modelo.findById(id);
    if (!limitacao || String(limitacao.userId) !== String(interaction.user.id)
      || limitacao.status !== 'ativa' || limitacao.defesaEm
      || new Date(limitacao.defesaPrazoEm).getTime() < Date.now() || texto.length < 10) {
      return responderEfemero(interaction, {
        content: 'Não consegui registrar a defesa (prazo, limitação encerrada ou texto muito curto). Chama a direção no privado se precisar.',
        embeds: [], components: []
      });
    }
    limitacao.defesaTexto = texto;
    limitacao.defesaEm = new Date();
    await limitacao.save();

    // Avisa a direção no canal privado, se configurado. Sem canal, a
    // defesa fica conferível em /denuncias defesas.
    try {
      const { canal } = await resolverCanalDirecao(interaction.guild);
      if (canal) {
        await canal.send({
          content: `📩 **Defesa recebida** de <@${limitacao.userId}> (limitação ${limitacao.severidade}, até ${formatarDataBR(limitacao.fimEm)}).\nLer em \`/denuncias defesas\`.`
        });
      }
    } catch { /* defesa já está gravada */ }

    return responderEfemero(interaction, {
      content: '✅ **Defesa enviada.** A direção lê em privado — sem saber quem denunciou — e pode reverter ou encurtar a limitação. A resposta volta por DM.',
      embeds: [], components: []
    });
  } catch (err) {
    console.error('[denuncias] falha ao registrar defesa:', { name: err?.name, code: err?.code });
    return responderEfemero(interaction, {
      content: 'Não consegui registrar a defesa agora. Tenta de novo em instantes.',
      embeds: [], components: []
    }).catch(() => null);
  }
}

function register(registry) {
  registry.button('hub_btn_denunciar', onBotaoDenunciar);
  registry.select('denuncia_categoria', onSelectCategoria);
  registry.modal(/^denuncia_modal_/, onModalDenuncia);
  registry.button(/^denuncia_defesa_(?!modal_)/, onBotaoDefesa);
  registry.modal(/^denuncia_defesa_modal_/, onModalDefesa);
}

module.exports = {
  AVISO_PRIVACIDADE,
  buildTelaDenuncia,
  buildModalDenuncia,
  buildModalDefesa,
  onBotaoDenunciar,
  onSelectCategoria,
  onModalDenuncia,
  onBotaoDefesa,
  onModalDefesa,
  resolverAlvo,
  parseRisco,
  register,
  anonimizarTexto
};
