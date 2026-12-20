// Agendamento das partidas de um plano de formato (services/formatos.js).
//
// Regras (decisões de Alex, 20/12/2026):
// - Partidas simultâneas: cada rodada começa junta; quem termina rápido
//   aguarda o horário da próxima rodada (intervalo fixo entre rodadas).
// - Partidas sequenciais: uma partida por vez, para gravar/transmitir.
// - Fases finais sequenciais (escolha do organizador): nenhuma / só a final /
//   semifinal+final. Mesmo com o restante simultâneo, as partidas dessas
//   fases acontecem uma por vez, com o mesmo intervalo entre elas.
//
// O mesmo cálculo alimenta a estimativa de duração mostrada ao organizador
// (services/duracao.js) e os horários gravados nas partidas
// (services/bracket.js) — estimativa e agendamento nunca divergem.

const FASES_FINAIS_SEQUENCIAIS = ['nenhuma', 'final', 'semi-final'];
const FASES_FINAIS_PADRAO = 'semi-final';

function normalizarFasesFinais(valor) {
  return FASES_FINAIS_SEQUENCIAIS.includes(valor) ? valor : FASES_FINAIS_PADRAO;
}

function rotuloFasesFinais(valor) {
  return {
    nenhuma: 'fases finais simultâneas',
    final: 'só a final sequencial',
    'semi-final': 'semifinal e final sequenciais'
  }[normalizarFasesFinais(valor)];
}

// Identifica final e semifinais pelo grafo do plano, sem depender do formato:
// - eliminatória simples/grupos+mata-mata: nó FINAL/KNOCKOUT_FINAL e quem o alimenta;
// - eliminatória dupla: GRAND_FINAL e quem a alimenta (final dos winners e
//   final dos losers fazem o papel de semifinais para gravação);
// - round-robin e fase de grupos: não há final, retorna conjuntos vazios.
function identificarFasesFinais(nodes = []) {
  const porChave = new Map(nodes.map((node) => [node.key, node]));
  const grandFinal = nodes.find((node) => node.fase === 'GRAND_FINAL');
  const finais = grandFinal
    ? [grandFinal]
    : nodes.filter((node) => /(^|_)FINAL$/.test(String(node.fase || '')));
  const chavesFinal = new Set(finais.map((node) => node.key));
  const chavesSemi = new Set();
  for (const final of finais) {
    for (const origem of [final.sourceA, final.sourceB]) {
      if (origem && (origem.tipo === 'vencedor' || origem.tipo === 'perdedor')
        && porChave.has(origem.matchKey) && !chavesFinal.has(origem.matchKey)) {
        chavesSemi.add(origem.matchKey);
      }
    }
  }
  return { chavesFinal, chavesSemi };
}

function ehSequencial(node, { simultaneo, fasesFinaisSequenciais, chavesFinal, chavesSemi }) {
  if (!simultaneo) return true;
  const escolha = normalizarFasesFinais(fasesFinaisSequenciais);
  if (escolha === 'nenhuma') return false;
  if (chavesFinal.has(node.key)) return true;
  return escolha === 'semi-final' && chavesSemi.has(node.key);
}

// Retorna Map matchKey -> deslocamento em minutos desde o início, mais a
// duração total das partidas (fim da última, sem margem).
function agendarPartidas(nodes = [], { simultaneo = true, fasesFinaisSequenciais = FASES_FINAIS_PADRAO, slotMin = 20 } = {}) {
  const { chavesFinal, chavesSemi } = identificarFasesFinais(nodes);
  const contexto = { simultaneo, fasesFinaisSequenciais, chavesFinal, chavesSemi };

  const porRodada = new Map();
  for (const node of nodes) {
    const rodada = Math.max(1, Number(node.rodadaAgendada) || 1);
    if (!porRodada.has(rodada)) porRodada.set(rodada, []);
    porRodada.get(rodada).push(node);
  }

  const deslocamentos = new Map();
  let baseRodada = 0;
  let duracaoMin = 0;
  for (const rodada of [...porRodada.keys()].sort((a, b) => a - b)) {
    const partidas = porRodada.get(rodada);
    const sequenciais = partidas.filter((node) => ehSequencial(node, contexto));
    const simultaneas = partidas.filter((node) => !ehSequencial(node, contexto));

    // Simultâneas da rodada começam juntas na base. Sequenciais (tudo
    // sequencial, ou fases finais) entram uma por vez depois delas — numa
    // rodada só de semifinais, a primeira começa na base e a segunda um
    // slot depois; a rodada seguinte só começa após a última terminar.
    for (const node of simultaneas) deslocamentos.set(node.key, baseRodada);
    const inicioSequenciais = baseRodada + (simultaneas.length ? slotMin : 0);
    sequenciais.forEach((node, indice) => {
      deslocamentos.set(node.key, inicioSequenciais + indice * slotMin);
    });

    const fimRodada = Math.max(
      simultaneas.length ? baseRodada + slotMin : 0,
      sequenciais.length ? inicioSequenciais + sequenciais.length * slotMin : 0
    );
    duracaoMin = Math.max(duracaoMin, fimRodada);
    baseRodada = fimRodada;
  }

  return { deslocamentos, duracaoMin, rodadas: porRodada.size };
}

module.exports = {
  FASES_FINAIS_SEQUENCIAIS,
  FASES_FINAIS_PADRAO,
  normalizarFasesFinais,
  rotuloFasesFinais,
  identificarFasesFinais,
  agendarPartidas
};
