process.env.TOKEN = process.env.TOKEN || 'x';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/x';
for (const k of ['CARGO_RLSIDESWIPE_ID','CARGO_JOGOSDIVERSOS_ID','CARGO_ORGANIZADORCAMPS_ID','CARGO_BRONZE_ID','CARGO_PRATA_ID','CARGO_OURO_ID','CARGO_PLATINA_ID','CARGO_DIAMANTE_ID','CARGO_CHAMPION_ID','CARGO_GRAND_CHAMPION_ID','CARGO_OMEGA_CHAMPION_ID']) {
  process.env[k] = process.env[k] || '1';
}
const test = require('node:test');
const assert = require('node:assert/strict');
const cargos = require('../src/features/ranks/cargos');
const { validarInscricao } = require('../src/features/campeonato/validators/inscricao');
const { permRank } = require('../src/features/campeonato/permissions');

function guildComCargos(nomes) {
  const roles = new Map(nomes.map((name, i) => [String(100 + i), { id: String(100 + i), name }]));
  return { roles: { cache: roles, everyone: { id: 'g' } } };
}
function membroCom(nomes) {
  const cache = new Map(nomes.map((name, i) => [String(200 + i), { id: String(200 + i), name }]));
  cache.has = (id) => Map.prototype.has.call(cache, id);
  return { id: '42', roles: { cache } };
}

test('eixo do modo: x1 só duelos, resto x2', () => {
  assert.equal(cargos.eixoDoModo('1v1'), 'x1');
  assert.equal(cargos.eixoDoModo('2v2'), 'x2');
  assert.equal(cargos.eixoDoModo('4v4'), 'x2');
  assert.equal(cargos.eixoDoModo(null), 'x2');
});

test('resolução: x2 cai no nome puro atual; x1 nunca usa cargo puro/x2', () => {
  const g = guildComCargos(['Bronze', 'Bronze x2', 'Diamante x1']);
  assert.equal(cargos.resolverCargoRank(g, 'Bronze', 'x2', {}).name, 'Bronze x2');
  assert.equal(cargos.resolverCargoRank(g, 'Bronze', 'x1', {}), null);
  assert.equal(cargos.resolverCargoRank(g, 'Diamante', 'x1', {}).name, 'Diamante x1');
  assert.equal(cargos.resolverCargoRank(g, 'Ômega Champion', 'x1', {}), null);
});

test('env nova tem prioridade; x2 cai na env atual', () => {
  const g = guildComCargos(['Bronze x1', 'Bronze']);
  const env = { CARGO_RANK_X1_BRONZE_ID: '100', CARGO_BRONZE_ID: '101' };
  assert.equal(cargos.resolverCargoRank(g, 'bronze', 'x1', env).id, '100');
  assert.equal(cargos.resolverCargoRank(g, 'bronze', 'x2', env).id, '101');
});

test('aplicar eixo preserva o outro eixo, um de cada', async () => {
  const nomes = ['Bronze x1', 'Diamante x1', 'Grand Champion x2', 'Ômega Champion x1'];
  const g = guildComCargos(nomes);
  const cache = new Map([['100', { id: '100', name: 'Bronze x1' }], ['102', { id: '102', name: 'Grand Champion x2' }]]);
  const removidos = []; const adicionados = [];
  g.members = { fetch: async () => ({ roles: { cache,
    remove: async (ids) => removidos.push(...ids),
    add: async (id) => adicionados.push(id) } }) };
  const res = await cargos.aplicarCargoRankEixo(g, '42', 'Ômega Champion', 'x1', {});
  assert.equal(res.aplicado, true);
  assert.deepEqual(removidos, ['100']); // sai Bronze x1, fica Grand Champion x2
  assert.deepEqual(adicionados, ['103']);
});

test('inscrição x1 exige cargo/rank x1; x2 não entra no x1', () => {
  const perfil = { nick_principal: 'Alxs', rankX1: 'Diamante', rankX2: 'Bronze' };
  const soX2 = membroCom(['Bronze x2']);
  // sem cargo x1 resolvido no membro e sem env x1: vale rank x1 do perfil
  const ok = validarInscricao({ member: soX2, perfil, ranksDisponiveis: ['diamante'], modo: '1v1' });
  assert.equal(ok.eixo, 'x1'); assert.equal(ok.capitaoRankSnapshot, 'Diamante');
  // rank x1 do perfil não é o do campeonato: recusa mesmo tendo Bronze x2
  assert.throws(() => validarInscricao({ member: soX2, perfil, ranksDisponiveis: ['bronze'], modo: '1v1' }),
    /Rank x1/);
  // modo 2v2 usa x2
  const ok2 = validarInscricao({ member: soX2, perfil, ranksDisponiveis: ['bronze'], modo: '2v2' });
  assert.equal(ok2.eixo, 'x2'); assert.equal(ok2.capitaoRankSnapshot, 'Bronze');
});

test('inscrição x1 com cargo x1 de outro rank bloqueia', () => {
  const perfil = { nick_principal: 'Alxs', rankX1: 'Diamante', rankX2: 'Diamante' };
  const m = membroCom(['Bronze x1']);
  assert.throws(() => validarInscricao({ member: m, perfil, ranksDisponiveis: ['diamante'], modo: '1v1' }),
    /cargo de rank x1/);
  const m2 = membroCom(['Diamante x1']);
  assert.equal(validarInscricao({ member: m2, perfil, ranksDisponiveis: ['diamante'], modo: '1v1' }).rank, 'diamante');
});

test('permRank: x1 sem cargo degrada null, x2 usa env atual', () => {
  assert.equal(permRank('bronze', '1v1', guildComCargos(['Bronze'])), null);
  const g = guildComCargos(['Bronze x1']);
  assert.equal(permRank('bronze', '1v1', g).id, '100');
  assert.ok(permRank('bronze', '2v2', g).id);
});
