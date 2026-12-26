// Cargos de rank separados por eixo (decisão de Alex, 26/12/2026):
// cargos atuais de rank são o eixo x2; os mesmos ranks ganham cargos x1
// próprios (Bronze x1 ... Ômega Champion x1), criados pela frente Discord.
// Resolução: env nova CARGO_RANK_X1_<RANK>_ID / CARGO_RANK_X2_<RANK>_ID;
// x2 cai nas env atuais CARGO_<RANK>_ID e no nome puro ("Bronze");
// x1 sem env resolve pelo nome claro ("Bronze x1") quando o cargo existir.
// Sem cargo x1 resolvido: degrada honesto — nunca aplica cargo errado
// (o cargo puro/x2 nunca é usado como x1).
const RANKS = [
  { key: 'bronze', label: 'Bronze' },
  { key: 'prata', label: 'Prata' },
  { key: 'ouro', label: 'Ouro' },
  { key: 'platina', label: 'Platina' },
  { key: 'diamante', label: 'Diamante' },
  { key: 'champion', label: 'Champion' },
  { key: 'grand_champion', label: 'Grand Champion' },
  { key: 'omega_champion', label: 'Ômega Champion' }
];

function normalizar(nome) {
  return String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function rankPorChaveOuLabel(valor) {
  const alvo = normalizar(valor);
  return RANKS.find((r) => normalizar(r.key) === alvo || normalizar(r.label) === alvo) || null;
}

// Modo x1 (duelos/1v1) usa rank x1; todos os outros modos usam rank x2.
function eixoDoModo(modo) {
  const m = normalizar(modo);
  return (m === '1v1' || m === 'duelos' || m === 'x1' || m === '1') ? 'x1' : 'x2';
}

function eixoValido(eixo) { return eixo === 'x1' ? 'x1' : 'x2'; }

function idCargoRankEnv(rank, eixo, env = process.env) {
  const r = rankPorChaveOuLabel(rank);
  if (!r) return null;
  const chave = r.key.toUpperCase();
  const novo = String(env[`CARGO_RANK_${eixoValido(eixo).toUpperCase()}_${chave}_ID`] || '').trim();
  if (novo) return novo;
  if (eixoValido(eixo) === 'x2') {
    return String(env[`CARGO_${chave}_ID`] || '').trim() || null;
  }
  return null;
}

function nomesCargoRank(rank, eixo) {
  const r = rankPorChaveOuLabel(rank);
  if (!r) return [];
  const e = eixoValido(eixo);
  const nomes = [`${r.label} ${e}`, `${r.label} · ${e}`, `${e} ${r.label}`, `${r.label}-${e}`];
  if (e === 'x2') nomes.push(r.label); // cargos atuais, antes da renomeação p/ "Bronze x2"
  return nomes;
}

function valoresColecao(colecao) {
  if (!colecao) return [];
  if (typeof colecao.values === 'function') return Array.from(colecao.values());
  return Array.from(colecao);
}

// Resolve o cargo no servidor: env primeiro, depois nome claro do eixo.
function resolverCargoRank(guild, rank, eixo = 'x2', env = process.env) {
  const r = rankPorChaveOuLabel(rank);
  if (!guild || !r) return null;
  const roles = guild.roles?.cache;
  if (!roles) return null;
  const idEnv = idCargoRankEnv(r.key, eixo, env);
  if (idEnv && roles.get?.(idEnv)) return roles.get(idEnv);
  const valores = valoresColecao(roles);
  for (const alvo of nomesCargoRank(r.key, eixo).map(normalizar)) {
    const achado = valores.find((cargo) => normalizar(cargo?.name) === alvo);
    if (achado) return achado;
  }
  return null;
}

// Aplica um cargo do eixo, removendo só os outros ranks do MESMO eixo;
// o cargo do outro eixo fica intacto.
async function aplicarCargoRankEixo(guild, userId, rank, eixo = 'x2', env = process.env) {
  const e = eixoValido(eixo);
  const cargo = resolverCargoRank(guild, rank, e, env);
  if (!cargo) return { aplicado: false, eixo: e, motivo: 'cargo-nao-encontrado' };
  const membro = await guild.members.fetch(userId).catch(() => null);
  if (!membro?.roles) return { aplicado: false, eixo: e, motivo: 'membro-nao-encontrado' };
  const r = rankPorChaveOuLabel(rank);
  const outros = RANKS.filter((o) => o.key !== r.key)
    .map((o) => resolverCargoRank(guild, o.key, e, env)).filter(Boolean)
    .filter((o) => membro.roles.cache?.has?.(o.id));
  if (outros.length) await membro.roles.remove(outros.map((o) => o.id));
  await membro.roles.add(cargo.id);
  return { aplicado: true, eixo: e, cargoId: cargo.id, cargoNome: cargo.name || null };
}

module.exports = {
  RANKS, normalizar, rankPorChaveOuLabel, eixoDoModo, eixoValido,
  idCargoRankEnv, nomesCargoRank, resolverCargoRank, aplicarCargoRankEixo
};
