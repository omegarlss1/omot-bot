const config = require('../../../config');
const { eixoDoModo, eixoValido, nomesCargoRank, normalizar, rankPorChaveOuLabel } = require('../../ranks/cargos');

class InscricaoError extends Error {
  constructor(mensagem, code) {
    super(mensagem);
    this.name = 'InscricaoError';
    this.code = code || 'INSCRICAO_ERROR';
  }
}

function idCargoConfig(rank, eixo) {
  const mapa = eixoValido(eixo) === 'x1'
    ? config.campeonato.cargosRanksX1 : config.campeonato.cargosRanksX2;
  return mapa?.[rank] || null;
}

function cargosDoMembro(member) {
  const cache = member?.roles?.cache;
  if (!cache) return [];
  return typeof cache.values === 'function' ? Array.from(cache.values()) : Array.from(cache);
}

// Cargo do eixo: por ID de env ou pelo nome claro ("Bronze x1"/"Bronze x2";
// x2 também aceita o nome puro atual, "Bronze").
function temCargoRank(member, rank, eixo = 'x2') {
  if (!member?.roles?.cache) return false;
  const roleId = idCargoConfig(rank, eixo);
  if (roleId && member.roles.cache.has(roleId)) return true;
  const alvos = nomesCargoRank(rank, eixo).map(normalizar);
  return cargosDoMembro(member).some((c) => alvos.includes(normalizar(c?.name)));
}

function temAlgumCargoRank(member, ranks, eixo = 'x2') {
  if (!Array.isArray(ranks) || !member?.roles?.cache) return null;
  for (const rank of ranks) {
    if (temCargoRank(member, rank, eixo)) return rank;
  }
  return null;
}

// Membro tem algum cargo de rank deste eixo (qualquer rank)?
function temAlgumCargoDoEixo(member, eixo) {
  const { RANKS } = require('../../ranks/cargos');
  return RANKS.some((r) => temCargoRank(member, r.key, eixo));
}

function perfilValido(perfil, eixo = null) {
  if (!perfil) return { ok: false, motivo: 'Perfil não encontrado. Preencha seu perfil antes de se inscrever.' };
  if (!perfil.nick_principal) return { ok: false, motivo: 'Seu nick principal não está cadastrado. Preencha o perfil.' };
  // Perfil legado com um rank só não quebra: vale até a conferência nova.
  if (eixo && !perfil.rankX1 && !perfil.rankX2 && !perfil.rankX1Confirmado && !perfil.rankX2Confirmado) {
    return { ok: false, motivo: `Você precisa ter Rank ${eixo} cadastrado no perfil para este modo.` };
  }
  if (!eixo && !perfil.rankX1 && !perfil.rankX2) {
    return { ok: false, motivo: 'Você precisa ter pelo menos um rank cadastrado (X1 ou X2) no perfil.' };
  }
  return { ok: true };
}

// Rank do perfil no eixo do campeonato: confirmado pela staff manda.
function rankDoPerfil(perfil, eixo = null) {
  if (eixo === 'x1') return perfil?.rankX1Confirmado || perfil?.rankX1 || perfil?.rankX2 || null;
  if (eixo === 'x2') return perfil?.rankX2Confirmado || perfil?.rankX2 || perfil?.rankX1 || null;
  return perfil?.rankX1 || perfil?.rankX2 || perfil?.picoRank || null;
}

function rankSnapshotEhCompativel(perfil, rankCampeonato, eixo = null) {
  const r = rankPorChaveOuLabel(rankCampeonato);
  const rankPerfil = normalizar(rankDoPerfil(perfil, eixo));
  return Boolean(r) && (rankPerfil === normalizar(r.key) || rankPerfil === normalizar(r.label));
}

// Modo x1 usa cargo/rank x1; outros modos usam x2 (decisão de Alex,
// 26/12/2026). Sem cargo do eixo resolvido no servidor ainda (x1 em
// criação pela frente Discord), degrada honesto: inscrição não quebra e
// vale o rank do perfil no eixo — nunca o cargo do outro eixo.
function validarInscricao({ member, perfil, ranksDisponiveis, modo = null, eixo = null }) {
  if (!Array.isArray(ranksDisponiveis) || ranksDisponiveis.length === 0) {
    throw new InscricaoError('Nenhum rank disponível neste campeonato.', 'INSCRICAO_RANK_INDISPONIVEL');
  }
  const eixoFinal = eixo ? eixoValido(eixo) : eixoDoModo(modo);
  const checkPerfil = perfilValido(perfil, eixoFinal);
  if (!checkPerfil.ok) {
    throw new InscricaoError(checkPerfil.motivo, 'INSCRICAO_PERFIL_INVALIDO');
  }
  let rankComCargo = temAlgumCargoRank(member, ranksDisponiveis, eixoFinal);
  if (!rankComCargo) {
    const algumDoEixo = temAlgumCargoDoEixo(member, eixoFinal);
    const idsConfigurados = ranksDisponiveis.some((r) => idCargoConfig(r, eixoFinal));
    if (algumDoEixo || idsConfigurados) {
      throw new InscricaoError(
        `Você não tem o cargo de rank ${eixoFinal} deste campeonato. Peça à staff para atribuir.`,
        'INSCRICAO_SEM_CARGO'
      );
    }
    // Cargo do eixo ainda não existe/resolve: vale o rank do perfil.
    rankComCargo = ranksDisponiveis.find((r) => rankSnapshotEhCompativel(perfil, r, eixoFinal)) || null;
    if (!rankComCargo) {
      throw new InscricaoError(
        `Seu Rank ${eixoFinal} no perfil (${rankDoPerfil(perfil, eixoFinal)}) não é o rank deste campeonato.`,
        'INSCRICAO_RANK_DIVERGENTE'
      );
    }
  } else if (!rankSnapshotEhCompativel(perfil, rankComCargo, eixoFinal)) {
    throw new InscricaoError(
      `Seu Rank ${eixoFinal} no perfil (${rankDoPerfil(perfil, eixoFinal)}) não confere com o cargo ${eixoFinal} (${rankComCargo}). Atualize seu perfil.`,
      'INSCRICAO_RANK_DIVERGENTE'
    );
  }
  return {
    rank: rankComCargo,
    eixo: eixoFinal,
    capitaoUserId: member.id,
    capitaoNick: perfil.nick_principal,
    capitaoRankSnapshot: rankDoPerfil(perfil, eixoFinal),
    capitaoNickJogo: perfil.nickJogo || perfil.nick_principal
  };
}

module.exports = {
  InscricaoError,
  temCargoRank,
  temAlgumCargoRank,
  perfilValido,
  rankDoPerfil,
  rankSnapshotEhCompativel,
  validarInscricao
};
