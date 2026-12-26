// Telas da arte de membro em stand-by: tudo efêmero, só o dono vê.
// Retomada pelo hub ("Continuar minha arte") volta do ponto parado;
// cada resposta salva o rascunho na hora.
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
  StringSelectMenuBuilder, StringSelectMenuOptionBuilder
} = require('discord.js');
const catalogo = require('./catalogo');
const render = require('./render');
// Arte sendo vista na galeria por membro (transitório; escolha salva no rascunho).
const vendo = new Map();
const ArteMembro = require('../../db/models/arteMembro');
const PerfilMembro = require('../../db/models/perfilMembro');
const { responderEfemero, deferirPainelMutavel, registrarErroInteracao } = require('../hub/efemero');
const { idadeDoPerfil } = require('../lgpd/service');
const svc = require('./service');

// Defere ANTES de banco/render: o Discord dá ~3s para a primeira resposta
// e o clique faz consultas ao Mongo (galeria/ajuste ainda montam imagem
// com Sharp) — sem defer, no Render Free estoura e o membro vê "sua
// interação falhou" (bug de 25/12/2026). Mesmo padrão do Álbum.
// Modal (arte_musica_abrir) é a exceção: showModal não aceita defer.
async function deferArte(interaction) {
  // Painel estático + mutável efêmera abaixo (padrão de Alex, 25/12/2026).
  // Falha do defer fica registrada p/ diagnóstico, nunca engolida calada.
  return deferirPainelMutavel(interaction);
}

// Timeout em TODA etapa do clique (bug 25/12/2026 18h22: botão
// carregando infinito na conta Alxs, ultimoErroInteracao null —
// travamento sem exceção em etapa sem timeout não deixava rastro).
// Cada etapa estourada vira erro registrado + tela honesta.
function comTimeout(promise, ms, rotulo) {
  let timer;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const e = new Error(`${rotulo} demorou mais de ${ms}ms`);
        e.code = 'ETAPA_TIMEOUT';
        reject(e);
      }, ms);
    })
  ]).finally(() => clearTimeout(timer));
}

let T_BANCO = 6000;
let T_RENDER = 12000;
let T_RESPOSTA = 10000;
let T_ABRIR = 15000;
// Só para teste provar travamento sem esperar os tempos reais.
function _definirTimeoutsParaTeste(t = {}) {
  if (t.banco) T_BANCO = t.banco;
  if (t.render) T_RENDER = t.render;
  if (t.resposta) T_RESPOSTA = t.resposta;
  if (t.abrir) T_ABRIR = t.abrir;
}

async function perfilComTimeout(interaction) {
  try {
    return await comTimeout(
      PerfilMembro.findOne({ guildId: interaction.guildId, userId: interaction.user.id }).lean(),
      T_BANCO, 'Banco do perfil');
  } catch (_) { return null; }
}

async function salvarComTimeout(rascunho) {
  if (typeof rascunho?.save === 'function') {
    await comTimeout(rascunho.save(), T_BANCO, 'Salvar rascunho da arte');
  }
}

// Tela honesta de erro na própria mutável, com botão de tentar de novo:
// interação nunca morre sem resposta depois do defer.
async function telaErroArte(interaction, err) {
  registrarErroInteracao(interaction, err, 'arte');
  console.error('Erro na arte de membro:', err?.message);
  return comTimeout(responderEfemero(interaction, {
    content: '🎨 Ops, travei ao abrir sua arte agora. Seu rascunho está salvo do ponto onde parou — toca em **Tentar de novo**.',
    embeds: [],
    components: [new ActionRowBuilder().addComponents(
      botao('hub_btn_arte', 'Tentar de novo', ButtonStyle.Primary)
    )]
  }), T_RESPOSTA, 'Tela de erro da arte').catch(() => null);
}

async function obterOuCriar(guildId, userId) {
  let r = await comTimeout(ArteMembro.findOne({ guildId, userId }), T_BANCO, 'Banco da arte');
  if (!r) {
    try {
      r = await comTimeout(ArteMembro.create({ guildId, userId, estado: 'aguardando-dados' }), T_BANCO, 'Banco da arte');
    } catch (err) {
      // Clique duplo / corrida no índice único: relê o que o outro criou.
      if (err?.code === 11000) r = await comTimeout(ArteMembro.findOne({ guildId, userId }), T_BANCO, 'Banco da arte');
      else throw err;
    }
  }
  return r;
}

function botao(id, label, style = ButtonStyle.Secondary) {
  return new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
}

async function payloadArte(interaction, rascunho) {
  const perfil = await perfilComTimeout(interaction);
  const r = rascunho.respostas || {};
  const linhas = [
    '🎨 **Minha arte de membro** — só você vê esta tela.',
    `Estado: **${svc.ROTULOS_ESTADO[rascunho.estado] || rascunho.estado}**. Seu rascunho fica salvo a cada resposta, sem prazo — e pausar não bloqueia nível nem benefício nenhum.`,
    ''
  ];
  const rows = [];

  if (rascunho.estado === 'publicada') {
    linhas.push('✅ Sua arte já foi publicada. Ω');
    return { content: linhas.join('\n'), embeds: [], components: [] };
  }
  if (rascunho.estado === 'pausada') {
    linhas.push('⏸️ Arte pausada. Quando quiser, continua exatamente daqui.');
    rows.push(new ActionRowBuilder().addComponents(
      botao('arte_retomar', 'Continuar minha arte', ButtonStyle.Primary),
      botao('arte_cancelar', 'Cancelar e apagar rascunho', ButtonStyle.Danger)
    ));
    return { content: linhas.join('\n'), embeds: [], components: rows };
  }
  if (rascunho.estado === 'aprovada-na-fila') {
    const aprovadas = await comTimeout(
      ArteMembro.find({ guildId: interaction.guildId, estado: 'aprovada-na-fila' })
        .sort({ 'fila.entrouEm': 1 }).lean(),
      T_BANCO, 'Banco da fila da arte').catch(() => []);
    const pos = svc.posicaoNaFila(rascunho, aprovadas);
    linhas.push(`✅ Prévia v${rascunho.previa?.aprovadaVersao ?? '-'} aprovada${pos ? ` — você é o nº ${pos} da fila` : ''}. A publicação é espaçada, sem despejar todo mundo no mesmo dia.`);
    linhas.push('Quer mudar algo? Editar gera prévia nova e pede aprovação de novo — nunca publica versão diferente da aprovada.');
    rows.push(new ActionRowBuilder().addComponents(
      botao('arte_editar', 'Editar respostas'),
      botao('arte_pausar', 'Pausar'),
      botao('arte_cancelar', 'Cancelar e apagar rascunho', ButtonStyle.Danger)
    ));
    return { content: linhas.join('\n'), embeds: [], components: rows };
  }
  if (rascunho.estado === 'precisa-correcao') {
    linhas.push(`🛠️ Precisa de correção${rascunho.correcaoMotivo ? `: ${rascunho.correcaoMotivo}` : ''}. Ajusta abaixo que a gente gera prévia nova.`);
  }

  const passo = svc.proximoPasso(rascunho);
  if (passo === 'dados') {
    const idade = idadeDoPerfil(perfil);
    linhas.push(idade
      ? `Sua idade (${idade}) entra na arte? É consentimento separado — sem ela, a arte sai na variante sem o espaço de idade, sem buraco visual.`
      : 'Você não informou idade no Perfil, então a arte sai sem o espaço de idade. Quer exibir idade se informar depois?');
    rows.push(new ActionRowBuilder().addComponents(
      botao('arte_idade_sim', 'Sim, mostrar minha idade', ButtonStyle.Primary),
      botao('arte_idade_nao', 'Não mostrar idade')
    ));
  } else if (passo === 'foto') {
    linhas.push('Como sua imagem entra na arte? Foto só com seu consentimento de uso na comunidade, revogável quando quiser. Sem foto, a arte usa seu avatar ou só o nick.');
    rows.push(new ActionRowBuilder().addComponents(
      botao('arte_foto_foto', 'Usar minha foto (consinto)', ButtonStyle.Primary),
      botao('arte_foto_avatar', 'Usar meu avatar do Discord'),
      botao('arte_foto_sem', 'Sem foto, só nick')
    ));
    if (r.fotoEscolha === 'foto') {
      linhas.push(r.fotoUrl
        ? 'Foto recebida. Ajuste o enquadramento (zoom e posição) com prévia ao vivo antes de seguir.'
        : 'Toque em **Enviar minha foto**: o Ômot te chama no privado e você manda a imagem por lá.');
      rows.push(new ActionRowBuilder().addComponents(
        botao('arte_foto_enviar', r.fotoUrl ? 'Trocar foto' : 'Enviar minha foto', ButtonStyle.Primary),
        ...(r.fotoUrl ? [botao('arte_foto_ajustar', 'Ajustar enquadramento')] : [])
      ));
    }
  } else if (passo === 'galeria') {
    return payloadGaleria(interaction, rascunho, perfil, linhas);
  } else if (passo === 'musica') {
    linhas.push('Qual música acompanha sua publicação no Instagram? Nome e artista — e já deixa uma segunda opção, caso a primeira não esteja disponível no app.');
    rows.push(new ActionRowBuilder().addComponents(
      botao('arte_musica_abrir', 'Informar música', ButtonStyle.Primary),
      botao('arte_musica_sem', 'Publicar sem música')
    ));
  } else {
    svc.gerarPrevia(rascunho, perfil);
    await salvarComTimeout(rascunho).catch(() => {});
    linhas.push(`🖼️ **Prévia v${rascunho.previa.versao}** — confira antes de aprovar:`);
    linhas.push(`• Nick: **${perfil?.nick_principal || '(complete seu Perfil)'}**`);
    linhas.push(`• Local: ${[perfil?.estado, perfil?.pais].filter(Boolean).join(' • ') || '-'}`);
    linhas.push(`• Idade: ${r.exibirIdade && r.idadeNaArte ? `${r.idadeNaArte} anos` : 'não exibida'}`);
    linhas.push(`• Imagem: ${{ foto: 'sua foto consentida', avatar: 'avatar do Discord', 'sem-foto': 'sem foto, só nick' }[r.fotoEscolha] || '-'}`);
    linhas.push(`• Música: ${svc.musicaTexto(r) || 'sem música'}`);
    const arteSel = catalogo.artePorId(r.arteEscolhida);
    if (arteSel) linhas.push(`• Arte: **${arteSel.nome}** (escolha livre, sem escada de nível)`);
    rows.push(new ActionRowBuilder().addComponents(
      botao('arte_aprovar', 'Aprovar e entrar na fila', ButtonStyle.Success),
      botao('arte_editar', 'Editar respostas'),
      botao('arte_correcao', 'Pedir correção')
    ));
  }
  rows.push(new ActionRowBuilder().addComponents(
    botao('arte_pausar', 'Pausar por agora'),
    botao('arte_cancelar', 'Cancelar e apagar rascunho', ButtonStyle.Danger)
  ));
  return { content: linhas.join('\n'), embeds: [], components: rows.slice(0, 5) };
}


async function fotoBufferDe(interaction, r) {
  try {
    let url = null;
    if (r.fotoEscolha === 'foto') url = r.fotoUrl;
    else if (r.fotoEscolha === 'avatar') url = interaction.user.displayAvatarURL({ extension: 'png', size: 256 });
    if (!url) return null;
    const resp = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!resp.ok) return null;
    const tamanho = Number(resp.headers?.get?.('content-length') || 0);
    if (tamanho > 5 * 1024 * 1024) return null;
    const buf = Buffer.from(await comTimeout(resp.arrayBuffer(), 5000, 'Baixar foto da arte'));
    return buf.length > 5 * 1024 * 1024 ? null : buf;
  } catch (_) { return null; }
}

async function payloadGaleria(interaction, rascunho, perfil, linhasBase) {
  const r = rascunho.respostas || {};
  const atual = catalogo.artePorId(vendo.get(interaction.user.id)) || catalogo.ARTES[0];
  const cat = catalogo.CATEGORIAS.find((c) => c.id === atual.categoria);
  const lista = catalogo.artesDaCategoria(atual.categoria);
  const pos = lista.findIndex((a) => a.id === atual.id) + 1;
  const linhas = [...linhasBase,
    `🖼️ **Galeria de artes** — 32 artes, escolha livre de qualquer membro, sem escada de nível.`,
    `${cat.emoji} **${cat.nome}** · arte ${pos} de ${lista.length} da categoria: **${atual.nome}**`,
    'A prévia já vem montada com seus dados e sua foto. Navegue e toque em **Escolher essa**.'
  ];
  const select = new StringSelectMenuBuilder()
    .setCustomId('arte_galeria_categoria')
    .setPlaceholder('Trocar de categoria')
    .addOptions(catalogo.CATEGORIAS.map((c) => new StringSelectMenuOptionBuilder()
      .setLabel(`${c.emoji} ${c.nome}`).setValue(c.id).setDefault(c.id === atual.categoria)));
  const rows = [
    new ActionRowBuilder().addComponents(select),
    new ActionRowBuilder().addComponents(
      botao('arte_galeria_anterior', '◀ Anterior'),
      botao('arte_galeria_escolher', '✅ Escolher essa', ButtonStyle.Success),
      botao('arte_galeria_proxima', 'Próxima ▶')
    ),
    new ActionRowBuilder().addComponents(
      botao('arte_foto_ajustar', 'Ajustar foto'),
      botao('arte_pausar', 'Pausar por agora'),
      botao('arte_cancelar', 'Cancelar e apagar rascunho', ButtonStyle.Danger)
    )
  ];
  let files = [];
  try {
    const img = await comTimeout(render.montarArte({
      arteId: atual.id, perfil: perfil || {}, respostas: r,
      fotoBuffer: await fotoBufferDe(interaction, r)
    }), T_RENDER, 'Prévia da arte');
    files = [new AttachmentBuilder(img, { name: 'previa-arte.jpg' })];
  } catch (_) { /* prévia textual segue */ }
  return { content: linhas.join('\n'), embeds: [], components: rows, files };
}

async function payloadAjusteFoto(interaction, rascunho) {
  const perfil = await perfilComTimeout(interaction);
  const r = rascunho.respostas || {};
  const ajuste = render.normalizarAjuste(r.fotoAjuste);
  const linhas = [
    '🖼️ **Ajustar enquadramento da foto** — só você vê.',
    `Zoom ${ajuste.zoom.toFixed(2)}x · posição ${ajuste.x}, ${ajuste.y}. Cada toque regenera a prévia.`,
    'No Discord não dá para arrastar com o dedo; os botões movem e dão zoom no quadrado até ficar do seu jeito.'
  ];
  const rows = [
    new ActionRowBuilder().addComponents(
      botao('arte_ajuste_zoom_mais', '🔍 Zoom +'), botao('arte_ajuste_zoom_menos', 'Zoom −'),
      botao('arte_ajuste_cima', '⬆'), botao('arte_ajuste_baixo', '⬇')
    ),
    new ActionRowBuilder().addComponents(
      botao('arte_ajuste_esquerda', '⬅'), botao('arte_ajuste_direita', '➡'),
      botao('arte_ajuste_centro', 'Centralizar'), botao('arte_ajuste_pronto', '✅ Pronto', ButtonStyle.Success)
    )
  ];
  let files = [];
  try {
    const img = await comTimeout(render.montarArte({
      arteId: r.arteEscolhida || vendo.get(interaction.user.id) || 'arte-01',
      perfil: perfil || {}, respostas: r, fotoBuffer: await fotoBufferDe(interaction, r)
    }), T_RENDER, 'Prévia da arte');
    files = [new AttachmentBuilder(img, { name: 'ajuste-foto.jpg' })];
  } catch (_) {}
  return { content: linhas.join('\n'), embeds: [], components: rows, files };
}

async function mostrar(interaction, rascunho) {
  const payload = await payloadArte(interaction, rascunho);
  // Limites do Discord validados antes de enviar: payload inválido vira
  // "interação falhou" sem explicação para o membro.
  if (payload.content && payload.content.length > 1900) payload.content = payload.content.slice(0, 1900);
  if (payload.components) payload.components = payload.components.slice(0, 5);
  if (payload.files) payload.files = payload.files.filter((f) => !f.attachment?.length || f.attachment.length < 4 * 1024 * 1024);
  return comTimeout(responderEfemero(interaction, payload), T_RESPOSTA, 'Responder tela da arte');
}

async function onAbrirArte(interaction) {
  await deferArte(interaction);
  try {
    return await comTimeout((async () => {
      const r = await obterOuCriar(interaction.guildId, interaction.user.id);
      return mostrar(interaction, r);
    })(), T_ABRIR, 'Abrir arte');
  } catch (err) {
    return telaErroArte(interaction, err);
  }
}

async function comRascunho(interaction, fn) {
  await deferArte(interaction);
  try {
    const r = await obterOuCriar(interaction.guildId, interaction.user.id);
    await comTimeout(fn(r), T_BANCO, 'Aplicar resposta da arte');
    await salvarComTimeout(r);
    return await mostrar(interaction, r);
  } catch (err) {
    return telaErroArte(interaction, err);
  }
}

function modalMusica() {
  const campo = (id, label, obrigatorio = true) => new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId(id).setLabel(label)
      .setStyle(TextInputStyle.Short).setRequired(obrigatorio).setMaxLength(120)
  );
  return new ModalBuilder()
    .setCustomId('arte_modal_musica')
    .setTitle('Música da sua arte')
    .addComponents(
      campo('musica_nome', 'Nome da música'),
      campo('musica_artista', 'Artista'),
      campo('musica_trecho', 'Trecho (opcional)', false),
      campo('alt_nome', 'Segunda opção: nome (opcional)', false),
      campo('alt_artista', 'Segunda opção: artista (opcional)', false)
    );
}

function register(registry) {
  registry.button('hub_btn_arte', onAbrirArte);
  registry.button('arte_retomar', (i) => comRascunho(i, (r) => svc.retomar(r)));
  registry.button('arte_pausar', (i) => comRascunho(i, (r) => svc.pausar(r)));
  registry.button('arte_cancelar', async (i) => {
    await deferArte(i);
    await comTimeout(ArteMembro.deleteMany({ guildId: i.guildId, userId: i.user.id }), T_BANCO, 'Apagar rascunho da arte').catch((e) => telaErroArte(i, e));
    return comTimeout(responderEfemero(i, { content: '🗑️ Rascunho apagado. Se mudar de ideia, é só começar de novo pelo hub — sem cobrança.', embeds: [], components: [] }), T_RESPOSTA, 'Responder tela da arte').catch(() => null);
  });
  registry.button('arte_idade_sim', (i) => comRascunho(i, async (r) => {
    const perfil = await perfilComTimeout(i);
    svc.aplicarResposta(r, { exibirIdade: true, idadeNaArte: idadeDoPerfil(perfil) || null });
  }));
  registry.button('arte_idade_nao', (i) => comRascunho(i, (r) => svc.aplicarResposta(r, { exibirIdade: false, idadeNaArte: null })));
  registry.button('arte_foto_foto', (i) => comRascunho(i, (r) => svc.aplicarResposta(r, { fotoEscolha: 'foto', fotoConsentimentoEm: new Date() })));
  registry.button('arte_foto_avatar', (i) => comRascunho(i, (r) => svc.aplicarResposta(r, { fotoEscolha: 'avatar', fotoConsentimentoEm: null })));
  registry.button('arte_foto_sem', (i) => comRascunho(i, (r) => svc.aplicarResposta(r, { fotoEscolha: 'sem-foto', fotoConsentimentoEm: null })));
  registry.button('arte_foto_enviar', async (i) => {
    await deferArte(i);
    const r = await obterOuCriar(i.guildId, i.user.id);
    svc.aplicarResposta(r, { fotoEscolha: 'foto', fotoConsentimentoEm: new Date(), fotoAguardandoAte: new Date(Date.now() + 30 * 60 * 1000) });
    await salvarComTimeout(r);
    const dm = await comTimeout(i.user.send('🎨 Manda aqui sua foto para a arte de membro (vale por 30 minutos). Ela só entra na arte com seu consentimento, revogável quando quiser — depois você ajusta o enquadramento com prévia.'), T_RESPOSTA, 'DM da foto da arte').catch(() => null);
    return comTimeout(responderEfemero(i, { content: dm ? '📩 Te chamei no privado: manda a foto por lá e volta aqui.' : 'Não consegui te chamar no privado — libera DM de membros do servidor e toca de novo.', embeds: [], components: [] }), T_RESPOSTA, 'Responder tela da arte').catch(() => null);
  });
  registry.button('arte_foto_ajustar', async (i) => {
    await deferArte(i);
    const r = await obterOuCriar(i.guildId, i.user.id);
    return comTimeout(responderEfemero(i, await payloadAjusteFoto(i, r)), T_RESPOSTA, 'Responder tela da arte');
  });
  for (const [id, delta] of [['arte_ajuste_zoom_mais', { zoom: 0.25 }], ['arte_ajuste_zoom_menos', { zoom: -0.25 }],
    ['arte_ajuste_cima', { y: -0.2 }], ['arte_ajuste_baixo', { y: 0.2 }],
    ['arte_ajuste_esquerda', { x: -0.2 }], ['arte_ajuste_direita', { x: 0.2 }]]) {
    registry.button(id, async (i) => {
      await deferArte(i);
      const r = await obterOuCriar(i.guildId, i.user.id);
      const atual = render.normalizarAjuste(r.respostas?.fotoAjuste);
      const novo = render.normalizarAjuste({
        zoom: atual.zoom + (delta.zoom || 0), x: atual.x + (delta.x || 0), y: atual.y + (delta.y || 0)
      });
      svc.aplicarResposta(r, { fotoAjuste: novo });
      await salvarComTimeout(r);
      return comTimeout(responderEfemero(i, await payloadAjusteFoto(i, r)), T_RESPOSTA, 'Responder tela da arte');
    });
  }
  registry.button('arte_ajuste_centro', async (i) => {
    await deferArte(i);
    const r = await obterOuCriar(i.guildId, i.user.id);
    svc.aplicarResposta(r, { fotoAjuste: { zoom: 1, x: 0, y: 0 } });
    await salvarComTimeout(r);
    return comTimeout(responderEfemero(i, await payloadAjusteFoto(i, r)), T_RESPOSTA, 'Responder tela da arte');
  });
  registry.button('arte_ajuste_pronto', (i) => comRascunho(i, () => {}));
  registry.button('arte_galeria_anterior', async (i) => {
    await deferArte(i);
    const atual = catalogo.artePorId(vendo.get(i.user.id)) || catalogo.ARTES[0];
    vendo.set(i.user.id, catalogo.vizinha(atual.id, -1).id);
    const r = await obterOuCriar(i.guildId, i.user.id);
    return mostrar(i, r);
  });
  registry.button('arte_galeria_proxima', async (i) => {
    await deferArte(i);
    const atual = catalogo.artePorId(vendo.get(i.user.id)) || catalogo.ARTES[0];
    vendo.set(i.user.id, catalogo.vizinha(atual.id, 1).id);
    const r = await obterOuCriar(i.guildId, i.user.id);
    return mostrar(i, r);
  });
  registry.button('arte_galeria_escolher', (i) => comRascunho(i, (r) => {
    const atual = catalogo.artePorId(vendo.get(i.user.id)) || catalogo.ARTES[0];
    svc.aplicarResposta(r, { arteEscolhida: atual.id });
  }));
  if (registry.select) registry.select('arte_galeria_categoria', async (i) => {
    await deferArte(i);
    const lista = catalogo.artesDaCategoria(i.values[0]);
    if (lista.length) vendo.set(i.user.id, lista[0].id);
    const r = await obterOuCriar(i.guildId, i.user.id);
    return mostrar(i, r);
  });
  registry.button('arte_musica_abrir', (i) => i.showModal(modalMusica()));
  registry.button('arte_musica_sem', (i) => comRascunho(i, (r) => svc.aplicarResposta(r, { semMusica: true })));
  registry.button('arte_editar', (i) => comRascunho(i, (r) => {
    // Reabre as perguntas sem perder o rascunho: volta ao primeiro passo
    // mantendo respostas; editar qualquer uma invalida a aprovação.
    if (r.estado === 'aprovada-na-fila' || r.estado === 'precisa-correcao') {
      r.estado = 'aguardando-dados';
      // Campo direto: reatribuir respostas espalhado perde fotoAjuste
      // no Mongoose e quebra o save (bug 25/12/2026 18h58).
      if (!r.respostas) r.respostas = {};
      r.respostas.exibirIdade = null;
    }
  }));
  registry.button('arte_correcao', (i) => comRascunho(i, (r) => svc.pedirCorrecao(r, 'correção pedida pelo membro')));
  registry.button('arte_aprovar', (i) => comRascunho(i, async (r) => {
    const perfil = await perfilComTimeout(i);
    svc.aprovarPrevia(r, perfil);
  }));
  registry.modal('arte_modal_musica', (i) => comRascunho(i, (r) => {
    const get = (id) => i.fields.getTextInputValue(id)?.trim() || null;
    svc.aplicarResposta(r, {
      semMusica: false,
      musica: { nome: get('musica_nome'), artista: get('musica_artista'), trecho: get('musica_trecho') },
      musicaAlternativa: { nome: get('alt_nome'), artista: get('alt_artista'), trecho: null }
    });
  }));
}

// Monitor de lembretes: no máximo dois, depois stand-by silencioso.
// DM gentil com botão de retomada; falha de DM não repete em loop.
async function verificarLembretesArte(client, modelo = ArteMembro, agora = new Date()) {
  const pendentes = await modelo.find({ estado: /^aguardando/ }).limit(100);
  let enviados = 0;
  for (const r of pendentes) {
    if (!svc.lembreteDevido(r, agora)) continue;
    const user = await client.users.fetch(r.userId).catch(() => null);
    if (!user) continue;
    const ok = await comTimeout(user.send({
      content: '🎨 Oi! Sua arte de membro da Ômega está em stand-by, salva do ponto onde você parou. Sem pressa e sem cobrança — seu nível e benefícios valem com ou sem arte. Quando quiser, toca em **Continuar minha arte** no hub do Ômot.',
      components: [new ActionRowBuilder().addComponents(botao('hub_btn_arte', 'Continuar minha arte', ButtonStyle.Primary))]
    }), T_RESPOSTA, 'DM de lembrete da arte').then(() => true).catch(() => false);
    if (ok) {
      r.lembretes = { enviados: (r.lembretes?.enviados || 0) + 1, ultimoEm: agora };
      await salvarComTimeout(r).catch(() => {});
      enviados += 1;
    }
  }
  return enviados;
}

function agendarLembretesArte(client) {
  const rodar = () => verificarLembretesArte(client).catch((err) => {
    console.error('Erro no monitor de lembretes da arte:', err?.message);
  });
  const timer = setInterval(rodar, 60 * 60 * 1000);
  if (timer.unref) timer.unref();
  return timer;
}

// Foto enviada no privado dentro da janela de 30 min entra no rascunho.
async function aoMensagemArte(message) {
  if (message.author.bot || message.guild) return false;
  const anexo = message.attachments?.find((a) => (a.contentType || '').startsWith('image/'));
  if (!anexo) return false;
  const r = await comTimeout(ArteMembro.findOne({ userId: message.author.id }), T_BANCO, 'Banco da arte').catch(() => null);
  if (!r || !r.respostas?.fotoAguardandoAte || new Date(r.respostas.fotoAguardandoAte) < new Date()) return false;
  svc.aplicarResposta(r, { fotoUrl: anexo.url, fotoAguardandoAte: null });
  await salvarComTimeout(r).catch(() => {});
  await comTimeout(message.reply('✅ Foto recebida! Volta no hub do Ômot, em **Continuar minha arte**, para ajustar o enquadramento e escolher sua arte.'), T_RESPOSTA, 'Responder foto da arte').catch(() => {});
  return true;
}

module.exports = { register, onAbrirArte, _definirTimeoutsParaTeste, payloadArte, payloadGaleria, payloadAjusteFoto, aoMensagemArte, verificarLembretesArte, agendarLembretesArte };
