const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const {
  montarPaginaAlbum, montarSvgPagina, chavePagina, ehRara, arteDaConquista, _cachePaginas
} = require('../src/features/conquistas/album');
const { conquistaPorId, conquistasDaCategoria } = require('../src/features/conquistas/catalogo');

const registrosTitulos = () => new Map([
  ['titulos-primeira-gloria', { contador: 1 }],
  ['titulos-bicampeao', { contador: 1 }],
  ['titulos-tricampeao', { contador: 1 }],
  ['titulos-campeao-perfeito-venceu-todas-as-partidas', { contador: 2 }]
]);

test('álbum: página Títulos tem acesas coladas, vazias "conquista não feita" e xN', () => {
  const svg = montarSvgPagina({ nick: 'Ω Alxso', registros: registrosTitulos(), categoriaNumero: 1 });
  assert.match(svg, /ÁLBUM DE CONQUISTAS • Ω ALXSO/);
  assert.match(svg, /Página 1 — Títulos • 4 de 7 nesta página • 4\/192 no álbum/);
  assert.equal((svg.match(/conquista não feita/g) || []).length, 3);
  assert.match(svg, />x2</);
  assert.match(svg, /PRIMEIRA GLÓRIA/);
  assert.match(svg, /TETRACAMPEÃO/);
  // Artes próprias das 7 de Títulos embutidas como data URI.
  for (const def of conquistasDaCategoria(1)) {
    assert.ok(arteDaConquista(def.id)?.startsWith('data:image/jpeg;base64,'), def.id);
  }
});

test('álbum: categoria sem arte usa placeholder e página vazia não quebra', async () => {
  const svg = montarSvgPagina({ nick: 'Alxso', registros: new Map(), categoriaNumero: 16 });
  assert.equal((svg.match(/conquista não feita/g) || []).length, 16);
  const pagina = await montarPaginaAlbum({ nick: 'Alxso', registros: new Map(), categoriaNumero: 16 });
  const meta = await sharp(pagina.buffer).metadata();
  assert.equal(meta.format, 'jpeg');
  assert.equal(meta.width, 1080);
  assert.ok(pagina.buffer.length < 600 * 1024, 'imagem razoável para o Discord');
});

test('álbum: cache por estado — mesma página reaproveita, mudança gera outra', async () => {
  _cachePaginas.clear();
  const a = await montarPaginaAlbum({ nick: 'Cache', registros: registrosTitulos(), categoriaNumero: 1 });
  const b = await montarPaginaAlbum({ nick: 'Cache', registros: registrosTitulos(), categoriaNumero: 1 });
  assert.equal(a.doCache, false);
  assert.equal(b.doCache, true);
  assert.equal(a.chave, b.chave);
  const mudado = registrosTitulos();
  mudado.set('titulos-tetracampeao', { contador: 1 });
  assert.notEqual(
    chavePagina({ nick: 'Cache', registros: mudado, categoriaNumero: 1 }), a.chave
  );
});

test('álbum: rara brilha dourado (degrau alto ou fecho da categoria)', () => {
  assert.equal(ehRara(conquistaPorId('titulos-tricampeao'), 7), true);
  assert.equal(ehRara(conquistaPorId('titulos-primeira-gloria'), 7), false);
  const svg = montarSvgPagina({ nick: 'Alxso', registros: registrosTitulos(), categoriaNumero: 1 });
  assert.match(svg, /stroke="url\(#ouro\)"/);
});

test('álbum: nome longo nunca é cortado nem vaza da figurinha', () => {
  const { CONQUISTAS } = require('../src/features/conquistas/catalogo');
  const todas = new Map(CONQUISTAS.map((c) => [c.id, { contador: 1 }]));
  for (let cat = 1; cat <= 20; cat++) {
    for (const registros of [todas, new Map()]) {
      const svg = montarSvgPagina({ nick: 'Alxso', registros, categoriaNumero: cat });
      const texto = svg.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').toUpperCase();
      for (const def of CONQUISTAS.filter((c) => c.categoriaNumero === cat)) {
        for (const palavra of def.nome.toUpperCase().split(/\s+/)) {
          assert.ok(texto.includes(palavra), `${def.nome} sem "${palavra}"`);
        }
      }
    }
  }
  // O nome mais longo do catálogo aparece inteiro na página 2.
  const svg = montarSvgPagina({ nick: 'Alxso', registros: new Map(), categoriaNumero: 2 });
  assert.match(svg, /EDIÇÕES\)/);
});

test('álbum: selo xN padronizado (x1, x2, x12) e resumo na faixa da página', () => {
  const registros = new Map([
    ['titulos-primeira-gloria', { contador: 1 }],
    ['titulos-campeao-perfeito-venceu-todas-as-partidas', { contador: 12 }]
  ]);
  const svg = montarSvgPagina({
    nick: 'Ω Alxso', registros, categoriaNumero: 1,
    conquistaId: 'titulos-campeao-perfeito-venceu-todas-as-partidas'
  });
  // Selo da repetível acesa mostra o total, inclusive x12 sem cortar.
  assert.match(svg, />x12</);
  assert.match(svg, /x12 no total/);
  // Resumo da conquista tocada dentro da própria página.
  assert.match(svg, /Campeão vencendo todas as partidas, sem empate nem derrota\./);
  assert.match(svg, /Campeão Perfeito \(venceu todas as partidas\)/);
  // Sem seleção, sem faixa; cache distingue seleção.
  const semSelecao = montarSvgPagina({ nick: 'Ω Alxso', registros, categoriaNumero: 1 });
  assert.doesNotMatch(semSelecao, /no total/);
  assert.notEqual(
    chavePagina({ nick: 'A', registros, categoriaNumero: 1, conquistaId: 'x' }),
    chavePagina({ nick: 'A', registros, categoriaNumero: 1 })
  );
});
