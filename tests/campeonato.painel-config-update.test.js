const test = require('node:test');
const assert = require('node:assert/strict');
for (const [k, v] of Object.entries({
  TOKEN: 'test-token', MONGODB_URI: 'mongodb://localhost/test',
  CARGO_RLSIDESWIPE_ID: '1', CARGO_JOGOSDIVERSOS_ID: '2',
  CARGO_ORGANIZADORCAMPS_ID: '3', CARGO_BRONZE_ID: '4', CARGO_PRATA_ID: '5',
  CARGO_OURO_ID: '6', CARGO_PLATINA_ID: '7', CARGO_DIAMANTE_ID: '8',
  CARGO_CHAMPION_ID: '9', CARGO_GRAND_CHAMPION_ID: '10', CARGO_OMEGA_CHAMPION_ID: '11'
})) process.env[k] = process.env[k] || v;
const { diagUpdate } = require('../src/features/campeonato/interactions');

test('diagUpdate atualiza o painel numa chamada única, sem deferUpdate/editReply', async () => {
  const chamadas = [];
  const interaction = {
    customId: 'modo_jogo',
    user: { id: '123' },
    update: async (payload) => { chamadas.push(['update', payload]); return 'ok'; },
    deferUpdate: async () => { chamadas.push(['deferUpdate']); },
    editReply: async () => { chamadas.push(['editReply']); }
  };
  const payload = { embeds: [], components: [] };
  const resultado = await diagUpdate('teste', Date.now(), interaction, payload);
  assert.equal(resultado, 'ok');
  assert.deepEqual(chamadas, [['update', payload]]);
});

test('diagUpdate propaga o erro da atualização em vez de falhar em silêncio', async () => {
  const interaction = {
    customId: 'modo_jogo',
    user: { id: '123' },
    update: async () => { throw Object.assign(new Error('boom'), { code: 10062 }); }
  };
  await assert.rejects(
    () => diagUpdate('teste', Date.now(), interaction, { embeds: [], components: [] }),
    /boom/
  );
});
