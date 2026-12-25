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

test('estrutura: nomes novos Chegando/primeiros-passos têm prioridade', async () => {
  limparCacheEstrutura();
  delete process.env.CANAL_CURIOSOS_ID;
  delete process.env.CARGO_CURIOSO_ID;
  delete process.env.CANAL_PRIMEIROS_PASSOS_ID;
  delete process.env.CARGO_CHEGANDO_ID;
  const guild = guildFake(); // ainda tem Curioso/curiosos antigos
  guild.roles.cache.set('9', { id: '999', name: 'Chegando' });
  guild.channels.cache.set('10', { id: '1010', name: '🌱・primeiros-passos' });
  const cfg = await resolverEstruturaJornada(guild);
  assert.equal(cfg.cargoCuriosoId, '999');
  assert.equal(cfg.cargoChegandoId, '999');
  assert.equal(cfg.canalCuriososId, '1010');
  assert.equal(cfg.canalPrimeirosPassosId, '1010');
});

test('estrutura: só nomes novos resolve igual (pós-renomeação)', async () => {
  limparCacheEstrutura();
  const guild = {
    id: 'guild-nova',
    roles: { cache: new Map([
      ['1', { id: '1584330466209833081', name: 'Chegando' }],
      ['2', { id: '222', name: 'Aspirante' }],
      ['3', { id: '333', name: 'Membro' }]
    ]) },
    channels: { cache: new Map([
      ['5', { id: '1584332427315249192', name: '🌱・primeiros-passos' }]
    ]) }
  };
  const cfg = await resolverEstruturaJornada(guild);
  assert.equal(cfg.cargoCuriosoId, '1584330466209833081');
  assert.equal(cfg.canalCuriososId, '1584332427315249192');
});

test('estrutura: ID registrado segura a jornada se o nome mudar de novo', async () => {
  limparCacheEstrutura();
  const guild = {
    id: 'guild-id',
    roles: { cache: new Map([['1', { id: '1584330466209833081', name: 'Nome Futuro' }]]) },
    channels: { cache: new Map([['5', { id: '1584332427315249192', name: 'outro-nome' }]]) }
  };
  const cfg = await resolverEstruturaJornada(guild);
  assert.equal(cfg.cargoCuriosoId, '1584330466209833081');
  assert.equal(cfg.canalCuriososId, '1584332427315249192');
});

test('jornada: membro nunca vê "Curioso" nos textos', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { ETAPAS, proximaAcao } = require('../src/features/jornada/service');
  assert.equal(ETAPAS.find((e) => e.id === 'curioso').nome, 'Chegando');
  assert.ok(!/curioso/i.test(proximaAcao({})));
  const interacoes = fs.readFileSync(
    path.join(__dirname, '..', 'src/features/jornada/interactions.js'), 'utf8');
  // Só comentários internos podem citar o nome antigo; texto ao membro, não.
  const linhasMembro = interacoes.split('\n')
    .filter((l) => /curioso/i.test(l) && !l.trim().startsWith('//')
      && !/cargoCurioso|canalCuriosos|etapa === 'curioso'|curioso:/.test(l));
  assert.deepEqual(linhasMembro, []);
});

test('estrutura: renomeação Nível 2/7/8 resolve pelos mesmos IDs', async () => {
  limparCacheEstrutura();
  const roles = new Map([
    ['1', { id: '1584330466209833081', name: 'Nível 2 · Chegando' }],
    ['2', { id: '1584330542856540160', name: 'Nível 7 · Aspirante' }],
    ['3', { id: '1543641890686115923', name: 'Nível 8 · Membro' }],
    ['4', { id: '9001', name: 'Nível 1 · Visitante' }]
  ]);
  for (let n = 9; n <= 20; n += 1) {
    roles.set(String(n), { id: `90${n}`, name: `Nível ${n} · Título ${n}` });
  }
  const guild = { id: 'guild-niveis', roles: { cache: roles }, channels: { cache: new Map() } };
  const cfg = await resolverEstruturaJornada(guild);
  assert.equal(cfg.cargoChegandoId, '1584330466209833081');
  assert.equal(cfg.cargoAspiranteId, '1584330542856540160');
  assert.equal(cfg.cargoMembroId, '1543641890686115923');
});

test('estrutura: ID registrado de Aspirante/Membro segura nome futuro', async () => {
  limparCacheEstrutura();
  const guild = {
    id: 'guild-id-2',
    roles: { cache: new Map([
      ['2', { id: '1584330542856540160', name: 'Nome Futuro' }],
      ['3', { id: '1543641890686115923', name: 'Outro Nome' }]
    ]) },
    channels: { cache: new Map() }
  };
  const cfg = await resolverEstruturaJornada(guild);
  assert.equal(cfg.cargoAspiranteId, '1584330542856540160');
  assert.equal(cfg.cargoMembroId, '1543641890686115923');
});

test('estrutura: busca exata não confunde Membro com outros cargos', async () => {
  limparCacheEstrutura();
  const guild = {
    id: 'guild-exato',
    roles: { cache: new Map([
      ['1', { id: '111', name: 'Membro Honorário' }],
      ['2', { id: '222', name: 'Nível 9 · Membro' }],
      ['3', { id: '333', name: 'Ex-Membro' }]
    ]) },
    channels: { cache: new Map() }
  };
  const cfg = await resolverEstruturaJornada(guild);
  assert.equal(cfg.cargoMembroId, null);
});
