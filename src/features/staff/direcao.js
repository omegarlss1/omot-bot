// Quem é staff da conferência de perfil no Ômot (decisões de Alex,
// 26/12/2026): a conferência de prints/perfil é para ADMs, não só
// Direção — "Nível 18 · ADM", "Nível 19 · ADM" e "Nível 20 · Direção"
// conferem como staff sem precisar de Administrator na conta.
// Resolução: ID por env ou nome exato normalizado do cargo.
// Administrator continua aceito onde já era.
const { PermissionFlagsBits } = require('discord.js');
const { normalizar } = require('../jornada/estrutura');

const NOME_CARGO_DIRECAO = 'nivel-20-direcao';
const NOMES_CARGOS_ADM = ['nivel-18-adm', 'nivel-19-adm'];

// Cargos de staff da conferência, com as envs de ID de cada um.
const CARGOS_STAFF_CONFERENCIA = [
  { nome: 'nivel-18-adm', envs: ['CARGO_ADM_18_ID', 'CARGO_NIVEL_18_ID'] },
  { nome: 'nivel-19-adm', envs: ['CARGO_ADM_19_ID', 'CARGO_NIVEL_19_ID'] },
  { nome: NOME_CARGO_DIRECAO, envs: ['CARGO_DIRECAO_ID', 'CARGO_NIVEL_20_ID'] }
];

function cargosDoMembro(member) {
  const cache = member?.roles?.cache;
  if (!cache) return [];
  if (typeof cache.values === 'function') return Array.from(cache.values());
  if (Array.isArray(cache)) return cache;
  return [];
}

function temCargo(member, { nome, envs }, env) {
  const idsEnv = envs
    .map((chave) => String(env[chave] || '').trim())
    .filter(Boolean);
  return cargosDoMembro(member).some((cargo) => {
    if (idsEnv.includes(String(cargo?.id))) return true;
    return normalizar(cargo?.name) === nome;
  });
}

function ehDirecao(member, env = process.env) {
  if (!member) return false;
  return temCargo(member, CARGOS_STAFF_CONFERENCIA[2], env);
}

function ehAdm(member, env = process.env) {
  if (!member) return false;
  return CARGOS_STAFF_CONFERENCIA.slice(0, 2)
    .some((cargoStaff) => temCargo(member, cargoStaff, env));
}

function ehAdministrador(member) {
  return Boolean(member?.permissions?.has?.(PermissionFlagsBits.Administrator)
    || member?.permissions?.has?.('Administrator'));
}

// Staff da conferência de perfil: Administrator (como antes), ADM
// 18/19 ou Direção 20 — sem exigir Administrator da conta.
function ehStaffConferencia(member, env = process.env) {
  return ehAdministrador(member) || ehAdm(member, env) || ehDirecao(member, env);
}

module.exports = {
  NOME_CARGO_DIRECAO,
  NOMES_CARGOS_ADM,
  CARGOS_STAFF_CONFERENCIA,
  ehDirecao,
  ehAdm,
  ehAdministrador,
  ehStaffConferencia
};
