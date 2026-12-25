// Telas da arte de membro em stand-by: tudo efêmero, só o dono vê.
// Retomada pelo hub ("Continuar minha arte") volta do ponto parado;
// cada resposta salva o rascunho na hora.
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle
} = require('discord.js');
const ArteMembro = require('../../db/models/arteMembro');
const PerfilMembro = require('../../db/models/perfilMembro');
const { responderEfemero } = require('../hub/efemero');
const { idadeDoPerfil } = require('../lgpd/service');
const svc = require('./service');

async function obterOuCriar(guildId, userId) {
  let r = await ArteMembro.findOne({ guildId, userId });
  if (!r) r = await ArteMembro.create({ guildId, userId, estado: 'aguardando-dados' });
  return r;
}

function botao(id, label, style = ButtonStyle.Secondary) {
  return new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
}

async function payloadArte(interaction, rascunho) {
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: interaction.user.id }).lean().catch(() => null);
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
    const aprovadas = await ArteMembro.find({ guildId: interaction.guildId, estado: 'aprovada-na-fila' })
      .sort({ 'fila.entrouEm': 1 }).lean().catch(() => []);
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
  } else if (passo === 'musica') {
    linhas.push('Qual música acompanha sua publicação no Instagram? Nome e artista — e já deixa uma segunda opção, caso a primeira não esteja disponível no app.');
    rows.push(new ActionRowBuilder().addComponents(
      botao('arte_musica_abrir', 'Informar música', ButtonStyle.Primary),
      botao('arte_musica_sem', 'Publicar sem música')
    ));
  } else {
    svc.gerarPrevia(rascunho, perfil);
    if (typeof rascunho.save === 'function') await rascunho.save().catch(() => {});
    linhas.push(`🖼️ **Prévia v${rascunho.previa.versao}** — confira antes de aprovar:`);
    linhas.push(`• Nick: **${perfil?.nick_principal || '(complete seu Perfil)'}**`);
    linhas.push(`• Local: ${[perfil?.estado, perfil?.pais].filter(Boolean).join(' • ') || '-'}`);
    linhas.push(`• Idade: ${r.exibirIdade && r.idadeNaArte ? `${r.idadeNaArte} anos` : 'não exibida'}`);
    linhas.push(`• Imagem: ${{ foto: 'sua foto consentida', avatar: 'avatar do Discord', 'sem-foto': 'sem foto, só nick' }[r.fotoEscolha] || '-'}`);
    linhas.push(`• Música: ${svc.musicaTexto(r) || 'sem música'}`);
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

async function mostrar(interaction, rascunho) {
  return responderEfemero(interaction, await payloadArte(interaction, rascunho));
}

async function onAbrirArte(interaction) {
  const r = await obterOuCriar(interaction.guildId, interaction.user.id);
  return mostrar(interaction, r);
}

async function comRascunho(interaction, fn) {
  const r = await obterOuCriar(interaction.guildId, interaction.user.id);
  await fn(r);
  if (typeof r.save === 'function') await r.save();
  return mostrar(interaction, r);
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
    await ArteMembro.deleteMany({ guildId: i.guildId, userId: i.user.id });
    return responderEfemero(i, { content: '🗑️ Rascunho apagado. Se mudar de ideia, é só começar de novo pelo hub — sem cobrança.', embeds: [], components: [] });
  });
  registry.button('arte_idade_sim', (i) => comRascunho(i, async (r) => {
    const perfil = await PerfilMembro.findOne({ guildId: i.guildId, userId: i.user.id }).lean().catch(() => null);
    svc.aplicarResposta(r, { exibirIdade: true, idadeNaArte: idadeDoPerfil(perfil) || null });
  }));
  registry.button('arte_idade_nao', (i) => comRascunho(i, (r) => svc.aplicarResposta(r, { exibirIdade: false, idadeNaArte: null })));
  registry.button('arte_foto_foto', (i) => comRascunho(i, (r) => svc.aplicarResposta(r, { fotoEscolha: 'foto', fotoConsentimentoEm: new Date() })));
  registry.button('arte_foto_avatar', (i) => comRascunho(i, (r) => svc.aplicarResposta(r, { fotoEscolha: 'avatar', fotoConsentimentoEm: null })));
  registry.button('arte_foto_sem', (i) => comRascunho(i, (r) => svc.aplicarResposta(r, { fotoEscolha: 'sem-foto', fotoConsentimentoEm: null })));
  registry.button('arte_musica_abrir', (i) => i.showModal(modalMusica()));
  registry.button('arte_musica_sem', (i) => comRascunho(i, (r) => svc.aplicarResposta(r, { semMusica: true })));
  registry.button('arte_editar', (i) => comRascunho(i, (r) => {
    // Reabre as perguntas sem perder o rascunho: volta ao primeiro passo
    // mantendo respostas; editar qualquer uma invalida a aprovação.
    if (r.estado === 'aprovada-na-fila' || r.estado === 'precisa-correcao') {
      r.estado = 'aguardando-dados';
      r.respostas = { ...(r.respostas || {}), exibirIdade: null };
    }
  }));
  registry.button('arte_correcao', (i) => comRascunho(i, (r) => svc.pedirCorrecao(r, 'correção pedida pelo membro')));
  registry.button('arte_aprovar', (i) => comRascunho(i, async (r) => {
    const perfil = await PerfilMembro.findOne({ guildId: i.guildId, userId: i.user.id }).lean().catch(() => null);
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
    const ok = await user.send({
      content: '🎨 Oi! Sua arte de membro da Ômega está em stand-by, salva do ponto onde você parou. Sem pressa e sem cobrança — seu nível e benefícios valem com ou sem arte. Quando quiser, toca em **Continuar minha arte** no hub do Ômot.',
      components: [new ActionRowBuilder().addComponents(botao('hub_btn_arte', 'Continuar minha arte', ButtonStyle.Primary))]
    }).then(() => true).catch(() => false);
    if (ok) {
      r.lembretes = { enviados: (r.lembretes?.enviados || 0) + 1, ultimoEm: agora };
      await r.save().catch(() => {});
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

module.exports = { register, onAbrirArte, payloadArte, verificarLembretesArte, agendarLembretesArte };
