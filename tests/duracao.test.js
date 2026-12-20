const test = require('node:test');
const assert = require('node:assert/strict');
const {
  estimarDuracao,
  formatarDuracao,
  textoEstimativa,
  slotPartidaMin,
  calcularFasesSimultaneo,
  calcularFasesEscalonado,
  gerarDescricaoEvento
} = require('../src/features/campeonato/services/duracao');
const { agendarPartidas, identificarFasesFinais } = require('../src/features/campeonato/services/agendamento');
const { gerarPlanoFormato } = require('../src/features/campeonato/services/formatos');

// Cenários-base: eliminatória simples, x2, intervalo de 20min entre rodadas,
// semifinal+final sequenciais (padrão) e margem conservadora de 15min.
test('duracao.estimarDuracao cenários 4/8/16/32 simultâneo e sequencial', () => {
  const esperado = {
    // numTimes: [simultâneo, sequencial] em minutos com margem
    4: [75, 75], // semis sequenciais já ocupam 2 slots; 3 partidas no total
    8: [95, 155],
    16: [115, 315],
    32: [135, 635]
  };
  for (const [numTimes, [sim, seq]] of Object.entries(esperado)) {
    const simultaneo = estimarDuracao({ numTimes: Number(numTimes), simultaneo: true });
    const sequencial = estimarDuracao({ numTimes: Number(numTimes), simultaneo: false });
    assert.equal(simultaneo.duracaoMin, sim, `${numTimes} simultâneo`);
    assert.equal(sequencial.duracaoMin, seq, `${numTimes} sequencial`);
    assert.equal(simultaneo.totalPartidas, Number(numTimes) - 1);
  }
});

test('duracao travas: ok até 3h, aviso até 4h, trava acima de 4h', () => {
  assert.equal(estimarDuracao({ numTimes: 32, simultaneo: true }).nivel, 'ok');
  assert.equal(estimarDuracao({ numTimes: 16, formato: 'double' }).nivel, 'aviso'); // 3h15
  assert.equal(estimarDuracao({ numTimes: 16, simultaneo: false }).nivel, 'trava'); // 5h15
  assert.equal(estimarDuracao({ numTimes: 16, formato: 'round-robin' }).nivel, 'trava'); // 5h15
});

test('duracao fases finais sequenciais alongam só as fases finais', () => {
  const nenhuma = estimarDuracao({ numTimes: 16, fasesFinaisSequenciais: 'nenhuma' });
  const soFinal = estimarDuracao({ numTimes: 16, fasesFinaisSequenciais: 'final' });
  const semiFinal = estimarDuracao({ numTimes: 16, fasesFinaisSequenciais: 'semi-final' });
  assert.equal(nenhuma.duracaoMin, 95);
  assert.equal(soFinal.duracaoMin, 95); // final é uma partida só
  assert.equal(semiFinal.duracaoMin, 115); // +1 slot: semis uma por vez
  // Sequencial geral ignora a escolha: já é uma por vez.
  assert.equal(
    estimarDuracao({ numTimes: 16, simultaneo: false, fasesFinaisSequenciais: 'nenhuma' }).duracaoMin,
    estimarDuracao({ numTimes: 16, simultaneo: false, fasesFinaisSequenciais: 'semi-final' }).duracaoMin
  );
});

test('duracao formatos contam partidas reais do plano', () => {
  assert.equal(estimarDuracao({ numTimes: 16, formato: 'double' }).totalPartidas, 30);
  assert.equal(estimarDuracao({ numTimes: 16, formato: 'round-robin' }).totalPartidas, 120);
  const grupos = estimarDuracao({ numTimes: 16, formato: 'grupos-mata-mata' });
  assert.equal(grupos.totalPartidas, 31); // 24 de grupos + 7 do mata-mata
  assert.equal(grupos.duracaoMin, 155);
  assert.equal(estimarDuracao({ numTimes: 8, formato: 'grupos-mata-mata' }).valido, true);
  assert.equal(estimarDuracao({ numTimes: 4, formato: 'grupos-mata-mata' }).valido, false);
});

test('duracao modo x4+ (revezamento de duplas) ocupa slot maior', () => {
  assert.equal(slotPartidaMin('1v1', 20), 20);
  assert.equal(slotPartidaMin('3v3', 20), 20);
  assert.equal(slotPartidaMin('4v4', 20), 40); // 6 duplas
  assert.equal(slotPartidaMin('6v6', 20), 100); // 15 duplas
  const estimativa = estimarDuracao({ numTimes: 8, modo: '4v4' });
  assert.equal(estimativa.duracaoMin, 175);
  assert.match(estimativa.observacoes.join(' '), /revezamento de duplas/);
});

test('duracao sugestões concretas quando passa da trava', () => {
  const sequencial = estimarDuracao({ numTimes: 16, simultaneo: false });
  assert.match(sequencial.sugestoes.join('\n'), /Partidas simultâneas.*1h55/);
  assert.match(sequencial.sugestoes.join('\n'), /Limitar a 12 times por rank para caber em 4h/);
  assert.match(sequencial.sugestoes.join('\n'), /Limitar a 9 times por rank para caber no padrão de 3h/);
  const texto = textoEstimativa(sequencial);
  assert.match(texto, /🔴 Duração estimada: \*\*~5h15\*\*/);
  assert.match(texto, /confirmação explícita/);
});

test('agendamento: semis sequenciais têm horários distintos e final depois', () => {
  const times = Array.from({ length: 8 }, (_, i) => ({ _id: `t${i}` }));
  const nodes = gerarPlanoFormato('single', times);
  const { chavesFinal, chavesSemi } = identificarFasesFinais(nodes);
  assert.equal(chavesFinal.size, 1);
  assert.equal(chavesSemi.size, 2);

  const { deslocamentos, duracaoMin } = agendarPartidas(nodes, { simultaneo: true, fasesFinaisSequenciais: 'semi-final', slotMin: 20 });
  const semis = [...chavesSemi].map((key) => deslocamentos.get(key)).sort((a, b) => a - b);
  assert.deepEqual(semis, [20, 40]);
  assert.equal(deslocamentos.get([...chavesFinal][0]), 60);
  assert.equal(duracaoMin, 80);

  const simultaneas = agendarPartidas(nodes, { simultaneo: true, fasesFinaisSequenciais: 'nenhuma', slotMin: 20 });
  assert.deepEqual([...chavesSemi].map((key) => simultaneas.deslocamentos.get(key)), [20, 20]);
  assert.equal(simultaneas.duracaoMin, 60);

  const sequencial = agendarPartidas(nodes, { simultaneo: false, slotMin: 20 });
  assert.equal(new Set(sequencial.deslocamentos.values()).size, 7); // uma por vez
  assert.equal(sequencial.duracaoMin, 140);
});

test('agendamento: dupla identifica grande final e quem a alimenta', () => {
  const times = Array.from({ length: 8 }, (_, i) => ({ _id: `t${i}` }));
  const nodes = gerarPlanoFormato('double', times);
  const { chavesFinal, chavesSemi } = identificarFasesFinais(nodes);
  assert.equal(nodes.find((node) => chavesFinal.has(node.key)).fase, 'GRAND_FINAL');
  assert.equal(chavesSemi.size, 2);
  const rr = gerarPlanoFormato('round-robin', times);
  assert.equal(identificarFasesFinais(rr).chavesFinal.size, 0);
});

test('duracao.legado simultâneo não finge que sempre cabe', () => {
  const r = calcularFasesSimultaneo({ numTimes: 16, modo: 'simples', duracaoMin: 180 });
  assert.equal(r.fases, 4);
  assert.equal(r.duracaoReal, 100);
  assert.equal(r.precisaDividirDias, false);
  const grande = calcularFasesSimultaneo({ numTimes: 16, modo: 'dupla', duracaoMin: 180 });
  assert.ok(grande.fases > 4);
  assert.equal(grande.duracaoReal, 180); // dupla 16 = 3h de partidas (3h15 com margem)
});

test('duracao.legado escalonado conta partidas do formato', () => {
  const simples = calcularFasesEscalonado({ numTimes: 16, modo: 'simples', duracaoMin: 180 });
  assert.equal(simples.partidas, 15);
  assert.equal(simples.duracaoReal, 300);
  assert.equal(simples.dias, 2);
  const dupla = calcularFasesEscalonado({ numTimes: 16, modo: 'dupla', duracaoMin: 180 });
  assert.equal(dupla.partidas, 30); // antes contava 7 (só as fases)
});

test('duracao.gerarDescricaoEvento mostra janela e estimativa honesta', () => {
  const data = new Date(2026, 8, 12); // sábado
  const r = gerarDescricaoEvento({ dataInicio: data, duracaoMin: 180, numTimes: 16, modo: 'simples', simultaneo: true });
  assert.match(r.descricao, /SÁBADO/);
  assert.match(r.descricao, /19:00 às 22:00/);
  assert.match(r.descricao, /Duração estimada: \*\*~1h55\*\*/);

  const domingo = gerarDescricaoEvento({ dataInicio: new Date('2026-09-13T00:00:00-03:00'), duracaoMin: 180, numTimes: 8, modo: 'simples', simultaneo: true });
  assert.match(domingo.descricao, /DOMINGO/);
  assert.match(domingo.descricao, /14:30 às 17:30/);

  const estoura = gerarDescricaoEvento({ dataInicio: data, duracaoMin: 180, numTimes: 16, modo: 'simples', simultaneo: false });
  assert.match(estoura.descricao, /passa da janela de 3h/);
});

test('duracao.formatarDuracao', () => {
  assert.equal(formatarDuracao(45), '45min');
  assert.equal(formatarDuracao(180), '3h');
  assert.equal(formatarDuracao(195), '3h15');
});
