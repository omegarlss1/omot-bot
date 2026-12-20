// Jornada de entrada — regras puras do desenho V1 aprovado por Alex
// em 20/12/2026 (~/workspace/omega/jornada-entrada/desenho-v1.md).
// Etapas visíveis: Visitante -> Chegando -> Aspirante -> Membro Ômega.
// O id interno 'curioso' fica (banco/histórico); o membro só vê "Chegando".
// Níveis internos 3-6 nunca aparecem para a pessoa.

const ETAPAS = [
  { id: 'visitante', nome: 'Visitante', emoji: '👀' },
  { id: 'curioso', nome: 'Chegando', emoji: '🌱' },
  { id: 'aspirante', nome: 'Aspirante', emoji: 'Ω' },
  { id: 'membro', nome: 'Membro Ômega', emoji: '🏛️' }
];

function diaSP(data = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(data);
}

function diasParticipacao(jornada) {
  return new Set((jornada?.participacoes || []).map((p) => p.dia)).size;
}

function temApresentacao(jornada) {
  return Boolean(jornada?.apresentacao?.em && jornada?.apresentacao?.nick);
}

// Etapa derivada dos fatos, nunca de rótulo interno.
function calcularEtapa(jornada) {
  if (!temApresentacao(jornada)) return 'visitante';
  if (jornada.dadosMinimosEm && jornada.simboloAssumidoEm
    && diasParticipacao(jornada) >= 2) return 'membro';
  if (jornada.simboloAssumidoEm && diasParticipacao(jornada) >= 2) return 'aspirante';
  return 'curioso';
}

function indiceEtapa(etapa) {
  return ETAPAS.findIndex((e) => e.id === etapa);
}

function barraProgresso(jornada) {
  const etapa = calcularEtapa(jornada);
  const feitos = indiceEtapa(etapa);
  // Dentro da etapa atual, fração do próximo critério.
  let fracao = 0;
  if (etapa === 'curioso') {
    fracao = Math.min(1, diasParticipacao(jornada) / 2) * 0.7
      + (jornada.simboloAssumidoEm ? 0.3 : 0);
  } else if (etapa === 'aspirante') {
    fracao = jornada.dadosMinimosEm ? 1 : 0.4;
  } else if (etapa === 'membro') {
    fracao = 1;
  }
  const pct = Math.min(100, Math.round(((feitos + fracao) / (ETAPAS.length - 1)) * 100));
  const blocos = 10;
  const cheios = Math.round((pct / 100) * blocos);
  return {
    etapa,
    pct,
    barra: '█'.repeat(cheios) + '░'.repeat(blocos - cheios)
  };
}

// Sempre uma próxima ação só.
function proximaAcao(jornada) {
  const etapa = calcularEtapa(jornada);
  if (etapa === 'visitante') {
    return 'Faz sua apresentação curta — é a chave que libera o #primeiros-passos.';
  }
  if (etapa === 'curioso') {
    if (diasParticipacao(jornada) < 2) {
      return 'Joga um casual ou chama a galera no Procurar Time — participar em dias diferentes conta pra sua jornada.';
    }
    if (!jornada.simboloAssumidoEm) {
      return 'Assume o símbolo Ω no seu nick pra virar Aspirante.';
    }
  }
  if (etapa === 'aspirante') {
    return 'Completa os dados mínimos da sua ficha pra virar Membro Ômega.';
  }
  if (!jornada.missaoAvaliacao75) {
    return 'Primeira missão de Membro: sua avaliação de 75 indicadores na ficha.';
  }
  return 'Você é Membro Ômega. A arena é sua — campeonatos, rankings e o Álbum te esperam.';
}

function registrarParticipacao(jornada, tipo, agora = new Date()) {
  const dia = diaSP(agora);
  jornada.participacoes = jornada.participacoes || [];
  if (!jornada.participacoes.some((p) => p.dia === dia && p.tipo === tipo)) {
    jornada.participacoes.push({ dia, tipo, em: agora });
  }
  jornada.ultimoRetornoEm = agora;
  return jornada;
}

// Um único toque após 48h sem retorno de quem começou. Sem cobrança
// repetida: "não somos pais de ninguém".
function precisaToque48h(jornada, agora = new Date()) {
  if (!temApresentacao(jornada) || jornada.toque48hEnviadoEm) return false;
  if (calcularEtapa(jornada) === 'membro') return false;
  const ultimo = jornada.ultimoRetornoEm || jornada.apresentacao.em;
  return agora.getTime() - new Date(ultimo).getTime() >= 48 * 60 * 60 * 1000;
}

// Dados mínimos do post de Novo Membro a partir da ficha existente.
function dadosMinimosCompletos(perfil) {
  if (!perfil) return false;
  return Boolean(
    perfil.nick_principal
    && perfil.nomeComum
    && (perfil.estado || perfil.pais)
    && (perfil.rankX1 || perfil.rankX2 || perfil.rankSideSwipe)
  );
}

function gerarCodigoPareamento(aleatorio = Math.random) {
  const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let codigo = 'OMEGA-';
  for (let i = 0; i < 6; i += 1) codigo += letras[Math.floor(aleatorio() * letras.length)];
  return codigo;
}

module.exports = {
  ETAPAS,
  diaSP,
  diasParticipacao,
  temApresentacao,
  calcularEtapa,
  barraProgresso,
  proximaAcao,
  registrarParticipacao,
  precisaToque48h,
  dadosMinimosCompletos,
  gerarCodigoPareamento
};
