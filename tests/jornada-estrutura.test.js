const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizar, resolverEstruturaJornada, ultimaEstruturaResolvida, limparCacheEstrutura
} = require('../src/features/jornada/estrutura');

function guildFake() {
  const roles = new Map([
    ['1', { id: '111', name: 'Curioso' }],
    ['2', { id: '222', name: 'Aspirante' }],
    ['3', { id: '333', name: 'Membro' }],
    ['4', { id: '444', name: 'OrganizadorCamps' }]
  ]);
  const channels = new Map([
    ['5', { id: '555', name: '💬・curiosos' }],
    ['6', { id: '666', name: '🧭・minha-jornada' }],
    ['7', { id: '777', name: '❓・ajuda' }],
    ['8', { id: '888', name: '💬・geral' }]
  ]);
  return {
    id: 'guild-teste',
    roles: { cache: roles },
    channels: { cache: channels }
  };
}

test('estrutura: normaliza nome decorado de canal', () => {
  assert.equal(normalizar('💬・curiosos'), 'curiosos');
  assert.equal(normalizar('🧭・minha-jornada'), 'minha-jornada');
  assert.equal(normalizar('Curioso'), 'curioso');
});

test('estrutura: resolve cargos e canal por nome exato na guild', async () => {
  limparCacheEstrutura();
  delete process.env.CANAL_CURIOSOS_ID;
  delete process.env.CARGO_CURIOSO_ID;
  delete process.env.CARGO_ASPIRANTE_ID;
  delete process.env.CARGO_MEMBRO_ID;
  const cfg = await resolverEstruturaJornada(guildFake());
  assert.equal(cfg.cargoCuriosoId, '111');
  assert.equal(cfg.cargoAspiranteId, '222');
  assert.equal(cfg.cargoMembroId, '333');
  assert.equal(cfg.canalCuriososId, '555');
  assert.equal(cfg.canalMinhaJornadaId, '666');
  assert.equal(cfg.canalAjudaId, '777');
  assert.equal(cfg.fonte, 'api');
  assert.equal(ultimaEstruturaResolvida().cargoMembroId, '333');
});

test('estrutura: env tem prioridade sobre a descoberta por nome', async () => {
  limparCacheEstrutura();
  process.env.CARGO_CURIOSO_ID = '999';
  try {
    const cfg = await resolverEstruturaJornada(guildFake());
    assert.equal(cfg.cargoCuriosoId, '999');
    assert.equal(cfg.cargoAspiranteId, '222');
    assert.equal(cfg.fonte, 'env+api');
  } finally {
    delete process.env.CARGO_CURIOSO_ID;
  }
});

test('estrutura: sem guild devolve só env, sem quebrar', async () => {
  limparCacheEstrutura();
  const cfg = await resolverEstruturaJornada(null);
  assert.equal(cfg.canalCuriososId, null);
  assert.equal(cfg.fonte, 'env');
});
