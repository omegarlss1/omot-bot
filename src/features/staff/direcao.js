// Quem é Direção no Ômot (decisão de Alex, 26/12/2026): cargo
// "Nível 20 · Direção" confere como staff sem precisar de Administrator
// na conta (Alxs). ADM 18/19 NÃO entram sem decisão nova dele.
// Resolução: ID por env (CARGO_DIRECAO_ID ou CARGO_NIVEL_20_ID) ou nome
// exato normalizado do cargo. Administrator continua aceito onde já era.
const { PermissionFlagsBits } = require('discord.js');
const { normalizar } = require('../jornada/estrutura');

const NOME_CARGO_DIRECAO = 'nivel-20-direcao';

function cargosDoMembro(member) {
  const cache = member?.roles?.cache;
  if (!cache) return [];
  if (typeof cache.values === 'function') return Array.from(cache.values());
  if (Array.isArray(cache)) return cache;
  return [];
}

function ehDirecao(member, env = process.env) {
  if (!member) return false;
  const idEnv = String(env.CARGO_DIRECAO_ID || env.CARGO_NIVEL_20_ID || '').trim() || null;
  return cargosDoMembro(member).some((cargo) => {
    if (idEnv && String(cargo?.id) === idEnv) return true;
    return normalizar(cargo?.name) === NOME_CARGO_DIRECAO;
  });
}

function ehAdministrador(member) {
  return Boolean(member?.permissions?.has?.(PermissionFlagsBits.Administrator)
    || member?.permissions?.has?.('Administrator'));
}

// Staff da conferência de perfil: Administrator (como antes) ou Direção.
function ehStaffConferencia(member, env = process.env) {
  return ehAdministrador(member) || ehDirecao(member, env);
}

module.exports = { NOME_CARGO_DIRECAO, ehDirecao, ehAdministrador, ehStaffConferencia };
