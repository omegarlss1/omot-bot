const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calcularEtapa, barraProgresso, proximaAcao, registrarParticipacao,
  precisaToque48h, dadosMinimosCompletos, gerarCodigoPareamento
} = require('../src/features/jornada/service');
const { buildMinhaJornada } = require('../src/features/jornada/interactions');
const {
  temporadaDe, janelaTemporada, calcularRanking, paginar, paginaDoJogador,
  idDiscordDoJogador
} = require('../src/features/rankings/service');
const { buildRanking } = require('../src/features/rankings/interactions');
const { buildHub } = require('../src/features/hub/painelHub');

const base = () => ({ participacoes: [], historico: [] });
const apresentado = () => ({
  ...base(),
  apresentacao: { nick: 'Alxso', rank: 'Diamante', em: new Date('2026-12-20T12:00:00Z') }
});

test('jornada: apresentação é a chave visitante -> curioso', () => {
  assert.equal(calcularEtapa(base()), 'visitante');
  assert.equal(calcularEtapa(apresentado()), 'curioso');
  assert.match(proximaAcao(base()), /apresentação curta/);
});

test('jornada: aspirante exige 2 dias diferentes + símbolo; membro exige dados mínimos', () => {
  const j = apresentado();
  registrarParticipacao(j, 'lfg', new Date('2026-12-20T15:00:00Z'));
  registrarParticipacao(j, 'casual', new Date('2026-12-20T20:00:00Z'));
  j.simboloAssumidoEm = new Date();
  assert.equal(calcularEtapa(j), 'curioso'); // mesmo dia não conta 2x
  registrarParticipacao(j, 'lfg', new Date('2026-12-21T15:00:00Z'));
  assert.equal(calcularEtapa(j), 'aspirante');
  j.dadosMinimosEm = new Date();
  assert.equal(calcularEtapa(j), 'membro');
  assert.equal(barraProgresso(j).pct, 100);
});

test('jornada: tela nunca exibe rótulo interno de nível 3-6', () => {
  for (const j of [base(), apresentado()]) {
    const payload = buildMinhaJornada(j);
    const texto = JSON.stringify(payload.embeds[0].toJSON())
      + JSON.stringify(payload.components.map((r) => r.toJSON()));
    assert.doesNotMatch(texto, /nível [3-6]|nivel [3-6]/i);
    assert.match(texto, /Minha Jornada/);
  }
});

test('jornada: toque 48h é único e só para quem começou', () => {
  const j = apresentado();
  j.ultimoRetornoEm = new Date('2026-12-20T12:00:00Z');
  assert.equal(precisaToque48h(j, new Date('2026-12-22T11:00:00Z')), false);
  assert.equal(precisaToque48h(j, new Date('2026-12-22T13:00:00Z')), true);
  j.toque48hEnviadoEm = new Date();
  assert.equal(precisaToque48h(j, new Date('2026-12-25T13:00:00Z')), false);
  assert.equal(precisaToque48h(base(), new Date('2027-01-01T00:00:00Z')), false);
});

test('jornada: dados mínimos e código de pareamento', () => {
  assert.equal(dadosMinimosCompletos(null), false);
  assert.equal(dadosMinimosCompletos({
    nick_principal: 'Alxso', nomeComum: 'Alex', estado: 'SP', rankX2: 'Diamante'
  }), true);
  assert.match(gerarCodigoPareamento(() => 0), /^OMEGA-[A-Z0-9]{6}$/);
});

test('hub: Minha Jornada e Rankings presentes', () => {
  const ids = buildHub().components.flatMap((r) => r.toJSON().components.map((c) => c.custom_id));
  assert.ok(ids.includes('hub_btn_jornada'));
  assert.ok(ids.includes('hub_btn_rankings'));
});

test('rankings: temporada é o ano Ômega 07/01-06/01', () => {
  assert.equal(temporadaDe(new Date('2027-01-06T12:00:00Z')), 2026);
  assert.equal(temporadaDe(new Date('2027-01-07T12:00:00Z')), 2027);
  const { inicio, fim } = janelaTemporada(2026);
  assert.equal(inicio.toISOString(), '2026-01-07T00:00:00.000Z');
  assert.equal(fim.toISOString(), '2027-01-07T00:00:00.000Z');
});

const ID = (n) => String(100000000000000000n + BigInt(n));
function cenarioRanking() {
  const times = new Map([
    ['t1', { campeonatoId: 'c1', posicaoFinal: 1, jogadores: [{ userId: ID(1), nickSnapshot: 'Alxso' }] }],
    ['t2', { campeonatoId: 'c1', posicaoFinal: 2, jogadores: [{ userId: ID(2), nickSnapshot: 'Bia' }] }],
    ['t3', { campeonatoId: 'c1', posicaoFinal: null, jogadores: [{ userId: 'manual_5511999999999', nickSnapshot: 'Manual' }] }]
  ]);
  const campeonatos = new Map([['c1', { status: 'FINALIZADO', dataEvento: new Date('2026-06-01T12:00:00Z') }]]);
  const partidas = [
    { status: 'FINALIZADA', timeA: 't1', timeB: 't2', vencedorId: 't1', updatedAt: new Date('2026-06-01T15:00:00Z') },
    { status: 'FINALIZADA', timeA: 't1', timeB: 't3', vencedorId: 't3', updatedAt: new Date('2026-06-01T16:00:00Z') },
    { status: 'AGUARDANDO_PLACAR', timeA: 't1', timeB: 't2', vencedorId: null, updatedAt: new Date('2026-06-01T17:00:00Z') },
    { status: 'FINALIZADA', timeA: 't1', timeB: 't2', vencedorId: 't2', updatedAt: new Date('2025-06-01T15:00:00Z') }
  ];
  return { times, campeonatos, partidas };
}

test('rankings: soma dos feitos sem peso, manual sem vínculo fora', () => {
  const linhas = calcularRanking({ ...cenarioRanking(), temporada: 2026 });
  assert.equal(linhas.length, 2); // manual com telefone não entra
  assert.equal(linhas[0].nick, 'Alxso');
  assert.equal(linhas[0].posicao, 1);
  assert.deepEqual(
    [linhas[0].vitorias, linhas[0].titulos, linhas[0].vices, linhas[0].participacoes],
    [1, 1, 0, 2]);
  assert.deepEqual(
    [linhas[1].vitorias, linhas[1].titulos, linhas[1].vices, linhas[1].participacoes],
    [0, 0, 1, 1]);
  assert.ok(linhas.every((l) => !('pontos' in l)));
  assert.equal(idDiscordDoJogador({ userId: 'manual_5511' }), null);
  assert.equal(idDiscordDoJogador({ userId: 'manual_5511', discordVinculadoId: ID(9) }), ID(9));
});

test('rankings: ordem por vitórias, desempate títulos -> vices -> confrontos', () => {
  const jogador = (n, nick) => [{ userId: ID(n), nickSnapshot: nick }];
  const times = new Map([
    ['ta', { campeonatoId: 'c1', posicaoFinal: 1, jogadores: jogador(1, 'Ana') }],
    ['tb', { campeonatoId: 'c1', posicaoFinal: 2, jogadores: jogador(2, 'Bia') }],
    ['tc', { campeonatoId: 'c1', posicaoFinal: null, jogadores: jogador(3, 'Cris') }],
    ['td', { campeonatoId: 'c1', posicaoFinal: null, jogadores: jogador(4, 'Duda') }],
    ['te', { campeonatoId: 'c1', posicaoFinal: null, jogadores: jogador(5, 'Eva') }],
    ['tf', { campeonatoId: 'c1', posicaoFinal: null, jogadores: jogador(6, 'Fay') }],
    ['tx', { campeonatoId: 'c1', posicaoFinal: null, jogadores: [{ userId: 'manual_5511', nickSnapshot: 'Manual' }] }]
  ]);
  const campeonatos = new Map([['c1', { status: 'FINALIZADO', dataEvento: new Date('2026-06-01T12:00:00Z') }]]);
  const venceu = (t) => ({
    status: 'FINALIZADA', timeA: t, timeB: 'tx', vencedorId: t,
    updatedAt: new Date('2026-06-01T15:00:00Z')
  });
  const partidas = [
    venceu('ta'), venceu('tb'), venceu('tc'), venceu('td'), venceu('te'), venceu('tf'),
    // Duda disputa um confronto a mais (perde): desempata de Cris/Eva/Fay.
    { status: 'FINALIZADA', timeA: 'td', timeB: 'tx', vencedorId: 'tx', updatedAt: new Date('2026-06-01T16:00:00Z') },
    // Eva e Fay vencem de novo: 2 vitórias mandam na frente de todo mundo.
    venceu('te'), venceu('tf')
  ];
  const linhas = calcularRanking({ partidas, times, campeonatos, temporada: 2026 });
  assert.deepEqual(linhas.map((l) => l.nick), ['Eva', 'Fay', 'Ana', 'Bia', 'Duda', 'Cris']);
  // Eva e Fay têm os mesmos feitos: dividem a posição.
  assert.equal(linhas[0].posicao, 1);
  assert.equal(linhas[1].posicao, 1);
  assert.equal(linhas[2].posicao, 3);
});

test('rankings: posição exata sem teto, paginação e minha posição', () => {
  const linhas = Array.from({ length: 25 }, (_, i) => ({
    userId: ID(i + 1), nick: `P${i + 1}`, vitorias: 100 - i, participacoes: 101 - i, titulos: 0, vices: 0, posicao: i + 1
  }));
  assert.equal(paginar(linhas, 2).itens.length, 5);
  assert.equal(paginaDoJogador(linhas, ID(23)), 2);
  const payload = buildRanking(linhas, { temporada: 2026, pagina: 2, userId: ID(23) });
  const texto = JSON.stringify(payload.embeds[0].toJSON());
  assert.match(texto, /Sua posição: 23º de 25/);
  assert.match(texto, /página 3\/3/);
  assert.match(texto, /vitória\(s\)/);
  assert.doesNotMatch(texto, /pontos|pts|pontuou/i);
});
