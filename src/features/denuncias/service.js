// Núcleo de denúncias/limitação (desenho V1 aprovado por Alex em
// 20/12/2026). Regras que este arquivo garante:
//
// - Denunciante só como HMAC com segredo de ambiente
//   (DENUNCIA_SEGREDO_HASH). Sem segredo, denúncia DESLIGADA com
//   mensagem honesta — nunca guardar ID puro como "solução".
// - 1 denúncia ativa por par; texto idêntico sobre o mesmo alvo é
//   bloqueado (não conta como pessoa diferente).
// - Contagem por pessoas diferentes em janela móvel de 90 dias;
//   limiares grave 4 / média 6 / leve 8 são critério de virar caso,
//   decisão sempre humana da direção.
// - Limitação: leve 7 / média 14 / grave 30 dias, reincidência em
//   180 dias dobra. Volta = prazo cumprido + ação restaurativa
//   registrada + desbloqueio registrado pela direção.
//
// Nada aqui loga identidade de denunciante nem texto de denúncia.
const crypto = require('crypto');
const Denuncia = require('../../db/models/denuncia');
const LimitacaoParticipacao = require('../../db/models/limitacaoParticipacao');
const { pessoaDoDiscord } = require('../identidade/service');
const {
  categoriaPorId, LIMIARES, PRAZOS_DIAS, JANELA_DIAS, REINCIDENCIA_DIAS
} = require('./categorias');

const DIA_MS = 24 * 60 * 60 * 1000;
const SEGREDO_MIN = 16;

function segredoDenuncia(env = process.env) {
  const segredo = String(env.DENUNCIA_SEGREDO_HASH || '').trim();
  return segredo.length >= SEGREDO_MIN ? segredo : null;
}

function denunciaAtiva(env = process.env) {
  return Boolean(segredoDenuncia(env));
}

// Identidade de quem denuncia entra só aqui e sai só como hash.
// `origem` é o ponto de extensão do pareamento WhatsApp: o código de
// pareamento vira a identidade de entrada e passa pelo mesmo HMAC.
function hashDenunciante({ guildId, identidade, origem = 'discord' }, segredo) {
  if (!segredo || !identidade) return null;
  return crypto.createHmac('sha256', segredo)
    .update(`denunciante:${origem}:${guildId}:${identidade}`)
    .digest('hex');
}

function normalizarTexto(texto) {
  return String(texto || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function hashTexto(texto, segredo) {
  if (!segredo) return null;
  return crypto.createHmac('sha256', segredo)
    .update(`texto:${normalizarTexto(texto)}`)
    .digest('hex');
}

function normalizarNick(nick) {
  return normalizarTexto(nick).replace(/ /g, '');
}

function chaveAlvo({ alvoUserId = null, alvoNick = '' } = {}) {
  if (alvoUserId) return `user:${alvoUserId}`;
  return `nick:${normalizarNick(alvoNick)}`;
}

// Texto exibido à direção: sem menções que pingam/identificam contas.
function anonimizarTexto(texto) {
  return String(texto || '')
    .replace(/<@[!&]?\d+>/g, '[menção]')
    .replace(/@everyone|@here/gi, '[menção]')
    .trim();
}

function prioridadeDenuncia({ categoria, riscoAgora }) {
  if (riscoAgora || categoria?.severidade === 'grave') return 'urgente';
  if (categoria?.revisaoRapida) return 'revisao-rapida';
  return 'fila';
}

async function registrarDenuncia({
  guildId, denuncianteId, origem = 'discord',
  alvoUserId = null, alvoNick, categoriaId, texto, riscoAgora = false,
  agora = new Date()
}, { modelo = Denuncia, segredo = segredoDenuncia() } = {}) {
  if (!segredo) {
    return {
      ok: false,
      codigo: 'DENUNCIA_DESLIGADA',
      mensagem: 'As denúncias ainda não foram ativadas pela direção. Se alguém está em risco agora, chama um admin no privado.'
    };
  }
  const categoria = categoriaPorId(categoriaId);
  if (!categoria) {
    return { ok: false, codigo: 'CATEGORIA_INVALIDA', mensagem: 'Escolhe uma categoria da lista para continuar.' };
  }
  const nick = String(alvoNick || '').trim().slice(0, 64);
  const relato = String(texto || '').trim().slice(0, 1000);
  if (!nick || relato.length < 10) {
    return {
      ok: false,
      codigo: 'FORMULARIO_INCOMPLETO',
      mensagem: 'Conta um pouco mais do que aconteceu (sem print) e confere o nick de quem você está denunciando.'
    };
  }
  if (alvoUserId && String(alvoUserId) === String(denuncianteId)) {
    return { ok: false, codigo: 'AUTO_DENUNCIA', mensagem: 'Esse nick é o seu. Confere quem você quer denunciar.' };
  }

  // Limiares contam pessoas diferentes, não contas: o hash nasce da
  // Pessoa Ômega quando há vínculo; sem vínculo, do ID de origem.
  const pessoaDenunciante = origem === 'discord'
    ? await pessoaDoDiscord({ guildId, discordId: denuncianteId }).catch(() => null)
    : null;
  const denuncianteHash = hashDenunciante({ guildId, identidade: pessoaDenunciante || denuncianteId, origem: pessoaDenunciante ? 'pessoa' : origem }, segredo);
  const alvoChave = chaveAlvo({ alvoUserId, alvoNick: nick });
  const textoHash = hashTexto(relato, segredo);
  const desde = new Date(agora.getTime() - JANELA_DIAS * DIA_MS);

  const doPar = await modelo.findOne({
    guildId, denuncianteHash, alvoChave, status: 'ativa', createdAt: { $gte: desde }
  }).lean();
  if (doPar) {
    return {
      ok: false,
      codigo: 'JA_DENUNCIOU',
      mensagem: 'Você já tem uma denúncia ativa sobre essa pessoa. Ela já está com a direção — não precisa repetir.'
    };
  }
  const identica = await modelo.findOne({
    guildId, alvoChave, textoHash, status: 'ativa', createdAt: { $gte: desde }
  }).lean();
  if (identica) {
    return {
      ok: false,
      codigo: 'TEXTO_IDENTICO',
      mensagem: 'Esse texto já foi enviado sobre essa pessoa. Conta com as suas palavras o que você viu.'
    };
  }

  try {
    const denuncia = await modelo.create({
      guildId,
      origem,
      denuncianteHash,
      alvoNick: nick,
      alvoUserId: alvoUserId || null,
      alvoChave,
      categoria: categoria.id,
      severidade: categoria.severidade,
      texto: relato,
      textoHash,
      riscoAgora: Boolean(riscoAgora),
      status: 'ativa'
    });
    return { ok: true, denuncia, categoria };
  } catch (err) {
    if (err?.code === 11000) {
      return {
        ok: false,
        codigo: 'JA_DENUNCIOU',
        mensagem: 'Você já tem uma denúncia ativa sobre essa pessoa. Ela já está com a direção — não precisa repetir.'
      };
    }
    throw err;
  }
}

// Contagem por pessoas diferentes (hashes distintos) na janela de
// 90 dias, por severidade e por categoria. Pura: recebe as denúncias.
function contagemDenuncias(denuncias, agora = new Date()) {
  const desde = agora.getTime() - JANELA_DIAS * DIA_MS;
  const porSeveridade = { leve: new Set(), media: new Set(), grave: new Set() };
  const porCategoria = new Map();
  let total = 0;
  for (const d of denuncias || []) {
    if (d.status && d.status !== 'ativa') continue;
    const em = new Date(d.createdAt || d.criadaEm || agora).getTime();
    if (em < desde) continue;
    total += 1;
    if (porSeveridade[d.severidade]) porSeveridade[d.severidade].add(d.denuncianteHash);
    if (!porCategoria.has(d.categoria)) porCategoria.set(d.categoria, new Set());
    porCategoria.get(d.categoria).add(d.denuncianteHash);
  }
  const severidades = {};
  for (const [severidade, hashes] of Object.entries(porSeveridade)) {
    severidades[severidade] = {
      pessoas: hashes.size,
      limiar: LIMIARES[severidade],
      fechouLimiar: hashes.size >= LIMIARES[severidade]
    };
  }
  const categorias = {};
  for (const [categoria, hashes] of porCategoria.entries()) {
    categorias[categoria] = hashes.size;
  }
  return { total, severidades, categorias };
}

async function denunciasDoAlvo({ guildId, alvoUserId = null, alvoNick = null }, { modelo = Denuncia } = {}) {
  const condicoes = [];
  if (alvoUserId) {
    condicoes.push({ alvoUserId: String(alvoUserId) });
    condicoes.push({ alvoChave: chaveAlvo({ alvoUserId }) });
  }
  if (alvoNick) condicoes.push({ alvoChave: chaveAlvo({ alvoNick }) });
  if (!condicoes.length) return [];
  const consulta = modelo.find({ guildId, status: 'ativa', $or: condicoes });
  const ordenada = typeof consulta.sort === 'function' ? consulta.sort({ createdAt: -1 }) : consulta;
  return typeof ordenada.lean === 'function' ? ordenada.lean() : ordenada;
}

function prazoLimitacaoDias(severidade, reincidencia = false) {
  const base = PRAZOS_DIAS[severidade] || PRAZOS_DIAS.media;
  return reincidencia ? base * 2 : base;
}

// Reincidência: limitação anterior encerrada (ou prazo vencido) dentro
// de 180 dias dobra o prazo da nova.
function ehReincidencia(limitacoesAnteriores, agora = new Date()) {
  const desde = agora.getTime() - REINCIDENCIA_DIAS * DIA_MS;
  return (limitacoesAnteriores || []).some((l) => {
    const referencia = new Date(l.desbloqueio?.em || l.fimEm || 0).getTime();
    return referencia >= desde && referencia <= agora.getTime();
  });
}

function podeDesbloquear(limitacao, agora = new Date()) {
  const faltam = [];
  if (!limitacao || limitacao.status !== 'ativa') faltam.push('sem limitação ativa');
  if (limitacao && new Date(limitacao.fimEm).getTime() > agora.getTime()) faltam.push('prazo ainda não cumprido');
  if (limitacao && !limitacao.restaurativa?.em) faltam.push('ação restaurativa não registrada');
  return { ok: faltam.length === 0, faltam };
}

// Limitação ativa bloqueia inscrição em campeonato oficial até o
// desbloqueio registrado (prazo + restaurativa), como no lançamento.
// Sem banco conectado (testes), não inventa bloqueio: a inscrição já
// depende do banco para existir.
async function limitacaoAtivaDe(guildId, userId, { modelo = LimitacaoParticipacao } = {}) {
  if (!guildId || !userId) return null;
  if (modelo?.db && modelo.db.readyState !== 1) return null;
  const consulta = modelo.findOne({ guildId, userId: String(userId), status: 'ativa' });
  return typeof consulta?.lean === 'function' ? consulta.lean() : consulta;
}

function formatarDataBR(data) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric'
  }).format(new Date(data));
}

module.exports = {
  DIA_MS,
  segredoDenuncia,
  denunciaAtiva,
  hashDenunciante,
  hashTexto,
  normalizarTexto,
  normalizarNick,
  chaveAlvo,
  anonimizarTexto,
  prioridadeDenuncia,
  registrarDenuncia,
  contagemDenuncias,
  denunciasDoAlvo,
  prazoLimitacaoDias,
  ehReincidencia,
  podeDesbloquear,
  limitacaoAtivaDe,
  formatarDataBR
};
