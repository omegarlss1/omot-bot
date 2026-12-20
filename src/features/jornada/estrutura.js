// Estrutura real do servidor para a Jornada de entrada.
//
// Prioridade: variáveis de ambiente (CANAL_CURIOSOS_ID etc.). Sem env, o
// próprio Ômot resolve pela API do Discord procurando os cargos/canal por
// nome exato na guild — assim a jornada liga na estrutura que já existe
// sem duplicar nada e sem depender de alguém colar IDs no Render.
// IDs de cargo/canal são identificadores do servidor, não segredos.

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
    canalCuriososId: process.env.CANAL_CURIOSOS_ID || null,
    cargoCuriosoId: process.env.CARGO_CURIOSO_ID || null,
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
  return valores.find((item) => normalizar(item?.name).split('-').includes(alvo)) || null;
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
  if (!guild) return { ...env, canalMinhaJornadaId: null, canalAjudaId: null, fonte: 'env' };

  const guardado = cache.get(guild.id);
  if (!forcar && guardado && Date.now() - guardado.em < TTL_MS) return guardado.cfg;

  await garantirCache(guild);
  const roles = guild.roles?.cache;
  const channels = guild.channels?.cache;
  const cfg = {
    canalCuriososId: env.canalCuriososId || acharPorNome(channels, 'curiosos', { contem: true })?.id || null,
    canalMinhaJornadaId: acharPorNome(channels, 'minha-jornada', { contem: true })?.id || null,
    canalAjudaId: acharPorNome(channels, 'ajuda', { contem: true })?.id || null,
    cargoCuriosoId: env.cargoCuriosoId || acharPorNome(roles, 'curioso')?.id || null,
    cargoAspiranteId: env.cargoAspiranteId || acharPorNome(roles, 'aspirante')?.id || null,
    cargoMembroId: env.cargoMembroId || acharPorNome(roles, 'membro')?.id || null,
    fonte: Object.values(env).some(Boolean) ? 'env+api' : 'api'
  };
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
  resolverEstruturaJornada,
  ultimaEstruturaResolvida,
  limparCacheEstrutura
};
