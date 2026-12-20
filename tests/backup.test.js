const test = require('node:test');
const assert = require('node:assert/strict');
process.env.TOKEN = process.env.TOKEN || 't';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/test';
for (const k of ['CARGO_RLSIDESWIPE_ID','CARGO_JOGOSDIVERSOS_ID','CARGO_ORGANIZADORCAMPS_ID','CARGO_BRONZE_ID','CARGO_PRATA_ID','CARGO_OURO_ID','CARGO_PLATINA_ID','CARGO_DIAMANTE_ID','CARGO_CHAMPION_ID','CARGO_GRAND_CHAMPION_ID','CARGO_OMEGA_CHAMPION_ID']) {
  process.env[k] = process.env[k] || '1';
}
const { gerarChave, empacotarBackup, desempacotarBackup } = require('../src/features/backup/backup');

test('backup empacota e desempacota igual', () => {
  const chave = gerarChave();
  const manifesto = { criadoEm: '2026-12-19T00:00:00.000Z', colecoes: { perfilmembros: 1 } };
  const colecoes = { perfilmembros: [{ _id: 'abc', nome: 'Teste Ω' }] };
  const { arquivo, sha256 } = empacotarBackup(manifesto, colecoes, chave);
  assert.match(sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(desempacotarBackup(arquivo, chave), { manifesto, colecoes });
});

test('chave errada não abre o backup', () => {
  const { arquivo } = empacotarBackup({}, {}, gerarChave());
  assert.throws(() => desempacotarBackup(arquivo, gerarChave()));
});
