// Motor do Álbum de Conquistas (fase 1 — fundação).
//
// avaliarConquistas(guildId, userId, evento) é o ponto único: cada evento
// existente no bot (ficha salva, chamada LFG, call temporária, abertura do
// álbum) chama aqui e só as conquistas daquela fonte são reavaliadas.
// A decisão é pura (conquistasDoEvento) para testar sem Mongo; a gravação
// é best-effort e nunca derruba a ação principal.
//
// Fora da fase 1, de propósito: gatilhos esportivos de campeonato oficial
// (fase 2) e fila de evidência de criador/comunidade (fase 3). As
// conquistas dessas fontes existem no catálogo e acendem por concessão
// manual da staff até a fase delas chegar.

const { CONQUISTAS, conquistaPorId, conquistaPorNumero, conquistasDaCategoria } = require('./catalogo');

const CAMPOS_FICHA_COMPLETA = [
  'nomeComum', 'dataNascimento', 'estado', 'pais', 'bio', 'claAtual',
  'nick_principal', 'modoFavorito', 'controleTipo', 'input',
  'rankX1', 'rankX2', 'picoRank'
];

function fichaCompleta(perfil) {
  if (!perfil) return false;
  return CAMPOS_FICHA_COMPLETA.every((campo) => {
    const valor = perfil[campo];
    return valor !== null && valor !== undefined && String(valor).trim() !== '';
  });
}

function anosCompletos(desde, agora = new Date()) {
  const inicio = desde ? new Date(desde) : null;
  if (!inicio || Number.isNaN(inicio.getTime())) return 0;
  let anos = agora.getUTCFullYear() - inicio.getUTCFullYear();
  const aniversario = new Date(inicio);
  aniversario.setUTCFullYear(inicio.getUTCFullYear() + anos);
  if (aniversario > agora) anos -= 1;
  return Math.max(0, anos);
}

function mesesCompletos(desde, agora = new Date()) {
  const inicio = desde ? new Date(desde) : null;
  if (!inicio || Number.isNaN(inicio.getTime())) return 0;
  let meses = (agora.getUTCFullYear() - inicio.getUTCFullYear()) * 12
    + (agora.getUTCMonth() - inicio.getUTCMonth());
  if (agora.getUTCDate() < inicio.getUTCDate()) meses -= 1;
  return Math.max(0, meses);
}

// Degraus de uma escada que o valor já alcançou (números do catálogo).
function degrausAtingidos(numeros, valor) {
  return numeros
    .map((n) => conquistaPorNumero(n))
    .filter((c) => c && c.limiar !== null && valor >= c.limiar)
    .map((c) => c.id);
}

const ESCADA_TITULOS = [1, 2, 3, 4, 5];
const ESCADA_EDICOES = [8, 9, 10, 11, 12];

// Títulos oficiais do histórico já registrado: títulos detalhados ÔMEGA
// de 1º lugar, sem ficar abaixo do contador legado `titulos`.
function titulosOficiaisDoPerfil(perfil) {
  const detalhados = Array.isArray(perfil?.titulosDetalhados) ? perfil.titulosDetalhados : [];
  const doHistorico = detalhados.filter((t) => t.tipo === 'omega' && Number(t.colocacao) === 1).length;
  return Math.max(doHistorico, Number(perfil?.titulos || 0));
}

// Decisão pura: evento -> [{ conquistaId, quantidade, origem }]
// quantidade é quanto somar no contador (repetível) ou 1 (única).
function conquistasDoEvento(evento = {}) {
  const agora = evento.agora ? new Date(evento.agora) : new Date();
  const saida = [];
  const acender = (numero, quantidade = 1) => {
    const c = conquistaPorNumero(numero);
    if (c) saida.push({ conquistaId: c.id, quantidade, origem: evento.tipo || 'automatico' });
  };
  const acenderIds = (ids) => ids.forEach((id) => saida.push({ conquistaId: id, quantidade: 1, origem: evento.tipo || 'automatico' }));

  switch (evento.tipo) {
    case 'ficha_salva':
    case 'perfil': {
      const perfil = evento.perfil || {};
      if (fichaCompleta(perfil)) acender(186); // Ficha Completa
      acenderIds(degrausAtingidos(ESCADA_TITULOS, titulosOficiaisDoPerfil(perfil)));
      acenderIds(degrausAtingidos(ESCADA_EDICOES, Number(perfil.edicoes || 0)));
      const entrada = perfil.dataEntradaOmega || evento.entrouEm || null;
      const anos = anosCompletos(entrada, agora);
      if (anos >= 1) acender(14); // 1 Ano de ÔMEGA
      if (anos >= 2) { acender(15); acender(185); } // 2 Anos + Lenda Viva
      break;
    }
    case 'booster': {
      if (evento.premiumSince) {
        acender(179); // Nitro Booster
        if (mesesCompletos(evento.premiumSince, agora) >= 6) acender(180); // Booster por 6 Meses
      }
      break;
    }
    case 'lfg_chamada':
      if (Number(evento.total || 0) >= 10) acender(168); // Criou 10 Chamadas de LFG
      break;
    case 'lfg_atendido': {
      const total = Number(evento.total || 0);
      if (total >= 1) acender(169);
      if (total >= 10) acender(170);
      break;
    }
    case 'call_criada':
      if (Number(evento.total || 0) >= 10) acender(167); // Criou 10 Calls Temporárias
      break;
    default:
      break;
  }
  return saida;
}

// Meta-conquistas do próprio álbum, reavaliadas depois de qualquer
// acendimento: 25/50/100 acesas e categoria completa. Pura: recebe o
// conjunto de ids acesos (já incluindo os novos).
function metaConquistas(idsAcesos) {
  const acesos = new Set(idsAcesos);
  const saida = [];
  const total = [...acesos].filter((id) => conquistaPorId(id)).length;
  for (const numero of [189, 190, 191]) {
    const c = conquistaPorNumero(numero);
    if (c && total >= c.limiar && !acesos.has(c.id)) {
      saida.push({ conquistaId: c.id, quantidade: 1, origem: 'mural' });
    }
  }
  const completa = conquistaPorNumero(192);
  if (completa && !acesos.has(completa.id)) {
    const algumaCompleta = [...new Set(CONQUISTAS.map((c) => c.categoriaNumero))]
      .some((cat) => conquistasDaCategoria(cat).every((c) => acesos.has(c.id)));
    if (algumaCompleta) saida.push({ conquistaId: completa.id, quantidade: 1, origem: 'mural' });
  }
  return saida;
}

function modelosPadrao() {
  return {
    ConquistaMembro: require('../../db/models/conquistaMembro'),
    ContadorMembro: require('../../db/models/contadorMembro')
  };
}

// Grava um acendimento: repetível soma, única fica em 1 (nunca rebaixa).
async function registrarConquista({ guildId, userId, conquistaId, quantidade = 1, origem = 'automatico', evidencia = null }, modelos = modelosPadrao()) {
  const def = conquistaPorId(conquistaId);
  if (!def || !guildId || !userId) return null;
  const agora = new Date();
  const filtro = { guildId, userId, conquistaId };
  const existente = await modelos.ConquistaMembro.findOne(filtro).lean();
  if (existente) {
    if (!def.repetivel) return existente;
    return modelos.ConquistaMembro.findOneAndUpdate(
      filtro,
      { $inc: { contador: Math.max(1, Number(quantidade) || 1) }, $set: { ultimaVezEm: agora, origem, ...(evidencia ? { evidencia } : {}) } },
      { new: true }
    );
  }
  try {
    return await modelos.ConquistaMembro.create({
      guildId, userId, conquistaId,
      contador: def.repetivel ? Math.max(1, Number(quantidade) || 1) : 1,
      primeiraVezEm: agora, ultimaVezEm: agora, origem, evidencia
    });
  } catch (error) {
    // Corrida com outro acendimento simultâneo: o índice único segurou;
    // devolve o que ficou gravado.
    if (error?.code === 11000) return modelos.ConquistaMembro.findOne(filtro).lean();
    throw error;
  }
}

async function listarConquistasDoMembro(guildId, userId, modelos = modelosPadrao()) {
  const docs = await modelos.ConquistaMembro.find({ guildId, userId }).lean();
  return new Map(docs.map((d) => [d.conquistaId, d]));
}

// Migração do campo legado `selos`: selo que casa com id ou nome do
// catálogo vira conquista acesa; depois o campo é esvaziado pelo chamador.
function selosParaConquistas(selos = []) {
  const porNome = new Map(CONQUISTAS.map((c) => [c.nome.toLowerCase(), c.id]));
  const ids = [];
  for (const selo of Array.isArray(selos) ? selos : []) {
    const texto = String(selo || '').trim();
    const id = conquistaPorId(texto)?.id || porNome.get(texto.toLowerCase());
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

// Ponto único chamado pelos eventos existentes. Best-effort: erro aqui
// nunca derruba ficha, LFG, call ou álbum.
async function avaliarConquistas(guildId, userId, evento, modelos = modelosPadrao()) {
  try {
    if (!guildId || !userId || !evento?.tipo) return [];
    const decisoes = conquistasDoEvento(evento);
    const acesas = [];
    for (const d of decisoes) {
      const doc = await registrarConquista({ guildId, userId, ...d }, modelos);
      if (doc) acesas.push(d.conquistaId);
    }
    if (acesas.length) {
      const atuais = await listarConquistasDoMembro(guildId, userId, modelos);
      for (const meta of metaConquistas([...atuais.keys()])) {
        const doc = await registrarConquista({ guildId, userId, ...meta }, modelos);
        if (doc) acesas.push(meta.conquistaId);
      }
    }
    return acesas;
  } catch (error) {
    console.error('[conquistas] falha ao avaliar:', error.message);
    return [];
  }
}

// Contador persistente + avaliação da conquista ligada a ele.
async function incrementarContador(guildId, userId, tipo, modelos = modelosPadrao()) {
  try {
    const doc = await modelos.ContadorMembro.findOneAndUpdate(
      { guildId, userId, tipo },
      { $inc: { total: 1 }, $set: { ultimoEm: new Date() }, $setOnInsert: { guildId, userId, tipo } },
      { upsert: true, new: true }
    );
    return Number(doc?.total || 0);
  } catch (error) {
    console.error('[conquistas] falha no contador:', error.message);
    return 0;
  }
}

async function ultimoContadorEm(guildId, userId, tipo, modelos = modelosPadrao()) {
  try {
    const doc = await modelos.ContadorMembro.findOne({ guildId, userId, tipo }).lean();
    return doc?.ultimoEm ? new Date(doc.ultimoEm) : null;
  } catch (_) {
    return null;
  }
}

module.exports = {
  CAMPOS_FICHA_COMPLETA,
  fichaCompleta,
  anosCompletos,
  mesesCompletos,
  titulosOficiaisDoPerfil,
  conquistasDoEvento,
  metaConquistas,
  registrarConquista,
  listarConquistasDoMembro,
  selosParaConquistas,
  avaliarConquistas,
  incrementarContador,
  ultimoContadorEm
};
