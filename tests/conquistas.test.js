const test = require('node:test');
const assert = require('node:assert/strict');

const {
  CONQUISTAS, CATEGORIAS, conquistaPorId, conquistaPorNumero, conquistasDaCategoria
} = require('../src/features/conquistas/catalogo');
const {
  fichaCompleta, anosCompletos, mesesCompletos, titulosOficiaisDoPerfil,
  conquistasDoEvento, metaConquistas, registrarConquista, selosParaConquistas,
  avaliarConquistas
} = require('../src/features/conquistas/motor');
const { buildMuralView } = require('../src/features/conquistas/mural');

test('catálogo: 192 conquistas, 20 categorias, ids únicos e estáveis', () => {
  assert.equal(CONQUISTAS.length, 192);
  assert.equal(CATEGORIAS.length, 20);
  assert.equal(new Set(CONQUISTAS.map((c) => c.id)).size, 192);
  assert.equal(new Set(CONQUISTAS.map((c) => c.numero)).size, 192);
  for (const c of CONQUISTAS) {
    assert.ok(c.nome && c.resumo && c.categoria, `conquista ${c.numero} incompleta`);
    assert.ok(['automatico', 'contador', 'evidencia', 'cargo-data', 'manual'].includes(c.gatilho));
    assert.equal(typeof c.repetivel, 'boolean');
  }
  // Contagens por categoria batem com o catálogo aprovado.
  const esperado = [7, 9, 9, 8, 8, 14, 7, 10, 8, 10, 9, 9, 6, 11, 10, 16, 5, 14, 8, 14];
  CATEGORIAS.forEach((cat, i) => assert.equal(conquistasDaCategoria(cat.numero).length, esperado[i], cat.nome));
  // Fundador Original: manual, única.
  const fundador = conquistaPorNumero(183);
  assert.equal(fundador.gatilho, 'manual');
  assert.equal(fundador.repetivel, false);
  // Repetível de edição soma contador.
  assert.equal(conquistaPorNumero(35).repetivel, true); // Paredão da Edição
  // Nenhum rótulo interno de nível 2–6 no álbum.
  for (const c of CONQUISTAS) {
    assert.ok(!/nível [2-6]\b/.test(`${c.nome} ${c.resumo}`), c.nome);
  }
});

test('fichaCompleta exige os campos centrais da ficha', () => {
  const completa = {
    nomeComum: 'Alex', dataNascimento: '2000-01-01', estado: 'SP', pais: 'Brasil',
    bio: 'oi', claAtual: 'Ômega', nick_principal: 'Alxs', modoFavorito: '2v2',
    controleTipo: 'Toque', input: 'Toque', rankX1: 'Champion', rankX2: 'Champion', picoRank: 'Grand Champion'
  };
  assert.equal(fichaCompleta(completa), true);
  assert.equal(fichaCompleta({ ...completa, bio: '' }), false);
  assert.equal(fichaCompleta(null), false);
});

test('anos/meses completos respeitam aniversário', () => {
  assert.equal(anosCompletos('2024-01-07', new Date('2026-12-20T12:00:00-03:00')), 2);
  assert.equal(anosCompletos('2025-12-21', new Date('2026-12-20T12:00:00-03:00')), 0);
  assert.equal(mesesCompletos('2026-06-20', new Date('2026-12-20T12:00:00-03:00')), 6);
  assert.equal(mesesCompletos('2026-06-21', new Date('2026-12-20T12:00:00-03:00')), 5);
});

test('títulos oficiais vêm do histórico ÔMEGA 1º lugar, sem cair abaixo do legado', () => {
  const perfil = {
    titulos: 1,
    titulosDetalhados: [
      { tipo: 'omega', colocacao: 1 }, { tipo: 'omega', colocacao: 2 },
      { tipo: 'comunidade', colocacao: 1 }, { tipo: 'omega', colocacao: 1 }
    ]
  };
  assert.equal(titulosOficiaisDoPerfil(perfil), 2);
  assert.equal(titulosOficiaisDoPerfil({ titulos: 5, titulosDetalhados: [] }), 5);
});

test('evento perfil acende ficha, escada de títulos/edições e anos de casa', () => {
  const decisoes = conquistasDoEvento({
    tipo: 'perfil',
    agora: '2026-12-20T12:00:00-03:00',
    perfil: {
      nomeComum: 'Alex', dataNascimento: '2000-01-01', estado: 'SP', pais: 'Brasil',
      bio: 'oi', claAtual: 'Ômega', nick_principal: 'Alxs', modoFavorito: '2v2',
      controleTipo: 'Toque', input: 'Toque', rankX1: 'Champion', rankX2: 'Champion',
      picoRank: 'Grand Champion', titulos: 3, edicoes: 10, dataEntradaOmega: '2024-01-07'
    }
  }).map((d) => d.conquistaId);
  for (const numero of [186, 1, 2, 3, 8, 9, 10, 14, 15, 185]) {
    assert.ok(decisoes.includes(conquistaPorNumero(numero).id), `faltou ${numero}`);
  }
  assert.ok(!decisoes.includes(conquistaPorNumero(4).id)); // Tetracampeão ainda não
  assert.ok(!decisoes.includes(conquistaPorNumero(11).id)); // 15 Edições ainda não
});

test('booster, LFG e calls acendem nos limiares', () => {
  const ids = (evento) => conquistasDoEvento(evento).map((d) => d.conquistaId);
  assert.deepEqual(ids({ tipo: 'booster', premiumSince: null }), []);
  assert.ok(ids({ tipo: 'booster', premiumSince: '2026-12-01', agora: '2026-12-20' })
    .includes(conquistaPorNumero(179).id));
  assert.ok(!ids({ tipo: 'booster', premiumSince: '2026-12-01', agora: '2026-12-20' })
    .includes(conquistaPorNumero(180).id));
  assert.ok(ids({ tipo: 'booster', premiumSince: '2026-01-01', agora: '2026-12-20' })
    .includes(conquistaPorNumero(180).id));
  assert.deepEqual(ids({ tipo: 'lfg_chamada', total: 9 }), []);
  assert.ok(ids({ tipo: 'lfg_chamada', total: 10 }).includes(conquistaPorNumero(168).id));
  assert.ok(ids({ tipo: 'call_criada', total: 10 }).includes(conquistaPorNumero(167).id));
  const atendido = ids({ tipo: 'lfg_atendido', total: 10 });
  assert.ok(atendido.includes(conquistaPorNumero(169).id));
  assert.ok(atendido.includes(conquistaPorNumero(170).id));
});

test('meta-conquistas: 25 acesas e categoria completa', () => {
  const vinteCinco = CONQUISTAS.slice(0, 25).map((c) => c.id);
  const meta = metaConquistas(vinteCinco).map((d) => d.conquistaId);
  assert.ok(meta.includes(conquistaPorNumero(189).id));
  assert.ok(!meta.includes(conquistaPorNumero(190).id));
  const categoriaToda = conquistasDaCategoria(17).map((c) => c.id);
  assert.ok(metaConquistas(categoriaToda).map((d) => d.conquistaId)
    .includes(conquistaPorNumero(192).id));
  assert.deepEqual(metaConquistas([]), []);
});

test('selos legados casam por id ou nome e ignoram o resto', () => {
  const ids = selosParaConquistas(['Fundador Original', conquistaPorNumero(179).id, 'selo-inventado']);
  assert.deepEqual(ids, [conquistaPorNumero(183).id, conquistaPorNumero(179).id]);
});

// Modelo falso em memória, no formato que o motor usa.
function modelosFalsos() {
  const docs = new Map();
  const chave = (f) => `${f.guildId}|${f.userId}|${f.conquistaId}`;
  const ConquistaMembro = {
    findOne: (f) => ({ lean: async () => docs.get(chave(f)) || null }),
    create: async (doc) => { docs.set(chave(doc), { ...doc }); return docs.get(chave(doc)); },
    findOneAndUpdate: async (f, update) => {
      const atual = docs.get(chave(f));
      if (update.$inc?.contador) atual.contador += update.$inc.contador;
      Object.assign(atual, update.$set || {});
      return atual;
    },
    find: (f) => ({
      lean: async () => [...docs.values()].filter((d) => d.guildId === f.guildId && d.userId === f.userId)
    })
  };
  return { modelos: { ConquistaMembro, ContadorMembro: {} }, docs };
}

test('registrarConquista: única não duplica, repetível soma', async () => {
  const { modelos } = modelosFalsos();
  const unica = conquistaPorNumero(183).id;
  await registrarConquista({ guildId: 'g', userId: 'u', conquistaId: unica }, modelos);
  const deNovo = await registrarConquista({ guildId: 'g', userId: 'u', conquistaId: unica }, modelos);
  assert.equal(deNovo.contador, 1);

  const repetivel = conquistaPorNumero(35).id; // Paredão da Edição
  await registrarConquista({ guildId: 'g', userId: 'u', conquistaId: repetivel }, modelos);
  const somada = await registrarConquista({ guildId: 'g', userId: 'u', conquistaId: repetivel }, modelos);
  assert.equal(somada.contador, 2);

  assert.equal(await registrarConquista({ guildId: 'g', userId: 'u', conquistaId: 'nao-existe' }, modelos), null);
});

test('avaliarConquistas grava e reavalia meta sem duplicar', async () => {
  const { modelos, docs } = modelosFalsos();
  const evento = { tipo: 'perfil', perfil: { titulos: 1, edicoes: 1 } };
  const primeira = await avaliarConquistas('g', 'u', evento, modelos);
  assert.ok(primeira.includes(conquistaPorNumero(1).id));
  assert.ok(primeira.includes(conquistaPorNumero(8).id));
  await avaliarConquistas('g', 'u', evento, modelos);
  assert.equal(docs.size, 2);
});

test('álbum: texto lista cumpridas com resumo e faltantes, sem botões de conquista', () => {
  const registros = new Map([
    [conquistaPorNumero(1).id, { contador: 1, primeiraVezEm: new Date('2026-12-20') }],
    [conquistaPorNumero(6).id, { contador: 3, primeiraVezEm: new Date('2026-12-20') }]
  ]);
  const view = buildMuralView({ targetId: '123', nick: 'Alxs', registros, categoriaNumero: 1 });
  const embed = view.embeds[0].data;
  assert.match(embed.title, /ÁLBUM DE CONQUISTAS • ALXS/);
  assert.match(embed.description, /2 de 192 conquistas acesas/);
  assert.match(embed.description, /\*\*✨ Já cumpridas nesta página \(2\)\*\*/);
  assert.match(embed.description, /✨ \*\*Primeira Glória\*\* — Seu primeiro título/);
  assert.match(embed.description, /✨ \*\*Campeão Invicto[^*]*\*\* \*\*x3\*\* — Campeão sem perder/);
  assert.match(embed.description, /\*\*🔒 Ainda faltam \(5\)\*\*/);
  assert.match(embed.description, /🔒 Bicampeão — Dois títulos/);
  assert.equal(embed.fields, undefined); // sem campo de resumo clicável
  // Só o seletor de categoria: nenhum botão de conquista.
  const json = view.components.map((r) => r.toJSON());
  assert.equal(json.length, 1);
  assert.equal(json[0].components.length, 1);
  assert.equal(json[0].components[0].options.length, 20);
  assert.ok(json.every((r) => r.components.every((c) => c.type !== 2)));
});

test('álbum: maior categoria (16) tudo aceso e tudo apagado dentro dos limites', () => {
  const { CONQUISTAS, conquistasDaCategoria } = require('../src/features/conquistas/catalogo');
  for (let cat = 1; cat <= 20; cat++) {
    for (const registros of [
      new Map(CONQUISTAS.map((c) => [c.id, { contador: 12 }])),
      new Map()
    ]) {
      const view = buildMuralView({ targetId: '123', nick: 'Alxs', registros, categoriaNumero: cat });
      const embed = view.embeds[0].data;
      assert.ok(embed.description.length <= 4096, `categoria ${cat}: ${embed.description.length}`);
      const total = embed.title.length + embed.description.length + (embed.footer?.text.length || 0);
      assert.ok(total <= 6000, `categoria ${cat} total ${total}`);
    }
  }
  const todas = new Map(conquistasDaCategoria(16).map((c) => [c.id, { contador: 2 }]));
  const view = buildMuralView({ targetId: '123', nick: 'Alxs', registros: todas, categoriaNumero: 16 });
  assert.match(view.embeds[0].data.description, /Já cumpridas nesta página \(16\)/);
  assert.match(view.embeds[0].data.description, /Ainda faltam \(0\)/);
  assert.match(view.embeds[0].data.description, /Página completa/);
  for (const def of conquistasDaCategoria(16)) {
    assert.ok(view.embeds[0].data.description.includes(def.nome), def.nome);
    assert.ok(view.embeds[0].data.description.includes(def.resumo), def.id);
  }
});

test('álbum: trocar de categoria atualiza o texto da página', () => {
  const registros = new Map([[conquistaPorNumero(1).id, { contador: 1 }]]);
  const titulos = buildMuralView({ targetId: '123', nick: 'Alxs', registros, categoriaNumero: 1 });
  const outra = buildMuralView({ targetId: '123', nick: 'Alxs', registros, categoriaNumero: 2 });
  assert.match(titulos.embeds[0].data.description, /1\. Títulos/);
  assert.match(titulos.embeds[0].data.description, /Primeira Glória/);
  assert.doesNotMatch(outra.embeds[0].data.description, /Primeira Glória/);
  const select = outra.components[0].toJSON().components[0];
  assert.equal(select.options.find((o) => o.default).value, '2');
});

test('comando /conquista existe com conceder/revogar e autocomplete', async () => {
  const comando = require('../src/bot/commands/conquista');
  const json = comando.data.toJSON();
  assert.equal(json.name, 'conquista');
  assert.deepEqual(json.options.map((o) => o.name), ['conceder', 'revogar']);
  let opcoes = null;
  await comando.autocomplete({
    options: { getFocused: () => 'paredão' },
    respond: async (o) => { opcoes = o; }
  });
  assert.ok(opcoes.length >= 1 && opcoes.length <= 25);
  assert.ok(opcoes.every((o) => conquistaPorId(o.value)));
});


test('álbum: membro nunca vê "Mural" (aba, tela, catálogo e comando)', () => {
  const { buildNavegacaoNichosPerfil } = require('../src/features/perfil/embeds');
  const botoes = buildNavegacaoNichosPerfil('123', 'mural')
    .flatMap((r) => r.toJSON().components);
  const aba = botoes.find((b) => b.custom_id === 'btn_aba_perfil_mural_123');
  assert.equal(aba.label, '🏆 Álbum de Conquistas');

  const view = buildMuralView({ targetId: '123', nick: 'Alxs', registros: new Map(), categoriaNumero: 1 });
  const embed = view.embeds[0].data;
  assert.doesNotMatch(`${embed.title} ${embed.description} ${embed.footer.text}`, /mural/i);
  const select = view.components[0].toJSON().components[0];
  assert.equal(select.placeholder, '🏆 Escolha a categoria do álbum');

  for (const c of CONQUISTAS) {
    assert.doesNotMatch(`${c.nome} ${c.resumo} ${c.categoria}`, /mural/i, c.nome);
  }

  const comando = require('../src/bot/commands/conquista');
  assert.doesNotMatch(JSON.stringify(comando.data.toJSON()), /mural/i);
});
