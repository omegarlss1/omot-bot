// Estimativa honesta de duração do campeonato (proposta aprovada por Alex
// em 20/12/2026): nº de times × formato × modo × simultâneas/sequenciais ×
// intervalo entre rodadas × fases finais sequenciais.
//
// A estimativa usa o plano real do formato (services/formatos.js) e o mesmo
// agendamento que grava os horários das partidas (services/agendamento.js),
// então o que o organizador vê na criação é o que o Ômot agenda depois.
// Margem conservadora fixa somada no fim (atrasos, placar, encerramento).
//
// Travas: até 3h é o padrão mirado; acima de 3h avisa; acima de 4h exige
// confirmação explícita do organizador, com sugestões de formato.

const { gerarPlanoFormato, criarEliminatoriaSimples, normalizarFormato, minimoTimesFormato } = require('./formatos');
const { agendarPartidas, normalizarFasesFinais, rotuloFasesFinais } = require('./agendamento');

const DURACAO_PADRAO_MIN = 180; // 3h: padrão mirado
const DURACAO_MAXIMA_MIN = 240; // 4h: acima disso, confirmação explícita
const MARGEM_MIN = 15;
const INTERVALO_PADRAO_MIN = 20;

const ROTULOS_FORMATO = {
  single: 'eliminatória simples',
  double: 'eliminatória dupla',
  'round-robin': 'todos contra todos',
  'grupos-mata-mata': 'grupos + mata-mata'
};

// Duração de uma partida (slot). x1–x3: um slot do intervalo. x4+ é
// revezamento de duplas: cada time tem C(jogadores,2) duplas e os duelos
// acontecem em sequência dentro da partida; premissa conservadora de
// 3 duelos por slot de intervalo (revisar quando o desenho x4–x12 fechar).
function slotPartidaMin(modo, intervaloMin = INTERVALO_PADRAO_MIN) {
  const jogadores = Number(String(modo || '').match(/^(\d+)v\d+$/)?.[1]) || 2;
  if (jogadores <= 3) return intervaloMin;
  const duplas = (jogadores * (jogadores - 1)) / 2;
  return Math.ceil(duplas / 3) * intervaloMin;
}

function planoEstimativa(formato, numTimes) {
  const times = Array.from({ length: numTimes }, (_, i) => ({ _id: `time-${i + 1}` }));
  const nodes = gerarPlanoFormato(formato, times);
  if (formato !== 'grupos-mata-mata') return { nodes, mataMata: [] };
  // O mata-mata (8 classificados) só é criado ao fim dos grupos; entra na
  // estimativa como plano próprio agendado depois da fase de grupos.
  const classificados = Array.from({ length: 8 }, (_, i) => ({ _id: `classificado-${i + 1}` }));
  const mataMata = criarEliminatoriaSimples(classificados, { fasePrefix: 'KNOCKOUT_' });
  const rodadas = new Map();
  for (const node of mataMata) {
    const origens = [node.sourceA, node.sourceB]
      .filter((origem) => origem.tipo === 'vencedor')
      .map((origem) => rodadas.get(origem.matchKey) || 0);
    node.rodadaAgendada = origens.length ? Math.max(...origens) + 1 : 1;
    rodadas.set(node.key, node.rodadaAgendada);
  }
  return { nodes, mataMata };
}

function estimarDuracao({
  numTimes,
  formato = 'single',
  modo = '2v2',
  simultaneo = true,
  fasesFinaisSequenciais = 'semi-final',
  intervaloMin = INTERVALO_PADRAO_MIN,
  margemMin = MARGEM_MIN,
  comSugestoes = true
} = {}) {
  const formatoNormalizado = normalizarFormato(formato) || 'single';
  const fasesFinais = normalizarFasesFinais(fasesFinaisSequenciais);
  const slotMin = slotPartidaMin(modo, intervaloMin);
  const minimo = minimoTimesFormato(formatoNormalizado);
  const base = {
    numTimes,
    formato: formatoNormalizado,
    modo,
    simultaneo: simultaneo !== false,
    fasesFinaisSequenciais: fasesFinais,
    intervaloMin,
    slotMin,
    margemMin
  };
  if (!Number.isInteger(numTimes) || numTimes < minimo) {
    return { ...base, valido: false, minimoTimes: minimo, duracaoMin: null, nivel: null, sugestoes: [], observacoes: [] };
  }

  const { nodes, mataMata } = planoEstimativa(formatoNormalizado, numTimes);
  const opcoes = { simultaneo: base.simultaneo, fasesFinaisSequenciais: fasesFinais, slotMin };
  const principal = agendarPartidas(nodes, opcoes);
  const eliminatoria = mataMata.length ? agendarPartidas(mataMata, opcoes) : { duracaoMin: 0, rodadas: 0 };
  const duracaoPartidasMin = principal.duracaoMin + eliminatoria.duracaoMin;
  const duracaoMin = duracaoPartidasMin + margemMin;
  const nivel = duracaoMin > DURACAO_MAXIMA_MIN ? 'trava' : duracaoMin > DURACAO_PADRAO_MIN ? 'aviso' : 'ok';

  const observacoes = [];
  if (formatoNormalizado === 'double') {
    observacoes.push('Pode haver uma partida extra de reset na grande final (+1 slot).');
  }
  if (slotMin > intervaloMin) {
    observacoes.push(`Modo ${modo} é revezamento de duplas: cada partida ocupa ~${formatarDuracao(slotMin)} na estimativa.`);
  }

  const estimativa = {
    ...base,
    valido: true,
    totalPartidas: nodes.length + mataMata.length,
    rodadas: principal.rodadas + eliminatoria.rodadas,
    duracaoPartidasMin,
    duracaoMin,
    nivel,
    sugestoes: [],
    observacoes
  };
  if (comSugestoes && nivel !== 'ok') estimativa.sugestoes = gerarSugestoes(estimativa);
  return estimativa;
}

function maiorLimiteQueCabe(estimativa, tetoMin) {
  let maior = null;
  for (let numTimes = minimoTimesFormato(estimativa.formato); numTimes <= 128; numTimes++) {
    const tentativa = estimarDuracao({ ...estimativa, numTimes, comSugestoes: false });
    if (tentativa.duracaoMin <= tetoMin) maior = numTimes;
    else if (maior !== null && numTimes > maior + 8) break;
  }
  return maior;
}

function gerarSugestoes(estimativa) {
  const sugestoes = [];
  const alternativa = (mudancas, rotulo) => {
    const alt = estimarDuracao({ ...estimativa, ...mudancas, comSugestoes: false });
    if (alt.valido && alt.duracaoMin < estimativa.duracaoMin) {
      sugestoes.push(`${rotulo}: ~${formatarDuracao(alt.duracaoMin)}`);
    }
  };
  if (!estimativa.simultaneo) {
    alternativa({ simultaneo: true }, 'Partidas simultâneas (mantendo as fases finais como estão)');
  }
  if (estimativa.formato !== 'single') {
    alternativa({ formato: 'single' }, 'Eliminatória simples');
  }
  if (estimativa.fasesFinaisSequenciais === 'semi-final') {
    alternativa({ fasesFinaisSequenciais: 'nenhuma' }, 'Semifinal simultânea (só a final isolada)');
  }
  const limite4h = maiorLimiteQueCabe(estimativa, DURACAO_MAXIMA_MIN);
  if (limite4h && limite4h < estimativa.numTimes) {
    sugestoes.push(`Limitar a ${limite4h} times por rank para caber em 4h`);
  }
  const limite3h = maiorLimiteQueCabe(estimativa, DURACAO_PADRAO_MIN);
  if (limite3h && limite3h < estimativa.numTimes && limite3h !== limite4h) {
    sugestoes.push(`Limitar a ${limite3h} times por rank para caber no padrão de 3h`);
  }
  if (!sugestoes.length) {
    sugestoes.push('Dividir o campeonato em dois dias ou reduzir o limite de times por rank');
  }
  return sugestoes;
}

function formatarDuracao(minutos) {
  const total = Math.max(0, Math.round(Number(minutos) || 0));
  const horas = Math.floor(total / 60);
  const resto = total % 60;
  if (!horas) return `${resto}min`;
  return resto ? `${horas}h${String(resto).padStart(2, '0')}` : `${horas}h`;
}

// Linha pronta para as telas do organizador.
function textoEstimativa(estimativa) {
  if (!estimativa?.valido) return null;
  const icone = estimativa.nivel === 'trava' ? '🔴' : estimativa.nivel === 'aviso' ? '🟡' : '🟢';
  const partidas = estimativa.simultaneo
    ? `simultâneas, ${rotuloFasesFinais(estimativa.fasesFinaisSequenciais)}`
    : 'sequenciais (uma por vez)';
  let texto = `${icone} Duração estimada: **~${formatarDuracao(estimativa.duracaoMin)}** `
    + `(${estimativa.numTimes} times/rank · ${ROTULOS_FORMATO[estimativa.formato]} · ${partidas} · `
    + `${estimativa.totalPartidas} partidas · intervalo de ${estimativa.intervaloMin}min entre rodadas · margem de ${estimativa.margemMin}min)`;
  if (estimativa.nivel === 'aviso') texto += '\n🟡 Acima do padrão de 3h — confira se o horário aguenta.';
  if (estimativa.nivel === 'trava') texto += '\n🔴 Acima do máximo de 4h — só segue com a sua confirmação explícita.';
  if (estimativa.sugestoes?.length) {
    texto += `\n💡 Para encurtar:\n${estimativa.sugestoes.map((s) => `• ${s}`).join('\n')}`;
  }
  if (estimativa.observacoes?.length) {
    texto += `\n${estimativa.observacoes.map((o) => `ℹ️ ${o}`).join('\n')}`;
  }
  return texto;
}

// --- Compatibilidade com os fluxos antigos (modo = simples/dupla/tripla) ---

function formatoLegado(modo) {
  if (modo === 'dupla' || modo === 'tripla') return 'double';
  return normalizarFormato(modo) || 'single';
}

function calcularFasesSimultaneo({ numTimes, modo, duracaoMin = DURACAO_PADRAO_MIN, intervaloMin = INTERVALO_PADRAO_MIN, fasesFinaisSequenciais } = {}) {
  const estimativa = estimarDuracao({
    numTimes: Math.max(numTimes || 0, minimoTimesFormato(formatoLegado(modo))),
    formato: formatoLegado(modo),
    simultaneo: true,
    fasesFinaisSequenciais,
    intervaloMin,
    margemMin: 0,
    comSugestoes: false
  });
  return {
    fases: estimativa.rodadas,
    duracaoReal: estimativa.duracaoPartidasMin,
    duracaoPorFase: estimativa.slotMin,
    intervalo: intervaloMin,
    totalPartidas: estimativa.totalPartidas,
    precisaDividirDias: estimativa.duracaoPartidasMin > duracaoMin,
    sugestaoDuracao: estimativa.duracaoPartidasMin > duracaoMin ? DURACAO_MAXIMA_MIN : duracaoMin
  };
}

function calcularFasesEscalonado({ numTimes, modo, duracaoMin = DURACAO_PADRAO_MIN, intervaloMin = INTERVALO_PADRAO_MIN } = {}) {
  const estimativa = estimarDuracao({
    numTimes: Math.max(numTimes || 0, minimoTimesFormato(formatoLegado(modo))),
    formato: formatoLegado(modo),
    simultaneo: false,
    intervaloMin,
    margemMin: 0,
    comSugestoes: false
  });
  const partidasPorDia = Math.max(1, Math.floor(duracaoMin / estimativa.slotMin));
  const dias = Math.max(1, Math.ceil(estimativa.duracaoPartidasMin / duracaoMin));
  return {
    partidas: estimativa.totalPartidas,
    duracaoReal: estimativa.duracaoPartidasMin,
    dias,
    partidasPorDia,
    precisaDividirDias: dias > 1,
    sugestaoDuracao: dias > 1 ? DURACAO_MAXIMA_MIN : duracaoMin
  };
}

function gerarDescricaoEvento({
  dataInicio,
  duracaoMin = DURACAO_PADRAO_MIN,
  numTimes = 0,
  modo = 'simples',
  formato = null,
  modoJogo = '2v2',
  simultaneo = true,
  fasesFinaisSequenciais,
  horarioInicio
} = {}) {
  const data = new Date(dataInicio);
  const nomes = ['DOMINGO', 'SEGUNDA', 'TERÇA', 'QUARTA', 'QUINTA', 'SEXTA', 'SÁBADO'];
  const diaSemana = nomes[data.getDay()];
  const horariosPadrao = { SEXTA: '19:30', SÁBADO: '19:00', DOMINGO: '14:30' };
  const horaInicioStr = horarioInicio || horariosPadrao[diaSemana] || '19:00';
  const [hInicio, mInicio] = horaInicioStr.split(':').map(Number);
  const inicio = new Date(data);
  inicio.setHours(hInicio, mInicio, 0, 0);
  const fim = new Date(inicio.getTime() + duracaoMin * 60 * 1000);
  const horaFim = fim.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

  const formatoFinal = formato ? (normalizarFormato(formato) || 'single') : formatoLegado(modo);
  const estimativa = numTimes > 0
    ? estimarDuracao({ numTimes, formato: formatoFinal, modo: modoJogo, simultaneo, fasesFinaisSequenciais })
    : null;

  const linhas = [
    '🏆 **Campeonato Ômega**',
    `📅 Início: **${diaSemana} ${data.toLocaleDateString('pt-BR')} às ${horaInicioStr}**`,
    `⏰ Janela prevista: **${horaInicioStr} às ${horaFim}** (${formatarDuracao(duracaoMin)})`,
    `🎮 Formato: **${ROTULOS_FORMATO[formatoFinal]}** (${simultaneo ? `simultâneo, ${rotuloFasesFinais(fasesFinaisSequenciais)}` : 'sequencial, uma partida por vez'})`
  ];
  if (numTimes > 0) linhas.push(`👥 Times inscritos: **${numTimes}**`);
  if (estimativa?.valido) {
    linhas.push('', textoEstimativa(estimativa));
    if (estimativa.duracaoMin > duracaoMin) {
      linhas.push(`⚠️ A estimativa passa da janela de ${formatarDuracao(duracaoMin)} — ajuste o formato ou a janela antes de confirmar.`);
    }
  }

  return {
    descricao: linhas.join('\n'),
    inicio,
    fim,
    horaInicio: horaInicioStr,
    horaFim,
    diaSemana,
    calculo: estimativa
  };
}

module.exports = {
  DURACAO_PADRAO_MIN,
  DURACAO_MAXIMA_MIN,
  MARGEM_MIN,
  INTERVALO_PADRAO_MIN,
  ROTULOS_FORMATO,
  slotPartidaMin,
  estimarDuracao,
  formatarDuracao,
  textoEstimativa,
  calcularFasesSimultaneo,
  calcularFasesEscalonado,
  gerarDescricaoEvento
};
