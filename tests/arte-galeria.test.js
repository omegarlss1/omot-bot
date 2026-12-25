const test = require('node:test');
const assert = require('node:assert/strict');
const catalogo = require('../src/features/arte/catalogo');
const render = require('../src/features/arte/render');
const svc = require('../src/features/arte/service');

test('galeria: 32 artes, 4 categorias de 8, escolha livre sem escada', () => {
  assert.equal(catalogo.ARTES.length, 32);
  for (const c of catalogo.CATEGORIAS) assert.equal(catalogo.artesDaCategoria(c.id).length, 8);
  assert.equal(new Set(catalogo.ARTES.map((a) => a.id)).size, 32);
  assert.ok(catalogo.ARTES.every((a) => !('nivelMinimo' in a) && !('nivel' in a)));
  assert.equal(catalogo.vizinha('arte-08', 1).id, 'arte-01');
  assert.equal(catalogo.vizinha('arte-01', -1).id, 'arte-08');
});

test('fluxo: galeria entre foto e música; hash muda com arte/ajuste', () => {
  const r = { estado: 'aguardando-dados', respostas: { exibirIdade: false, fotoEscolha: 'avatar' }, previa: {}, fila: {}, instagram: {} };
  assert.equal(svc.proximoPasso(r), 'galeria');
  svc.aplicarResposta(r, { arteEscolhida: 'arte-24' });
  assert.equal(r.estado, 'aguardando-musica');
  const h1 = svc.hashDadosArte(r, { nick_principal: 'Lil' });
  svc.aplicarResposta(r, { fotoAjuste: { zoom: 2, x: 0.2, y: 0 } });
  assert.notEqual(svc.hashDadosArte(r, { nick_principal: 'Lil' }), h1);
});

test('ajuste de foto normaliza zoom/posição', () => {
  assert.deepEqual(render.normalizarAjuste({ zoom: 9, x: -5, y: 0.5 }), { zoom: 3, x: -1, y: 0.5 });
  assert.deepEqual(render.normalizarAjuste({}), { zoom: 1, x: 0, y: 0 });
});

test('render monta prévia com e sem idade (JPEG válido)', async () => {
  const perfil = { nick_principal: 'Lil', pais: 'Brasil', estado: 'SP', rankX2: 'Diamante', modalidade: 'Touch', modoFavorito: 'Duplas', nicks_secundarios: ['Lil2'], claAtual: 'Ôlimpia' };
  const com = await render.montarArte({ arteId: 'arte-24', perfil, respostas: { exibirIdade: true, idadeNaArte: 20 } });
  const sem = await render.montarArte({ arteId: 'arte-24', perfil, respostas: { exibirIdade: false } });
  for (const b of [com, sem]) { assert.equal(b[0], 0xff); assert.equal(b[1], 0xd8); assert.ok(b.length > 50000); }
  assert.notDeepEqual(com, sem);
});
