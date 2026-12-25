// Estrutura real do servidor para a Jornada de entrada.
//
// Prioridade: variáveis de ambiente (CANAL_CURIOSOS_ID etc.). Sem env, o
// próprio Ômot resolve pela API do Discord procurando os cargos/canal por
// nome exato na guild — assim a jornada liga na estrutura que já existe
// sem duplicar nada e sem depender de alguém colar IDs no Render.
// IDs de cargo/canal são identificadores do servidor, não segredos.
//
// Transição de nome (decisão de Alex, 20/12/2026): o cargo "Curioso"
// vira "Chegando" e o canal #curiosos vira #primeiros-passos. O
// resolvedor procura primeiro os nomes novos, aceita os antigos e,
// por último, os IDs já registrados — renomear no servidor, mantendo
// os IDs, não derruba a jornada em nenhum momento da transição.
const ID_CARGO_CHEGANDO_REGISTRADO = '1584330466209833081';
const ID_CARGO_ASPIRANTE_REGISTRADO = '1584330542856540160';
const ID_CARGO_MEMBRO_REGISTRADO = '1543641890686115923';
const ID_CANAL_PRIMEIROS_PASSOS_REGISTRADO = '1584332427315249192';

// Renomeação de 25/12/2026 (frente Discord, reaproveitando IDs):
// Chegando -> "Nível 2 · Chegando", Aspirante -> "Nível 7 · Aspirante",
// Membro -> "Nível 8 · Membro"; nascem Nível 1 · Visitante e Nível 9-20
// sem atribuição. Nomes aceitos por cargo, novo primeiro, antigo por
// último; busca é por nome normalizado EXATO, então "membro" nunca casa
// com "Nível 8 · Membro" nem com outro cargo, e os Nível 9-20 novos não
// são confundidos com nenhum dos três. ID registrado é o último fallback.
const NOMES_CARGO = {
  chegando: ['nivel-2-chegando', '2-chegando', 'chegando-nivel-2', 'chegando', 'curioso'],
  aspirante: ['nivel-7-aspirante', '7-aspirante', 'aspirante-nivel-7', 'aspirante'],
  membro: ['nivel-8-membro', '8-membro', 'membro-nivel-8', 'membro']
};

const TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // guildId -> { cfg, em }
let ultimaResolvida = null;

function normalizar(nome) {
  return String(nome || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function configEnv() {
  return {
    canalCuriososId: process.env.CANAL_PRIMEIROS_PASSOS_ID
      || process.env.CANAL_CURIOSOS_ID || null,
    cargoCuriosoId: process.env.CARGO_CHEGANDO_ID
      || process.env.CARGO_CURIOSO_ID || null,
    cargoAspiranteId: process.env.CARGO_ASPIRANTE_ID || null,
    cargoMembroId: process.env.CARGO_MEMBRO_ID || null
  };
}

function acharPorNome(colecao, alvo, { contem = false } = {}) {
  if (!colecao) return null;
  const valores = typeof colecao.values === 'function'
    ? Array.from(colecao.values())
    : Array.from(colecao);
  const exato = valores.find((item) => normalizar(item?.name) === alvo);
  if (exato || !contem) return exato || null;
  // Canal decorado: "💬・curiosos" normaliza para "curiosos"; se vier com
  // prefixo/sufixo, aceita o token exato dentro do nome.
  return valores.find((item) => {
    const nome = normalizar(item?.name);
    return nome.split('-').includes(alvo)
      || nome.startsWith(`${alvo}-`) || nome.endsWith(`-${alvo}`)
      || nome.includes(`-${alvo}-`);
  }) || null;
}

// Primeiro nome da lista que existir vence (nome novo tem prioridade
// sobre o antigo durante a transição).
function acharPorNomes(colecao, alvos, opcoes) {
  for (const alvo of alvos) {
    const achado = acharPorNome(colecao, alvo, opcoes);
    if (achado) return achado;
  }
  return null;
}

function acharPorIdRegistrado(colecao, id) {
  if (!colecao || !id) return null;
  const valores = typeof colecao.values === 'function'
    ? Array.from(colecao.values())
    : Array.from(colecao);
  return valores.find((item) => String(item?.id) === id) || null;
}

async function garantirCache(guild) {
  // Na subida os caches costumam vir populados pelo gateway; se estiverem
  // vazios, busca pela API. Best-effort: falha aqui não derruba a jornada.
  try {
    if (guild.roles?.cache?.size === 0 && guild.roles?.fetch) await guild.roles.fetch();
  } catch { /* segue com o que tiver */ }
  try {
    if (guild.channels?.cache?.size === 0 && guild.channels?.fetch) await guild.channels.fetch();
  } catch { /* segue com o que tiver */ }
}

async function resolverEstruturaJornada(guild, { forcar = false } = {}) {
  const env = configEnv();
  if (!guild) {
    return {
      ...env,
      canalPrimeirosPassosId: env.canalCuriososId,
      cargoChegandoId: env.cargoCuriosoId,
      canalMinhaJornadaId: null, canalAjudaId: null, fonte: 'env'
    };
  }

  const guardado = cache.get(guild.id);
  if (!forcar && guardado && Date.now() - guardado.em < TTL_MS) return guardado.cfg;

  await garantirCache(guild);
  const roles = guild.roles?.cache;
  const channels = guild.channels?.cache;
  const cfg = {
    canalCuriososId: env.canalCuriososId
      || acharPorNomes(channels, ['primeiros-passos', 'curiosos'], { contem: true })?.id
      || acharPorIdRegistrado(channels, ID_CANAL_PRIMEIROS_PASSOS_REGISTRADO)?.id
      || null,
    canalMinhaJornadaId: acharPorNome(channels, 'minha-jornada', { contem: true })?.id || null,
    canalAjudaId: acharPorNome(channels, 'ajuda', { contem: true })?.id || null,
    cargoCuriosoId: env.cargoCuriosoId
      || acharPorNomes(roles, NOMES_CARGO.chegando)?.id
      || acharPorIdRegistrado(roles, ID_CARGO_CHEGANDO_REGISTRADO)?.id
      || null,
    cargoAspiranteId: env.cargoAspiranteId
      || acharPorNomes(roles, NOMES_CARGO.aspirante)?.id
      || acharPorIdRegistrado(roles, ID_CARGO_ASPIRANTE_REGISTRADO)?.id
      || null,
    cargoMembroId: env.cargoMembroId
      || acharPorNomes(roles, NOMES_CARGO.membro)?.id
      || acharPorIdRegistrado(roles, ID_CARGO_MEMBRO_REGISTRADO)?.id
      || null,
    fonte: Object.values(env).some(Boolean) ? 'env+api' : 'api'
  };
  cfg.canalPrimeirosPassosId = cfg.canalCuriososId;
  cfg.cargoChegandoId = cfg.cargoCuriosoId;
  cache.set(guild.id, { cfg, em: Date.now() });
  ultimaResolvida = { guildId: guild.id, ...cfg, resolvidaEm: new Date().toISOString() };
  return cfg;
}

function ultimaEstruturaResolvida() {
  return ultimaResolvida;
}

function limparCacheEstrutura() {
  cache.clear();
  ultimaResolvida = null;
}

module.exports = {
  configEnv,
  normalizar,
  acharPorNome,
  acharPorNomes,
  resolverEstruturaJornada,
  ultimaEstruturaResolvida,
  limparCacheEstrutura
};
