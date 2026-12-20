const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { listarFrases, obterFrase } = require('../src/features/voz/catalogo');
const { validarPedido, campeonatoAoVivo, COOLDOWN_MS } = require('../src/features/voz/voz');

test('catálogo tem as frases aprovadas com arquivos no repo', () => {
  const frases = listarFrases();
  assert.deepEqual(frases.map((f) => f.id), ['cumprimento', 'dia-de-campeonato']);
  for (const f of frases) {
    const frase = obterFrase(f.id);
    assert.ok(fs.existsSync(frase.caminhoMp3), frase.caminhoMp3);
    assert.ok(fs.existsSync(frase.caminhoOpus), frase.caminhoOpus);
  }
  assert.equal(obterFrase('inexistente'), null);
});

const base = {
  fraseId: 'cumprimento',
  canalVoz: { id: '1' },
  permissoesBot: { connect: true, speak: true },
  aoVivo: false,
  estado: { itens: [], tocando: false, ultimoFim: 0 }
};

test('pedido válido passa', () => {
  assert.equal(validarPedido(base).ok, true);
});

test('sem call, sem permissão e partida ao vivo recusam', () => {
  assert.equal(validarPedido({ ...base, canalVoz: null }).ok, false);
  assert.equal(validarPedido({ ...base, permissoesBot: { connect: true, speak: false } }).ok, false);
  const aoVivo = validarPedido({ ...base, aoVivo: true });
  assert.equal(aoVivo.ok, false);
  assert.match(aoVivo.motivo, /partida ao vivo/);
});

test('cooldown e fila cheia recusam', () => {
  const agora = 1_000_000;
  const recente = validarPedido({
    ...base, agora, estado: { itens: [], tocando: false, ultimoFim: agora - 1000 }
  });
  assert.equal(recente.ok, false);
  const depois = validarPedido({
    ...base, agora, estado: { itens: [], tocando: false, ultimoFim: agora - COOLDOWN_MS - 1 }
  });
  assert.equal(depois.ok, true);
  const cheia = validarPedido({
    ...base, estado: { itens: [1, 2, 3], tocando: true, ultimoFim: 0 }
  });
  assert.equal(cheia.ok, false);
});

test('campeonatoAoVivo consulta status de partida em andamento', async () => {
  let filtro;
  const modelo = { findOne: (f) => { filtro = f; return { lean: async () => ({ _id: 1 }) }; } };
  assert.equal(await campeonatoAoVivo('g1', modelo), true);
  assert.equal(filtro.guildId, 'g1');
  assert.ok(filtro.status.$in.includes('AGUARDANDO_PLACAR'));
});
