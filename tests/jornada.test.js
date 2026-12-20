const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calcularEtapa, barraProgresso, proximaAcao, registrarParticipacao,
  precisaToque48h, dadosMinimosCompletos, gerarCodigoPareamento
} = require('../src/features/jornada/service');
const { buildMinhaJornada } = require('../src/features/jornada/interactions');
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

test('hub: Minha Jornada presente', () => {
  const ids = buildHub().components.flatMap((r) => r.toJSON().components.map((c) => c.custom_id));
  assert.ok(ids.includes('hub_btn_jornada'));
});

