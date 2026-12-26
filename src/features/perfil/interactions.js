const {
  ActionRowBuilder,
  StringSelectMenuBuilder,
  UserSelectMenuBuilder,
  EmbedBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} = require('discord.js');

const PerfilMembro = require('../../db/models/perfilMembro');
const { getGames } = require('../games/catalog');
const { MAPA_INDICADORES, calcularCategorias } = require('../../data/mapa_indicadores');
const { getTitulosDoJogador, getPaginaTitulos, formatarTitulosParaTexto, extrairIconeTitulo } = require('../../data/titulos');
const { responderEfemero, deferirPainelMutavel, registrarErroInteracao } = require('../hub/efemero');
const { avaliarConquistas } = require('../conquistas/motor');

const {
  CATEGORIAS_META,
  VALORES_INPUT_PERMITIDOS,
  VALORES_RANK_PERMITIDOS,
  OBRIGATORIOS,
  NICK_PATTERN,
  FICHA_MODAL_STEPS,
  TITULOS_ETAPAS_PERFIL
} = require('./constants');
const { enviarConferenciaStaff, criarHandlersConferencia, eixosParaConferir } = require('./conferencia');

const {
  normalizarOpcaoPermitida,
  validarDataNascimento,
  sanitizeTextoLivre,
  calcularIdade,
  hasPermissaoAdmin,
  obterCampoFicha,
  obterCampoComErro,
  validarCamposEtapa
} = require('./validation');

const {
  buildEmbedFicha,
  buildEmbedAvaliacao,
  buildEmbedStatsMedalhas,
  buildPerfilEmbed,
  buildNicksSecundariosView,
  buildNavegacaoNichosPerfil,
  obterNomeExibicao
} = require('./embeds');

const {
  compactarLinhasComponentes,
  buildAdminButtons,
  buildAdminStatModal,
  buildEscolhaTituloBotoes,
  buildEscolhaFormatoTorneio,
  buildModalSemifinais,
  buildModalFinais,
  buildModalTabelaColocacao,
  buildTitulosButtons,
  buildFichaModalEtapa,
  buildFichaSelects,
  buildFichaNavegacao,
  criarBotaoCorrecao,
  criarModalCorrecao
} = require('./modals');

const fichaEmAndamento = new Map();
const printAguardando = new Map(); // userId -> { tipo: 'x1'|'x2', ate }
// Estado temporário entre modal de semis e modal de finais
const tituloEmCadastro = new Map();

function escapeRegex(texto) {
  return String(texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Toda resposta de ficha/perfil/busca/admin é efêmera: clique no painel
// público responde só para quem clicou; dentro do fluxo, atualiza a própria
// mensagem efêmera. Nunca cria/edita a antiga mensagem pública compartilhada.
async function responderFichaNoPainel(interaction, payload) {
  return responderEfemero(interaction, payload);
}

function normalizarDadosFicha(dados = {}) {
  const obj = {};
  for (const [chave, valor] of Object.entries(dados || {})) {
    if (valor === undefined || valor === null) continue;
    if (typeof valor === 'function') continue;
    if (Array.isArray(valor)) { obj[chave] = valor.filter((item) => typeof item === 'string'); continue; }
    if (typeof valor === 'object') continue;
    obj[chave] = valor;
  }
  return obj;
}

function prepararDadosFichaSalva(perfil) {
  if (!perfil) return {};
  const mesAno = perfil.anoNascimento
    ? `${perfil.mesNascimento ? `${String(perfil.mesNascimento).padStart(2, '0')}/` : ''}${perfil.anoNascimento}` : null;
  return normalizarDadosFicha({
    nome_comum_input: perfil.nomeComum,
    mes_ano_nascimento_input: mesAno,
    print_x1_url: perfil.printsRank?.x1?.url || null,
    print_x2_url: perfil.printsRank?.x2?.url || null,
    estado_input: perfil.estado,
    pais_input: perfil.pais,
    bio_input: perfil.bio,
    cla_atual_input: perfil.claAtual,
    nick_principal_input: perfil.nick_principal,
    clas_anteriores_input: Array.isArray(perfil.clasAnteriores) ? perfil.clasAnteriores.join(', ') : perfil.clasAnteriores,
    modo_favorito_input: perfil.modoFavorito,
    controle_tipo_input: perfil.controleTipo,
    tiktok_input: perfil.tiktok,
    instagram_input: perfil.instagram,
    input: perfil.input,
    rank_x1: perfil.rankX1,
    rank_x2: perfil.rankX2,
    pico_rank: perfil.picoRank,
    nicks_secundarios: perfil.nicks_secundarios
  });
}

// ─── Helper: renderizar aba de stats com botões admin ────────────────────────

async function renderizarAbaStats(interaction, targetId, perfil = null, member = null) {
  const perfilAlvo = perfil || await PerfilMembro.findOne({ guildId: interaction.guildId, userId: targetId });
  const membroAlvo = member || await interaction.guild.members.fetch(targetId).catch(() => null);

  if (!perfilAlvo) {
    return responderFichaNoPainel(interaction, {
      content: '❌ Perfil não encontrado.',
      embeds: [],
      components: compactarLinhasComponentes(buildNavegacaoNichosPerfil(targetId, 'stats'))
    });
  }

  const embed = buildEmbedStatsMedalhas(perfilAlvo, membroAlvo);
  const adminButtons = hasPermissaoAdmin(interaction.member) ? buildAdminButtons(targetId) : [];
  const navButtons = buildNavegacaoNichosPerfil(targetId, 'stats');

  return responderFichaNoPainel(interaction, {
    content: '',
    embeds: [embed],
    components: compactarLinhasComponentes([...adminButtons, ...navButtons])
  });
}

// ─── INSTRUÇÃO INICIAL FICHA ─────────────────────────────────────────────────

const INSTRUCOES_RANKS = 'ℹ️ **Atenção aos Ranks (X1 e X2):**\nSelecione o rank que você normalmente conquista e mantém com frequência durante as seasons. Esse dado será utilizado pela staff para balanceamento e equilíbrio justo das equipes em campeonatos internos!';

function rowEditarFicha() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('btn_editar_ficha').setLabel('Editar perfil').setEmoji('✏️').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('btn_privacidade').setLabel('Privacidade').setEmoji('🔒').setStyle(ButtonStyle.Secondary)
  );
}

function rowVoltarAoPerfil() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('btn_ver_perfil').setLabel('← Voltar ao meu perfil').setStyle(ButtonStyle.Secondary)
  );
}

// Minha Ficha (hub e /ficha): quem já tem ficha abre a VISÃO do perfil com
// as abas (Perfil & Dados / Avaliação / Stats & Medalhas / 🏆 Álbum de Conquistas) e botão
// "Editar ficha"; quem ainda não tem vai direto para a criação (etapas).
async function onIniciarFicha(interaction, _mensagemFuncionalidade = null) {
  if (!interaction || typeof interaction.reply !== 'function') return;
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: interaction.user.id });
  if (!perfil || !perfil.nick_principal) return onEditarFicha(interaction);
  const embed = buildEmbedFicha(perfil, interaction.member);
  const nav = buildNavegacaoNichosPerfil(interaction.user.id, 'ficha');
  return responderFichaNoPainel(interaction, {
    content: '',
    embeds: [embed],
    components: compactarLinhasComponentes([...nav, rowEditarFicha()])
  });
}

// Fluxo de edição/criação (etapas). O 2º parâmetro (antiga mensagem de
// funcionalidade) é mantido por compatibilidade e ignorado: sempre efêmero.
async function onEditarFicha(interaction, _mensagemFuncionalidade = null) {
  if (!interaction || typeof interaction.reply !== 'function') return;
  const perfilSalvo = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: interaction.user.id }).lean();
  const dadosSalvos = prepararDadosFichaSalva(perfilSalvo);
  // Prints recebidos por DM moram no rascunho/banco: reabrir o perfil
  // NUNCA pode apagar print já recebido (bug 26/12/2026 14h15).
  const rascunho = fichaEmAndamento.get(interaction.user.id) || {};
  for (const k of ['print_x1_url','print_x2_url','print_x1_consentimento','print_x2_consentimento']) {
    if (!dadosSalvos[k] && rascunho[k]) dadosSalvos[k] = rascunho[k];
  }
  fichaEmAndamento.set(interaction.user.id, dadosSalvos);
  // Quem ainda não tem perfil não passa pela lista de etapas: abre o
  // formulário da etapa 1 direto (auditoria de fluxo 26/12/2026).
  if (!perfilSalvo || !perfilSalvo.nick_principal) {
    return interaction.showModal(buildFichaModalEtapa(0, dadosSalvos));
  }
  let componentes = buildFichaNavegacao(dadosSalvos);
  if (perfilSalvo && perfilSalvo.nick_principal) componentes = [...componentes, rowVoltarAoPerfil()];
  return responderFichaNoPainel(interaction, {
    content: '📋 **Meu Perfil — 5 etapas**\nClique em cada etapa para preencher ou editar. Na etapa 5 você manda os prints que comprovam seu rank; a organização confere no privado.',
    embeds: [], components: compactarLinhasComponentes(componentes)
  });
}

function telaEtapa2(dados) {
  // Etapa 2 (correção Alex 26/12/2026): Rank x1 + Rank x2 + seleção de
  // Controle na mesma tela. Select NÃO navega: só o botão Confirmar
  // volta/avança, depois de escolher os três.
  const selects = buildFichaSelects(dados); // [controle, rank x1, rank x2]
  const completo = Boolean(dados.rank_x1 && dados.rank_x2 && dados.input);
  return {
    content: `**${TITULOS_ETAPAS_PERFIL[1]}**\nRank x1: **${dados.rank_x1 || '—'}** · Rank x2: **${dados.rank_x2 || '—'}** · Controle: **${dados.input || '—'}**\nEscolha os três e toque em **Confirmar**:`,
    embeds: [],
    components: compactarLinhasComponentes([
      selects[1], selects[2], selects[0],
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_confirmar_etapa2').setLabel('✅ Confirmar').setStyle(ButtonStyle.Success).setDisabled(!completo),
        new ButtonBuilder().setCustomId('btn_voltar_etapas_perfil').setLabel('← Etapas').setStyle(ButtonStyle.Secondary))
    ])
  };
}

function telaEtapa5(dados) {
  return {
    content: [
      `**${TITULOS_ETAPAS_PERFIL[4]}**`,
      `Print das tags de rank nos títulos do jogo (comprova **Rank x2**): ${dados.print_x2_url ? '✅ recebido' : '⏳ falta'}`,
      `Print do perfil do jogo constando o rank (comprova **Rank x1**): ${dados.print_x1_url ? '✅ recebido' : '⏳ falta'}`,
      '',
      'Toca num botão abaixo: o Ômot te chama no privado e você manda a imagem por lá. Ele confirma na hora cada print recebido e já pede o outro na mesma conversa.',
      'Ao enviar, você consente que os prints sejam vistos só pela organização, no canal privado de conferência, e apagados se você sair pelo bot. Janela de envio: 30 minutos por print, imagem até 8 MB.'
    ].join('\n'),
    embeds: [],
    components: compactarLinhasComponentes([
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_print_rank_x2').setLabel('Enviar print x2 (tags)').setEmoji('📸').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('btn_print_rank_x1').setLabel('Enviar print x1 (perfil)').setEmoji('📸').setStyle(ButtonStyle.Primary)),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_voltar_etapas_perfil').setLabel('← Etapas').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('btn_salvar_concluir_ficha').setLabel(dados.print_x1_url && dados.print_x2_url ? 'Finalizar e Salvar Perfil' : 'Finalizar (faltam prints)').setEmoji('💾').setStyle(ButtonStyle.Success).setDisabled(!(dados.print_x1_url && dados.print_x2_url)))
    ])
  };
}


// Auditoria de fluxo (regra Alex 26/12/2026): entrar numa etapa abre o
// formulário direto, sem tela intermediária com botão para abrir o
// formulário. Limites do Discord: modal só abre como resposta a botão/
// select/comando — NUNCA a partir do envio de outro modal (modal submit
// não tem showModal; bug provado 26/12/2026 13h55, etapa 1 com a 2 já
// completa tentava abrir o modal da 3 e a interação falhava). Por isso:
// toque na etapa abre o modal na hora; concluir etapa avança direto para
// a próxima incompleta quando ela é tela/selects, e quando ela é
// formulário e viemos de um modal submit, a mensagem mutável mostra um
// único botão "Preencher etapa N" — o toque inevitável que abre o modal.
function etapaPerfilCompleta(dados, etapa) {
  return [
    Boolean(dados.nome_comum_input || dados.mes_ano_nascimento_input || dados.estado_input || dados.pais_input),
    Boolean(dados.rank_x1 && dados.rank_x2 && dados.input),
    Boolean(dados.nick_principal_input),
    Boolean(dados.cla_atual_input || dados.clas_anteriores_input),
    Boolean(dados.print_x1_url && dados.print_x2_url)
  ][etapa - 1];
}

function telaContinuarEtapa(etapa) {
  return {
    content: `✅ Etapa anterior salva. Falta a **${TITULOS_ETAPAS_PERFIL[etapa - 1]}** — toca para preencher:`,
    embeds: [],
    components: compactarLinhasComponentes([
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`btn_etapa_${etapa}`).setLabel(`📝 Preencher etapa ${etapa}`).setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('btn_voltar_etapas_perfil').setLabel('← Etapas').setStyle(ButtonStyle.Secondary))
    ])
  };
}

function abrirEtapaPerfil(interaction, etapa, dados) {
  if (etapa === 2) return responderFichaNoPainel(interaction, telaEtapa2(dados));
  if (etapa === 5) return responderFichaNoPainel(interaction, telaEtapa5(dados));
  // Modal submit não tem showModal no Discord: nunca tentar abrir
  // formulário a partir do envio de outro formulário.
  if (typeof interaction.showModal !== 'function') {
    return responderFichaNoPainel(interaction, telaContinuarEtapa(etapa));
  }
  const stepIndex = { 1: 0, 3: 2, 4: 3 }[etapa];
  return interaction.showModal(buildFichaModalEtapa(stepIndex, dados));
}

// Depois de concluir uma etapa: abre direto a próxima incompleta (na
// ordem, a partir da seguinte). Se não falta nenhuma, volta para a
// lista de etapas para revisar/finalizar.
function avancarAposEtapa(interaction, etapaConcluida, dados, mensagem) {
  for (let etapa = etapaConcluida + 1; etapa <= 5; etapa += 1) {
    if (!etapaPerfilCompleta(dados, etapa)) return abrirEtapaPerfil(interaction, etapa, dados);
  }
  return responderFichaNoPainel(interaction, {
    content: mensagem || '✅ Etapas preenchidas. Revise ou toque em **Finalizar e Salvar Perfil**:',
    embeds: [], components: compactarLinhasComponentes(buildFichaNavegacao(dados))
  });
}

async function onPedirPrintRank(interaction) {
  await deferirPainelMutavel(interaction);
  const tipo = interaction.customId === 'btn_print_rank_x1' ? 'x1' : 'x2';
  const ate = Date.now() + 30 * 60 * 1000;
  printAguardando.set(interaction.user.id, { tipo, ate });
  // Janela persistida no banco: deploy/restart entre o clique e o envio
  // não pode fazer o print cair no vazio (bug 26/12/2026 14h15).
  await PerfilMembro.findOneAndUpdate(
    { guildId: interaction.guildId, userId: interaction.user.id },
    { $set: { printRankAguardando: { tipo, ate: new Date(ate) } } },
    { upsert: true }).catch(() => null);
  const instrucao = tipo === 'x2'
    ? '📸 Manda aqui o print das **tags de rank nos títulos do jogo** (comprova seu Rank x2). Vale por 30 minutos, imagem até 8 MB. Ele só é visto pela organização, no canal privado de conferência.'
    : '📸 Manda aqui o print do **perfil do jogo constando seu rank** (comprova seu Rank x1). Vale por 30 minutos, imagem até 8 MB. Ele só é visto pela organização, no canal privado de conferência.';
  const dm = await interaction.user.send(instrucao).catch(() => null);
  const dados = normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id));
  return responderFichaNoPainel(interaction, {
    content: dm ? '📩 Te chamei no privado: manda o print por lá e volta aqui.' : 'Não consegui te chamar no privado — libera DM de membros do servidor e toca de novo.',
    embeds: [], components: compactarLinhasComponentes(telaEtapa5(dados).components)
  });
}

// Print de rank chega por DM dentro da janela; guarda no rascunho da ficha.
// Auditoria de fluxo (26/12/2026): confirmação imediata por print, janela
// seguinte aberta sozinha para o outro print (sem voltar ao hub clicar de
// novo), dois anexos na mesma mensagem aceitos, erro honesto de formato/
// tamanho/janela vencida — nunca silêncio.
function anexoImagem(a) {
  if (!a) return false;
  if ((a.contentType || '').startsWith('image/')) return true;
  return /\.(png|jpe?g|webp|gif)$/i.test(a.name || a.url || '');
}

async function aoMensagemPerfilPrint(message) {
  if (message.author?.bot || message.guild) return false;
  let aguardando = printAguardando.get(message.author.id);
  let perfilDb = null;
  if (!aguardando) {
    // Restart/deploy apaga a memória: a janela persistida no banco manda.
    perfilDb = await PerfilMembro.findOne({ userId: message.author.id }).catch(() => null);
    const j = perfilDb?.printRankAguardando;
    if (j?.tipo && j?.ate) aguardando = { tipo: j.tipo, ate: new Date(j.ate).getTime() };
  }
  if (!aguardando) return false;
  const anexos = [...(message.attachments?.values?.() || message.attachments || [])];
  const imagens = anexos.filter(anexoImagem);
  if (aguardando.ate < Date.now()) {
    printAguardando.delete(message.author.id);
    if (imagens.length) {
      await message.reply('⌛ A janela de 30 minutos desse print venceu e ele **não** foi guardado. Volta no hub, em **Meu Perfil → Editar perfil → etapa 5**, toca em enviar de novo e manda aqui.').catch(() => {});
      return true;
    }
    return false;
  }
  if (!imagens.length) {
    if (anexos.length) {
      await message.reply('❌ Isso não é uma imagem. Manda o print como imagem (PNG/JPG), por favor — a janela segue aberta.').catch(() => {});
      return true;
    }
    return false;
  }
  const grande = imagens.find((a) => a.size > 8 * 1024 * 1024);
  if (grande && imagens.length === 1) {
    await message.reply('❌ Print maior que 8 MB. Manda uma imagem menor, por favor — a janela segue aberta.').catch(() => {});
    return true;
  }
  const validas = imagens.filter((a) => a.size <= 8 * 1024 * 1024);
  const dados = normalizarDadosFicha(fichaEmAndamento.get(message.author.id));
  const outro = aguardando.tipo === 'x1' ? 'x2' : 'x1';
  const agora = new Date().toISOString();
  dados[`print_${aguardando.tipo}_url`] = validas[0].url;
  dados[`print_${aguardando.tipo}_consentimento`] = agora;
  let segundo = false;
  if (validas[1] && !dados[`print_${outro}_url`]) {
    dados[`print_${outro}_url`] = validas[1].url;
    dados[`print_${outro}_consentimento`] = agora;
    segundo = true;
  }
  fichaEmAndamento.set(message.author.id, dados);
  const falta = ['x2', 'x1'].filter((t) => !dados[`print_${t}_url`]);
  // Persiste prints + próxima janela no banco na hora: reabrir o perfil
  // ou restart não perde print recebido.
  await PerfilMembro.findOneAndUpdate(
    perfilDb ? { _id: perfilDb._id } : { userId: message.author.id },
    { $set: {
      'printsRank.x1.url': dados.print_x1_url || null,
      'printsRank.x2.url': dados.print_x2_url || null,
      'printsRank.x1.recebidoEm': dados.print_x1_url ? new Date() : null,
      'printsRank.x2.recebidoEm': dados.print_x2_url ? new Date() : null,
      'printsRank.x1.consentimentoEm': dados.print_x1_consentimento ? new Date(dados.print_x1_consentimento) : null,
      'printsRank.x2.consentimentoEm': dados.print_x2_consentimento ? new Date(dados.print_x2_consentimento) : null,
      printRankAguardando: falta.length ? { tipo: falta[0], ate: new Date(Date.now() + 30 * 60 * 1000) } : { tipo: null, ate: null }
    } }).catch(() => null);
  if (!falta.length) {
    printAguardando.delete(message.author.id);
    await message.reply(`✅ Print de rank ${aguardando.tipo} recebido${segundo ? ` e o ${outro} também` : ''}! Os dois prints estão guardados. Volta no hub, em **Meu Perfil → Editar perfil**, e toca em **Finalizar e Salvar Perfil**.`).catch(() => {});
  } else {
    // Abre a janela do outro print na hora: a pessoa manda aqui mesmo,
    // sem voltar ao hub para clicar no outro botão.
    printAguardando.set(message.author.id, { tipo: falta[0], ate: Date.now() + 30 * 60 * 1000 });
    const qual = falta[0] === 'x2'
      ? 'o print das **tags de rank nos títulos do jogo** (comprova Rank x2)'
      : 'o print do **perfil do jogo constando seu rank** (comprova Rank x1)';
    await message.reply(`✅ Print de rank ${aguardando.tipo} recebido! Agora manda aqui mesmo ${qual}. Janela de 30 minutos aberta.`).catch(() => {});
  }
  return true;
}

async function onSelectFichaOpcao(interaction) {
  const mapa = {
    select_ficha_input: 'input',
    select_ficha_rank_x1: 'rank_x1',
    select_ficha_rank_x2: 'rank_x2'
  };
  const chave = mapa[interaction.customId];
  if (!chave) return;
  const valor = interaction.values[0];
  const userId = interaction.user.id;
  const prev = fichaEmAndamento.get(userId) || {};
  const novo = { ...prev, [chave]: valor };
  fichaEmAndamento.set(userId, novo);
  // Select não navega (correção Alex 26/12/2026): fica na etapa 2 até
  // escolher Rank x1, Rank x2 e Controle e tocar em Confirmar.
  return responderFichaNoPainel(interaction, telaEtapa2(normalizarDadosFicha(novo)));
}

async function onConfirmarEtapa2(interaction) {
  const dados = normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id));
  if (!dados.rank_x1 || !dados.rank_x2 || !dados.input) {
    return responderFichaNoPainel(interaction, telaEtapa2(dados));
  }
  return avancarAposEtapa(interaction, 2, dados,
    `✅ **${TITULOS_ETAPAS_PERFIL[1]}** confirmado: Rank x1 **${dados.rank_x1}**, Rank x2 **${dados.rank_x2}**, Controle **${dados.input}**. Revise ou finalize:`);
}

async function onAbrirEtapaFicha(interaction) {
  const match = interaction.customId.match(/^btn_etapa_(\d+)$/);
  if (!match) return;
  const etapa = Number(match[1]);
  const dados = normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id));
  return abrirEtapaPerfil(interaction, etapa, dados);
}

async function onModalFichaPerfil(interaction) {
  if (!interaction || !interaction.isModalSubmit) return;
  const match = interaction.customId.match(/^modal_ficha_perfil_(\d+)$/);
  if (!match) return;

  const etapaAtual = Number(match[1]) - 1;
  const dadosExistentes = normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id));

  FICHA_MODAL_STEPS[etapaAtual].forEach((campo) => {
    const valor = interaction.fields.getTextInputValue(campo.id).trim();
    if (valor !== '') dadosExistentes[campo.id] = valor;
  });

  const validacaoEtapa = await validarCamposEtapa(etapaAtual, dadosExistentes, interaction.user.id, PerfilMembro);
  if (!validacaoEtapa.ok) {
    const campoComErro = obterCampoComErro(validacaoEtapa);
    fichaEmAndamento.set(interaction.user.id, { ...dadosExistentes });
    return responderFichaNoPainel(interaction, {
      content: validacaoEtapa.mensagem,
      embeds: [],
      components: compactarLinhasComponentes([criarBotaoCorrecao(campoComErro),
        new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('btn_voltar_etapas_perfil').setLabel('← Etapas').setStyle(ButtonStyle.Secondary))])
    });
  }

  fichaEmAndamento.set(interaction.user.id, dadosExistentes);
  return avancarAposEtapa(interaction, etapaAtual + 1, dadosExistentes);
}

async function onSalvarConcluirFicha(interaction) {
  // Defer na hora: finalizar consulta banco/conferência e estourava a
  // janela de ~3s do Discord no Render Free (travava, bug 26/12 14h15).
  await deferirPainelMutavel(interaction);
  try {
    return await salvarConcluirFichaInterno(interaction);
  } catch (err) {
    registrarErroInteracao(interaction, err, 'finalizar-perfil');
    return responderFichaNoPainel(interaction, {
      content: '❌ Não consegui finalizar agora. Seus dados e prints estão guardados — toca em **Finalizar e Salvar Perfil** de novo em instantes.',
      embeds: [], components: compactarLinhasComponentes(buildFichaNavegacao(normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id))))
    }).catch(() => null);
  }
}

async function salvarConcluirFichaInterno(interaction) {
  const dados = normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id));
  const input = normalizarOpcaoPermitida(dados.input, VALORES_INPUT_PERMITIDOS);
  const rankX1 = normalizarOpcaoPermitida(dados.rank_x1, VALORES_RANK_PERMITIDOS);
  const rankX2 = normalizarOpcaoPermitida(dados.rank_x2, VALORES_RANK_PERMITIDOS);
  const picoRank = normalizarOpcaoPermitida(dados.pico_rank, VALORES_RANK_PERMITIDOS); // legado, fora das 5 etapas
  const nickPrincipal = String(dados.nick_principal_input || dados.nick_principal || '').trim();

  if (!input || !rankX1 || !rankX2) return abrirEtapaPerfil(interaction, 2, dados);
  if (!dados.print_x1_url || !dados.print_x2_url) {
    return responderFichaNoPainel(interaction, {
      content: '❌ Faltam os prints de comprovação de rank da etapa 5 (tags x2 e perfil do jogo x1):',
      embeds: [],
      components: compactarLinhasComponentes(telaEtapa5(dados).components)
    });
  }
  if (!nickPrincipal || nickPrincipal.length < 3 || nickPrincipal.length > 20 || !NICK_PATTERN.test(nickPrincipal)) {
    return abrirEtapaPerfil(interaction, 3, dados);
  }

  const existente = await PerfilMembro.findOne({ nick_principal: { $regex: `^${escapeRegex(nickPrincipal)}$`, $options: 'i' }, userId: { $ne: interaction.user.id } }).select('_id').lean();
  if (existente) {
    return responderFichaNoPainel(interaction, {
      content: `❌ O nick principal **${nickPrincipal}** já está em uso por outro membro.`,
      embeds: [],
      components: compactarLinhasComponentes(buildFichaNavegacao(dados))
    });
  }

  const nomeComum = sanitizeTextoLivre(dados.nome_comum_input, { maxLength: 60 }) || null; // opcional, nunca exibido por padrão
  const { minimizarMesAnoNascimento } = require('../lgpd/service');
  const nascimentoValido = minimizarMesAnoNascimento(dados.mes_ano_nascimento_input ?? dados.ano_nascimento_input ?? dados.data_nascimento_input);
  const anoNascimento = nascimentoValido.ok ? nascimentoValido.anoNascimento : null;
  const mesNascimento = nascimentoValido.ok ? nascimentoValido.mesNascimento : null;
  const idade = nascimentoValido.ok ? nascimentoValido.idade : 0;
  const estado = sanitizeTextoLivre(dados.estado_input, { maxLength: 60 });
  const pais = sanitizeTextoLivre(dados.pais_input, { maxLength: 60 });
  const bio = sanitizeTextoLivre(dados.bio_input, { maxLength: 150 });
  const claAtual = sanitizeTextoLivre(dados.cla_atual_input, { maxLength: 60 });
  const clasAnteriores = sanitizeTextoLivre(dados.clas_anteriores_input, { maxLength: 200 });
  const modoFavorito = sanitizeTextoLivre(dados.modo_favorito_input, { maxLength: 60 });
  const controleTipo = sanitizeTextoLivre(dados.controle_tipo_input, { maxLength: 100 });
  const tiktok = sanitizeTextoLivre(dados.tiktok_input, { maxLength: 60 });
  const instagram = sanitizeTextoLivre(dados.instagram_input, { maxLength: 60 });
  const nicksSecundarios = [...new Map((Array.isArray(dados.nicks_secundarios) ? dados.nicks_secundarios : []).map((n) => String(n).trim()).filter((n) => n && n.toLowerCase() !== nickPrincipal.toLowerCase()).map((n) => [n.toLowerCase(), n])).values()]; // caixa como digitado, dedupe sem caixa
  const perfilAtual = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: interaction.user.id });
  const indicadoresDetalhados = perfilAtual?.indicadoresDetalhados || {};
  const categoriasCalculadas = calcularCategorias(indicadoresDetalhados);
  const clasAnterioresArray = clasAnteriores ? clasAnteriores.split(',').map((item) => item.trim()).filter(Boolean) : perfilAtual?.clasAnteriores || [];

  const dadosPerfil = {
    guildId: interaction.guildId, userId: interaction.user.id, discordId: interaction.user.id,
    nomeComum: nomeComum || perfilAtual?.nomeComum || null, anoNascimento: anoNascimento || perfilAtual?.anoNascimento || null, mesNascimento: mesNascimento || perfilAtual?.mesNascimento || null,
    dataEntradaOmega: perfilAtual?.dataEntradaOmega || null,
    idade: idade || perfilAtual?.idade || 0, estado: estado || perfilAtual?.estado || null,
    pais: pais || perfilAtual?.pais || null, bio: bio || perfilAtual?.bio || null,
    claAtual: claAtual || perfilAtual?.claAtual || null, clasAnteriores: clasAnterioresArray,
    nick_principal: nickPrincipal, nicks_secundarios: nicksSecundarios,
    rankX1, rankX2, picoRank: picoRank || perfilAtual?.picoRank || null, modoFavorito: modoFavorito || perfilAtual?.modoFavorito || null,
    input, controleTipo: controleTipo || perfilAtual?.controleTipo || null,
    tiktok: tiktok || perfilAtual?.tiktok || null, instagram: instagram || perfilAtual?.instagram || null,
    nickJogo: nickPrincipal, rankSideSwipe: perfilAtual?.rankSideSwipe || 'Unranked',
    indicadoresDetalhados,
    inteligenciaLeitura: categoriasCalculadas.inteligencia_leitura || perfilAtual?.inteligenciaLeitura || 0,
    conhecimentoEvolucao: categoriasCalculadas.conhecimento_evolucao || perfilAtual?.conhecimentoEvolucao || 0,
    controleMecanica: categoriasCalculadas.controle_mecanica || perfilAtual?.controleMecanica || 0,
    ataque: categoriasCalculadas.ataque || perfilAtual?.ataque || 0, defesa: categoriasCalculadas.defesa || perfilAtual?.defesa || 0,
    equipe: categoriasCalculadas.equipe || perfilAtual?.equipe || 0, criatividade: categoriasCalculadas.criatividade || perfilAtual?.criatividade || 0,
    regularidade: categoriasCalculadas.regularidade || perfilAtual?.regularidade || 0
  };

  const agora = new Date();
  dadosPerfil.printsRank = {
    x1: { url: dados.print_x1_url, recebidoEm: agora, consentimentoEm: dados.print_x1_consentimento ? new Date(dados.print_x1_consentimento) : (perfilAtual?.printsRank?.x1?.consentimentoEm || agora) },
    x2: { url: dados.print_x2_url, recebidoEm: agora, consentimentoEm: dados.print_x2_consentimento ? new Date(dados.print_x2_consentimento) : (perfilAtual?.printsRank?.x2?.consentimentoEm || agora) }
  };
  // Revalidação seletiva (Alex 26/12/2026): editar sem mudar rank NÃO
  // reenvia conferência; mudar só x1/x2 confere só esse eixo. Eixo
  // intacto mantém validação (rank*Confirmado não é tocado) e cargo.
  const eixosConferencia = eixosParaConferir(perfilAtual, rankX1, rankX2);
  if (perfilAtual && rankX1 !== perfilAtual.rankX1) dadosPerfil.rankX1Confirmado = null;
  if (perfilAtual && rankX2 !== perfilAtual.rankX2) dadosPerfil.rankX2Confirmado = null;
  if (eixosConferencia.length) {
    dadosPerfil.conferenciaPerfil = { estado: 'pendente', enviadoEm: agora, canalId: null, mensagemId: null, conferidoPor: null, conferidoEm: null };
  }
  const perfilSalvo = await PerfilMembro.findOneAndUpdate({ guildId: interaction.guildId, userId: interaction.user.id }, { $set: dadosPerfil }, { upsert: true, new: true });
  const conferencia = eixosConferencia.length
    ? await enviarConferenciaStaff(interaction.guild, perfilSalvo?.toObject ? perfilSalvo.toObject() : dadosPerfil, process.env, eixosConferencia)
      .catch(() => ({ enviado: false, motivo: 'erro-envio' }))
    : { enviado: false, motivo: 'sem-mudanca-de-rank' };
  if (conferencia.enviado) {
    await PerfilMembro.updateOne({ guildId: interaction.guildId, userId: interaction.user.id },
      { $set: { 'conferenciaPerfil.canalId': conferencia.canalId, 'conferenciaPerfil.mensagemId': conferencia.mensagemId } }).catch(() => {});
  }
  fichaEmAndamento.delete(interaction.user.id);
  await avaliarConquistas(interaction.guildId, interaction.user.id, {
    tipo: 'ficha_salva',
    perfil: perfilSalvo?.toObject ? perfilSalvo.toObject() : dadosPerfil,
    entrouEm: interaction.member?.joinedAt || null
  });

  const games = await getGames(interaction.guildId);
  const selectCargos = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('select_cargos_jogos')
      .setPlaceholder('Escolha os jogos para notificações...')
      .setMinValues(0)
      .setMaxValues(Math.max(1, games.length))
      .addOptions(games.map((game) => ({ label: game.nome, value: game.roleId, description: game.descricaoCargo })))
  );

  return responderFichaNoPainel(interaction, {
    content: `🎉 **Perfil salvo!** ${!eixosConferencia.length
      ? 'Seus ranks não mudaram: validação e cargos mantidos, sem nova conferência.'
      : conferencia.enviado
        ? (eixosConferencia.length === 1
          ? `Só o Rank ${eixosConferencia[0]} mudou: caiu no canal privado da organização para conferência só dele — o outro rank segue validado. Você é avisado no privado quando confirmarem.`
          : 'Ele caiu no canal privado da organização para conferência dos ranks — você é avisado no privado quando confirmarem.')
        : 'A conferência dos ranks ficou pendente para a organização (canal privado ainda não configurado).'}\nEscolha abaixo os avisos que quer receber quando chamarem pro time:`,
    embeds: [],
    components: [selectCargos, new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('btn_ver_perfil').setLabel('Ver meu perfil').setEmoji('👤').setStyle(ButtonStyle.Primary))]
  });
}

async function onAdicionarNickSec(interaction) {
  const input = new TextInputBuilder()
    .setCustomId('novo_nick_sec').setLabel('Novo nick secundário').setPlaceholder('Ex: Omotzin_alt')
    .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(20);
  return interaction.showModal(new ModalBuilder().setCustomId('modal_add_nick_sec').setTitle('Adicionar nick secundário').addComponents(new ActionRowBuilder().addComponents(input)));
}

async function onModalAdicionarNickSec(interaction) {
  const userId = interaction.user.id;
  const prev = normalizarDadosFicha(fichaEmAndamento.get(userId));
  const novoNick = interaction.fields.getTextInputValue('novo_nick_sec').trim(); // caixa preservada como digitado
  const secundarios = Array.isArray(prev.nicks_secundarios) ? [...prev.nicks_secundarios] : [];
  const principal = String(prev.nick_principal_input || prev.nick_principal || '').trim().toLowerCase();
  if (!novoNick || novoNick.length < 3 || novoNick.length > 20 || !NICK_PATTERN.test(novoNick)) {
    return responderFichaNoPainel(interaction, { content: 'Nick inválido. Use 3-20 caracteres.', flags: 64 });
  }
  if (novoNick.toLowerCase() === principal || secundarios.some((n) => String(n).toLowerCase() === novoNick.toLowerCase())) {
    return responderFichaNoPainel(interaction, { content: 'Esse nick já está em uso na sua ficha.', flags: 64 });
  }
  secundarios.push(novoNick);
  const novo = { ...prev, nicks_secundarios: secundarios };
  fichaEmAndamento.set(userId, novo);
  return responderFichaNoPainel(interaction, { ...buildNicksSecundariosView(novo), flags: 64 });
}

async function onRemoverNickSec(interaction) {
  const dados = normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id));
  const secundarios = Array.isArray(dados.nicks_secundarios) ? dados.nicks_secundarios : [];
  const row = new ActionRowBuilder();
  secundarios.forEach((nick) => row.addComponents(new ButtonBuilder().setCustomId(`remove_nick_sec_${nick}`).setLabel(nick).setStyle(ButtonStyle.Danger)));
  row.addComponents(new ButtonBuilder().setCustomId('btn_voltar_nicks').setLabel('Voltar').setStyle(ButtonStyle.Secondary));
  return responderFichaNoPainel(interaction, {
    content: secundarios.length > 0 ? 'Clique no nick que deseja remover:' : 'Nenhum nick cadastrado.',
    embeds: [], components: [row]
  });
}

async function onSelecionarNickParaRemover(interaction) {
  const userId = interaction.user.id;
  const prev = normalizarDadosFicha(fichaEmAndamento.get(userId));
  const removido = interaction.customId.replace(/^remove_nick_sec_/, '');
  const secundarios = (Array.isArray(prev.nicks_secundarios) ? prev.nicks_secundarios : []).filter((nick) => nick !== removido);
  const novo = { ...prev, nicks_secundarios: secundarios };
  fichaEmAndamento.set(userId, novo);
  return responderFichaNoPainel(interaction, buildNicksSecundariosView(novo));
}

async function onVoltarNicks(interaction) {
  return responderFichaNoPainel(interaction, buildNicksSecundariosView(normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id))));
}

async function onCorrigirFichaCampo(interaction) {
  const campoId = interaction.customId.replace(/^btn_corrigir_/, '');
  const dados = normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id));
  const modal = criarModalCorrecao(campoId, dados);
  if (!modal) return;
  return interaction.showModal(modal);
}

async function onModalCorrecaoFicha(interaction) {
  const campoId = interaction.customId.replace(/^modal_ficha_correcao_/, '');
  const campo = obterCampoFicha(campoId);
  if (!campo) return;
  const userId = interaction.user.id;
  const prev = normalizarDadosFicha(fichaEmAndamento.get(userId));
  const novoValor = interaction.fields.getTextInputValue(campoId).trim();
  const novo = { ...prev, [campoId]: novoValor };
  fichaEmAndamento.set(userId, novo);
  return responderFichaNoPainel(interaction, {
    content: `✅ Campo **${campo.label}** corrigido!\nContinue preenchendo as etapas abaixo:`,
    embeds: [],
    components: compactarLinhasComponentes(buildFichaNavegacao(novo))
  });
}

// ─── VISUALIZAÇÃO DE PERFIL (ABAS) ───────────────────────────────────────────

async function onVerPerfil(interaction, _mensagemFuncionalidade = null) {
  const userId = interaction.user.id;
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId });
  const voltarAoHub = [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('hub_voltar_principal').setLabel('← Voltar ao painel').setStyle(ButtonStyle.Secondary))];

  if (!perfil || !perfil.nick_principal) {
    const criar = [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('btn_editar_ficha').setLabel('Criar minha ficha').setEmoji('📋').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('hub_voltar_principal').setLabel('← Voltar ao painel').setStyle(ButtonStyle.Secondary)
    )];
    return responderFichaNoPainel(interaction, { content: '📋 Você ainda não preencheu sua ficha. Bora criar?', embeds: [], components: criar });
  }

  const embed = buildEmbedFicha(perfil, interaction.member);
  const navButtons = buildNavegacaoNichosPerfil(userId, 'ficha');
  return responderFichaNoPainel(interaction, { content: '', embeds: [embed], components: compactarLinhasComponentes([...navButtons, rowEditarFicha()]) });
}

// Navegação entre abas: Ficha
async function onAbaFicha(interaction) {
  const targetId = interaction.customId.replace(/^btn_aba_perfil_ficha_/, '');
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: targetId });
  const member = await interaction.guild.members.fetch(targetId).catch(() => null);
  if (!perfil) return responderFichaNoPainel(interaction, { content: '❌ Perfil não encontrado.', embeds: [], components: [] });
  const embed = buildEmbedFicha(perfil, member);
  const nav = buildNavegacaoNichosPerfil(targetId, 'ficha');
  const extras = targetId === interaction.user.id ? [rowEditarFicha()] : [];
  return responderFichaNoPainel(interaction, { content: '', embeds: [embed], components: compactarLinhasComponentes([...nav, ...extras]) });
}

// Navegação entre abas: Avaliação
async function onAbaAvaliacao(interaction) {
  const targetId = interaction.customId.replace(/^btn_aba_perfil_avaliacao_/, '');
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: targetId });
  const member = await interaction.guild.members.fetch(targetId).catch(() => null);
  if (!perfil) return responderFichaNoPainel(interaction, { content: '❌ Perfil não encontrado.', embeds: [], components: [] });
  const embed = buildEmbedAvaliacao(perfil, member, { dono: targetId === interaction.user.id });
  const nav = buildNavegacaoNichosPerfil(targetId, 'avaliacao');
  return responderFichaNoPainel(interaction, { content: '', embeds: [embed], components: compactarLinhasComponentes(nav) });
}

// Navegação entre abas: Stats & Medalhas
async function onAbaStats(interaction) {
  const targetId = interaction.customId.replace(/^btn_aba_perfil_stats_/, '');
  return renderizarAbaStats(interaction, targetId);
}

// ─── SELEÇÃO DE PERFIL (BUSCA) ────────────────────────────────────────────────

async function onAbrirSelecionarPerfil(interaction, _mensagemFuncionalidade = null) {
  if (!interaction.guild) {
    const payload = { content: '❌ Essa ação só funciona em servidor.', embeds: [], components: [] };
    return responderFichaNoPainel(interaction, payload);
  }

  const selectUser = new UserSelectMenuBuilder()
    .setCustomId('select_user_perfil')
    .setPlaceholder('🔍 Pesquise ou selecione qualquer membro do servidor...')
    .setMaxValues(1);

  const rowSelect = new ActionRowBuilder().addComponents(selectUser);
  const rowAcoes = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('btn_abrir_busca_nick').setLabel('Buscar por Nick / Nome').setStyle(ButtonStyle.Primary).setEmoji('🔎'),
    new ButtonBuilder().setCustomId('btn_editar_ficha').setLabel('Editar minha ficha').setStyle(ButtonStyle.Secondary).setEmoji('✏️'),
    new ButtonBuilder().setCustomId('hub_voltar_principal').setLabel('← Voltar ao painel').setStyle(ButtonStyle.Secondary)
  );

  const payload = {
    content: '🔍 **Consulta de Perfis Ômega:**\nSelecione um membro ou busque pelo nick registrado:',
    embeds: [],
    components: compactarLinhasComponentes([rowSelect, rowAcoes])
  };

  return responderFichaNoPainel(interaction, payload);
}

async function onSelectUserPerfil(interaction) {
  const targetId = interaction.values[0];
  const member = await interaction.guild.members.fetch(targetId).catch(() => null);
  if (!member) {
    return responderFichaNoPainel(interaction, {
      content: '❌ Não foi possível localizar esse membro.',
      embeds: [],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('btn_abrir_select_ver_perfil').setLabel('← Voltar à busca').setStyle(ButtonStyle.Secondary))]
    });
  }

  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: targetId });
  if (!perfil) {
    return responderFichaNoPainel(interaction, {
      content: `❌ **${member.displayName}** ainda não completou a ficha.`,
      embeds: [],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_abrir_select_ver_perfil').setLabel('← Buscar outro membro').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('hub_voltar_principal').setLabel('Voltar ao painel').setStyle(ButtonStyle.Secondary)
      )]
    });
  }

  const embed = buildEmbedFicha(perfil, member);
  const nav = buildNavegacaoNichosPerfil(targetId, 'ficha');
  return responderFichaNoPainel(interaction, { content: '', embeds: [embed], components: compactarLinhasComponentes(nav) });
}

async function onAbrirBuscaNickModal(interaction) {
  const modal = new ModalBuilder().setCustomId('modal_buscar_perfil_nick').setTitle('Buscar Perfil por Nick');
  const inputNick = new TextInputBuilder().setCustomId('termo_busca_nick').setLabel('Digite o nick ou nome do jogador:').setPlaceholder('Ex: Omotzin, Flavio').setStyle(TextInputStyle.Short).setRequired(true);
  modal.addComponents(new ActionRowBuilder().addComponents(inputNick));
  return interaction.showModal(modal);
}

async function onModalBuscarPerfilNick(interaction) {
  if (!interaction || !interaction.isModalSubmit) return;
  const termo = interaction.fields.getTextInputValue('termo_busca_nick').trim();
  if (!termo) return responderFichaNoPainel(interaction, { content: '❌ Digite um termo para busca.', embeds: [], components: [] });
  const termoRegex = new RegExp(termo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const perfil = await PerfilMembro.findOne({
    guildId: interaction.guildId,
    $or: [{ nick_principal: termoRegex }, { nicks_secundarios: termoRegex }, { nickJogo: termoRegex }]
  });

  if (!perfil) {
    return responderFichaNoPainel(interaction, {
      content: `❌ Nenhum perfil encontrado para **"${termo}"**.`,
      embeds: [],
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('btn_abrir_busca_nick').setLabel('Tentar novamente').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('btn_abrir_select_ver_perfil').setLabel('← Voltar à lista').setStyle(ButtonStyle.Secondary)
      )]
    });
  }

  const member = await interaction.guild.members.fetch(perfil.userId).catch(() => null);
  const embed = buildEmbedFicha(perfil, member);
  const nav = buildNavegacaoNichosPerfil(perfil.userId, 'ficha');
  return responderFichaNoPainel(interaction, { content: `🔍 Resultado para **"${termo}"**:`, embeds: [embed], components: compactarLinhasComponentes(nav) });
}

// ─── ADMIN: STATS ─────────────────────────────────────────────────────────────

async function onAbrirModalAdminEstatistica(interaction) {
  if (!hasPermissaoAdmin(interaction.member)) {
    return responderFichaNoPainel(interaction, { content: '❌ Apenas administradores ou membros de staff podem alterar essas estatísticas.', embeds: [], components: [] });
  }
  const [, prefixo, campo, targetId] = interaction.customId.match(/^btn_admin_(add|minus)_(gol|assist|save|chutes|mvp|pontuacao)_(.+)$/) || [];
  if (!prefixo || !campo || !targetId) return;
  return interaction.showModal(buildAdminStatModal(prefixo, campo, targetId));
}

async function onAdminIncrement(interaction) {
  if (!interaction || !interaction.isModalSubmit) return;
  if (!hasPermissaoAdmin(interaction.member)) {
    return responderFichaNoPainel(interaction, { content: '❌ Apenas administradores ou membros de staff podem alterar essas estatísticas.', embeds: [], components: [] });
  }

  const match = interaction.customId.match(/^modal_admin_stat_(add|minus)_(gol|assist|save|chutes|mvp|pontuacao)_(.+)$/);
  if (!match) return;
  const [, prefixo, campo, targetId] = match;
  const valorTexto = interaction.fields.getTextInputValue('admin_stat_valor').trim();
  if (!/^-?\d+(?:[.,]\d+)?$/.test(valorTexto.replace(/\s/g, ''))) {
    return responderFichaNoPainel(interaction, { content: '❌ Digite apenas números no campo de valor.', embeds: [], components: [] });
  }

  const camposMap = { gol: 'gols', assist: 'assist', save: 'saves', chutes: 'chutes', mvp: 'mvps', pontuacao: 'pontuacao' };
  const fieldName = camposMap[campo];
  if (!fieldName) return;
  const valorAbs = Number(valorTexto.replace(',', '.'));
  if (!Number.isFinite(valorAbs)) return;
  const valor = prefixo === 'minus' ? -Math.abs(valorAbs) : Math.abs(valorAbs);

  const perfilAtualizado = await PerfilMembro.findOneAndUpdate(
    { guildId: interaction.guildId, userId: targetId },
    { $inc: { [fieldName]: valor } },
    { upsert: true, new: true }
  );

  const target = await interaction.guild.members.fetch(targetId).catch(() => null);
  return renderizarAbaStats(interaction, targetId, perfilAtualizado, target);
}

// ─── ADMIN: CADASTRO DE TÍTULOS (FLUXO POR ETAPAS) ──────────────────────────

// Etapa 1: Abrir escolha de colocação/tipo
async function onAbrirEscolhaTitulo(interaction) {
  if (!hasPermissaoAdmin(interaction.member)) {
    return responderFichaNoPainel(interaction, { content: '❌ Apenas administradores ou membros de staff podem cadastrar títulos.', embeds: [], components: [] });
  }
  const targetId = interaction.customId.replace(/^btn_admin_add_titulo_/, '');
  return responderFichaNoPainel(interaction, {
    content: '🏆 **Cadastrar Título de Campeonato**\nEscolha a colocação e a categoria do título conquistado:',
    embeds: [],
    components: compactarLinhasComponentes(buildEscolhaTituloBotoes(targetId))
  });
}

// Etapa 2: Após escolha de colocação/tipo → escolher formato de campeonato
async function onEscolherColocacaoTitulo(interaction) {
  if (!hasPermissaoAdmin(interaction.member)) {
    return responderFichaNoPainel(interaction, { content: '❌ Sem permissão.', embeds: [], components: [] });
  }
  const match = interaction.customId.match(/^btn_escolha_titulo_(omega|comunidade)_([123])_(.+)$/);
  if (!match) return;
  const [, tipo, colocacaoStr, targetId] = match;
  const colocacao = Number(colocacaoStr);
  const icones = { 1: '🥇', 2: '🥈', 3: '🥉' };
  const labelTipo = tipo === 'omega' ? 'ÔMEGA Oficial' : 'Comunidade';

  return responderFichaNoPainel(interaction, {
    content: `${icones[colocacao]} **${colocacao}º Lugar — ${labelTipo}**\nAgora escolha o formato do campeonato:`,
    embeds: [],
    components: compactarLinhasComponentes(buildEscolhaFormatoTorneio(tipo, colocacao, targetId))
  });
}

// Etapa 3A: Formato Eliminatórias → abrir Modal Semifinais
async function onFormatoEliminatoria(interaction) {
  if (!hasPermissaoAdmin(interaction.member)) return;
  const match = interaction.customId.match(/^btn_formato_elim_(omega|comunidade)_([123])_(.+)$/);
  if (!match) return;
  const [, tipo, colocacaoStr, targetId] = match;
  return interaction.showModal(buildModalSemifinais(tipo, colocacaoStr, targetId));
}

// Etapa 3B: Formato Colocação → abrir Modal Tabela
async function onFormatoColocacao(interaction) {
  if (!hasPermissaoAdmin(interaction.member)) return;
  const match = interaction.customId.match(/^btn_formato_coloc_(omega|comunidade)_([123])_(.+)$/);
  if (!match) return;
  const [, tipo, colocacaoStr, targetId] = match;
  return interaction.showModal(buildModalTabelaColocacao(tipo, colocacaoStr, targetId));
}

// Etapa 3A submit: Semis preenchidas → mostrar botão para abrir modal de Finais
async function onSubmitSemifinais(interaction) {
  if (!interaction || !interaction.isModalSubmit) return;
  if (!hasPermissaoAdmin(interaction.member)) return;

  const match = interaction.customId.match(/^modal_titulo_semis_(omega|comunidade)_([123])_(.+)$/);
  if (!match) return;
  const [, tipo, colocacaoStr, targetId] = match;

  const campeonato = interaction.fields.getTextInputValue('semis_campeonato').trim();
  const edicao = interaction.fields.getTextInputValue('semis_edicao').trim() || null;
  const time1Raw = interaction.fields.getTextInputValue('semis_time1').trim() || null;
  const time2Raw = interaction.fields.getTextInputValue('semis_time2').trim() || null;

  // Parseia "Nome do Time — Nick1 + Nick2" separando nome de jogadores pelo "—" ou por ":"
  function parsearTime(texto) {
    if (!texto) return { nome: null, jogadores: null };
    const sep = texto.includes('—') ? '—' : (texto.includes(':') ? ':' : null);
    if (sep) {
      const [nome, ...resto] = texto.split(sep);
      return { nome: nome.trim(), jogadores: resto.join(sep).trim() };
    }
    return { nome: null, jogadores: texto.trim() };
  }

  const t1 = parsearTime(time1Raw);
  const t2 = parsearTime(time2Raw);

  const estadoParcial = {
    tipo, colocacao: Number(colocacaoStr), campeonato, edicao,
    semifinais: { time1Nome: t1.nome, time1Jogadores: t1.jogadores, time2Nome: t2.nome, time2Jogadores: t2.jogadores }
  };
  tituloEmCadastro.set(`${interaction.user.id}:${targetId}`, estadoParcial);

  // Mostrar botão para prosseguir com o Modal de Finais
  const rowProximo = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_abrir_finais_${tipo}_${colocacaoStr}_${targetId}`)
      .setLabel('Preencher a Final →')
      .setStyle(ButtonStyle.Primary).setEmoji('⚔️'),
    new ButtonBuilder()
      .setCustomId(`btn_admin_add_titulo_${targetId}`)
      .setLabel('← Recomeçar')
      .setStyle(ButtonStyle.Secondary)
  );

  const resumoSemis = [
    `📋 **Campeonato:** ${campeonato}${edicao ? ` (${edicao})` : ''}`,
    `🔹 **Semifinalistas:**`,
    time1Raw ? `  • Time 1: ${time1Raw}` : null,
    time2Raw ? `  • Time 2: ${time2Raw}` : null
  ].filter(Boolean).join('\n');

  return responderFichaNoPainel(interaction, {
    content: `✅ **Semifinais registradas!**\n\n${resumoSemis}\n\nAgora preencha os dados da **Final** para concluir o cadastro:`,
    embeds: [],
    components: compactarLinhasComponentes([rowProximo])
  });
}

// Botão: abrir modal de finais (após semis)
async function onAbrirModalFinais(interaction) {
  if (!hasPermissaoAdmin(interaction.member)) return;
  const match = interaction.customId.match(/^btn_abrir_finais_(omega|comunidade)_([123])_(.+)$/);
  if (!match) return;
  const [, tipo, colocacaoStr, targetId] = match;
  return interaction.showModal(buildModalFinais(tipo, colocacaoStr, targetId));
}

// Etapa Final submit: Salvar título completo (eliminatórias)
async function onSubmitFinais(interaction) {
  if (!interaction || !interaction.isModalSubmit) return;
  if (!hasPermissaoAdmin(interaction.member)) return;

  const match = interaction.customId.match(/^modal_titulo_finais_(omega|comunidade)_([123])_(.+)$/);
  if (!match) return;
  const [, tipo, colocacaoStr, targetId] = match;

  const estadoParcial = tituloEmCadastro.get(`${interaction.user.id}:${targetId}`);
  if (!estadoParcial) {
    return responderFichaNoPainel(interaction, { content: '❌ Sessão de cadastro expirou. Comece novamente.', embeds: [], components: [] });
  }

  const finais1Raw = interaction.fields.getTextInputValue('finais_time1').trim() || null;
  const finais2Raw = interaction.fields.getTextInputValue('finais_time2').trim() || null;
  const modo = interaction.fields.getTextInputValue('finais_modo').trim() || null;

  function parsearTime(texto) {
    if (!texto) return { nome: null, jogadores: null };
    const sep = texto.includes('—') ? '—' : (texto.includes(':') ? ':' : null);
    if (sep) {
      const [nome, ...resto] = texto.split(sep);
      return { nome: nome.trim(), jogadores: resto.join(sep).trim() };
    }
    return { nome: null, jogadores: texto.trim() };
  }

  const f1 = parsearTime(finais1Raw);
  const f2 = parsearTime(finais2Raw);

  const tituloCompleto = {
    tipo: estadoParcial.tipo,
    colocacao: estadoParcial.colocacao,
    formato: 'eliminatoria',
    campeonato: estadoParcial.campeonato,
    edicao: estadoParcial.edicao || null,
    semifinais: estadoParcial.semifinais || null,
    finais: { time1Nome: f1.nome, time1Jogadores: f1.jogadores, time2Nome: f2.nome, time2Jogadores: f2.jogadores, modo },
    colocacoesTabela: null,
    cadastradoEm: new Date()
  };

  const icone = { 1: '🥇', 2: '🥈', 3: '🥉' }[tituloCompleto.colocacao] || '🏆';
  const tituloString = `${icone} ${tituloCompleto.colocacao}º - ${tituloCompleto.campeonato}${tituloCompleto.edicao ? ` (${tituloCompleto.edicao})` : ''}`;

  const perfilAtualizado = await PerfilMembro.findOneAndUpdate(
    { guildId: interaction.guildId, userId: targetId },
    { $push: { titulosDetalhados: tituloCompleto, titulosLista: tituloString }, $inc: { titulos: 1 } },
    { upsert: true, new: true }
  );

  tituloEmCadastro.delete(`${interaction.user.id}:${targetId}`);

  const target = await interaction.guild.members.fetch(targetId).catch(() => null);
  await renderizarAbaStats(interaction, targetId, perfilAtualizado, target);
}

// Submit: Formato Colocação Direta
async function onSubmitTabelaColocacao(interaction) {
  if (!interaction || !interaction.isModalSubmit) return;
  if (!hasPermissaoAdmin(interaction.member)) return;

  const match = interaction.customId.match(/^modal_titulo_tabela_(omega|comunidade)_([123])_(.+)$/);
  if (!match) return;
  const [, tipo, colocacaoStr, targetId] = match;

  const campeonatoRaw = interaction.fields.getTextInputValue('tabela_campeonato').trim();
  const primeiro = interaction.fields.getTextInputValue('tabela_primeiro').trim() || null;
  const segundo = interaction.fields.getTextInputValue('tabela_segundo').trim() || null;
  const terceiro = interaction.fields.getTextInputValue('tabela_terceiro').trim() || null;
  const quarto = interaction.fields.getTextInputValue('tabela_quarto').trim() || null;

  // Campeonato pode ter edição separada por "--" ou "—"
  let campeonato = campeonatoRaw;
  let edicao = null;
  const sepIdx = campeonatoRaw.search(/\s*[—\-]{1,2}\s*/);
  if (sepIdx > 0) {
    campeonato = campeonatoRaw.slice(0, sepIdx).trim();
    edicao = campeonatoRaw.slice(sepIdx).replace(/^[\s—\-]+/, '').trim() || null;
  }

  const colocacao = Number(colocacaoStr);
  const icone = { 1: '🥇', 2: '🥈', 3: '🥉' }[colocacao] || '🏆';
  const tituloString = `${icone} ${colocacao}º - ${campeonato}${edicao ? ` (${edicao})` : ''}`;

  const tituloCompleto = {
    tipo,
    colocacao,
    formato: 'colocacao',
    campeonato,
    edicao,
    semifinais: null,
    finais: null,
    colocacoesTabela: { primeiro, segundo, terceiro, quarto },
    cadastradoEm: new Date()
  };

  const perfilAtualizado = await PerfilMembro.findOneAndUpdate(
    { guildId: interaction.guildId, userId: targetId },
    { $push: { titulosDetalhados: tituloCompleto, titulosLista: tituloString }, $inc: { titulos: 1 } },
    { upsert: true, new: true }
  );

  const target = await interaction.guild.members.fetch(targetId).catch(() => null);
  await renderizarAbaStats(interaction, targetId, perfilAtualizado, target);
}

// ─── CARGOS DE JOGOS ─────────────────────────────────────────────────────────

async function onSelectCargos(interaction) {
  const games = await getGames(interaction.guildId);
  const roleIds = games.map((game) => game.roleId).filter(Boolean);
  const selecionados = new Set(interaction.values);
  const adicionar = roleIds.filter((roleId) => selecionados.has(roleId));
  const remover = roleIds.filter((roleId) => !selecionados.has(roleId));
  const resultados = await Promise.allSettled([
    adicionar.length ? interaction.member.roles.add(adicionar) : Promise.resolve(),
    remover.length ? interaction.member.roles.remove(remover) : Promise.resolve()
  ]);

  if (resultados.some((r) => r.status === 'rejected')) {
    return responderFichaNoPainel(interaction, {
      content: '⚠️ Perfil salvo, mas não consegui atualizar todos os cargos. Verifique as permissões do bot.',
      embeds: [],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('hub_voltar_principal').setLabel('Ir ao painel').setStyle(ButtonStyle.Primary))]
    });
  }

  return responderFichaNoPainel(interaction, {
    content: '🎉 **Ficha de Membro concluída com sucesso!**\nVocê já está pronto para jogar com a galera da Ômega.',
    embeds: [],
    components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('hub_voltar_principal').setLabel('Ir ao painel principal').setStyle(ButtonStyle.Success))]
  });
}

// ─── REGISTRO DE HANDLERS ─────────────────────────────────────────────────────

function register(registry) {
  // Ficha
  registry.button('btn_iniciar_ficha', onIniciarFicha);
  registry.button('btn_editar_ficha', onEditarFicha);
  registry.button(/^btn_etapa_\d+$/, onAbrirEtapaFicha);
  registry.button('btn_confirmar_etapa2', onConfirmarEtapa2);
  registry.button('btn_nicks_sec_nav', (interaction) => responderFichaNoPainel(interaction, buildNicksSecundariosView(normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id)))));
  registry.button('btn_salvar_concluir_ficha', onSalvarConcluirFicha);
  registry.button('btn_perfil_nick', (interaction) => interaction.showModal(buildFichaModalEtapa(2, normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id)))));
  registry.button('btn_perfil_bio', (interaction) => interaction.showModal(buildFichaModalEtapa(2, normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id)))));
  registry.button('btn_voltar_etapas_perfil', (interaction) => responderFichaNoPainel(interaction, {
    content: '📋 **Meu Perfil — 5 etapas**', embeds: [],
    components: compactarLinhasComponentes(buildFichaNavegacao(normalizarDadosFicha(fichaEmAndamento.get(interaction.user.id))))
  }));
  registry.button('btn_print_rank_x1', onPedirPrintRank);
  registry.button('btn_print_rank_x2', onPedirPrintRank);
  const conf = criarHandlersConferencia(PerfilMembro);
  registry.button(/^staff_print_novo_\d+$/, conf.onStaffPedirPrintNovo);
  registry.select(/^staff_rank_(x1|x2)_\d+$/, conf.onStaffRankConfirmado);
  registry.button('btn_add_nick_sec', onAdicionarNickSec);
  registry.button('btn_remove_nick_sec', onRemoverNickSec);
  registry.button(/^remove_nick_sec_/, onSelecionarNickParaRemover);
  registry.button('btn_voltar_nicks', onVoltarNicks);
  registry.button(/^btn_corrigir_/, onCorrigirFichaCampo);

  // Visualização de perfil por abas
  registry.button('btn_ver_perfil', onVerPerfil);
  registry.button(/^btn_aba_perfil_ficha_/, onAbaFicha);
  registry.button(/^btn_aba_perfil_avaliacao_/, onAbaAvaliacao);
  registry.button(/^btn_aba_perfil_stats_/, onAbaStats);

  // Busca de membros
  registry.button('btn_abrir_select_ver_perfil', onAbrirSelecionarPerfil);
  registry.button('btn_abrir_busca_nick', onAbrirBuscaNickModal);

  // Admin: stats
  registry.button(/^btn_admin_(add|minus)_(gol|assist|save|chutes|mvp|pontuacao)_[0-9]+$/, onAbrirModalAdminEstatistica);

  // Admin: fluxo de títulos
  registry.button(/^btn_admin_add_titulo_[0-9]+$/, onAbrirEscolhaTitulo);
  registry.button(/^btn_escolha_titulo_(omega|comunidade)_[123]_[0-9]+$/, onEscolherColocacaoTitulo);
  registry.button(/^btn_formato_elim_(omega|comunidade)_[123]_[0-9]+$/, onFormatoEliminatoria);
  registry.button(/^btn_formato_coloc_(omega|comunidade)_[123]_[0-9]+$/, onFormatoColocacao);
  registry.button(/^btn_abrir_finais_(omega|comunidade)_[123]_[0-9]+$/, onAbrirModalFinais);

  // Modals
  registry.modal(/^modal_admin_stat_(add|minus)_(gol|assist|save|chutes|mvp|pontuacao)_[0-9]+$/, onAdminIncrement);
  registry.modal(/^modal_titulo_semis_(omega|comunidade)_[123]_[0-9]+$/, onSubmitSemifinais);
  registry.modal(/^modal_titulo_finais_(omega|comunidade)_[123]_[0-9]+$/, onSubmitFinais);
  registry.modal(/^modal_titulo_tabela_(omega|comunidade)_[123]_[0-9]+$/, onSubmitTabelaColocacao);
  registry.modal('modal_buscar_perfil_nick', onModalBuscarPerfilNick);
  registry.modal(/^modal_ficha_correcao_/, onModalCorrecaoFicha);
  registry.modal('modal_add_nick_sec', onModalAdicionarNickSec);
  registry.modal(/^modal_ficha_perfil_\d+$/, onModalFichaPerfil);

  // Selects
  registry.select('select_cargos_jogos', onSelectCargos);
  registry.select('select_ver_perfil', onSelectUserPerfil);
  registry.select('select_user_perfil', onSelectUserPerfil);
  registry.select('select_ficha_input', onSelectFichaOpcao);
  registry.select('select_ficha_rank_x1', onSelectFichaOpcao);
  registry.select('select_ficha_rank_x2', onSelectFichaOpcao);
  registry.select('select_remove_nick_sec', onSelecionarNickParaRemover);
}

module.exports = {
  register,
  buildPerfilEmbed,
  calcularIdade,
  calcularCategorias,
  MAPA_INDICADORES,
  onVerPerfil,
  onAbrirSelecionarPerfil,
  onSelectVerPerfil: onSelectUserPerfil,
  onSelectFichaOpcao, onConfirmarEtapa2, onModalAdicionarNickSec, onAbrirEtapaFicha, onModalFichaPerfil, fichaEmAndamento,
  onVoltarNicks,
  onIniciarFicha,
  onEditarFicha,
  aoMensagemPerfilPrint, printAguardando,
  telaEtapa2, telaEtapa5, etapaPerfilCompleta, abrirEtapaPerfil, avancarAposEtapa,
  responderFichaNoPainel
};
