const test = require('node:test');
const assert = require('node:assert/strict');
process.env.TOKEN ||= 't'; process.env.MONGODB_URI ||= 'mongodb://x';
process.env.CLIENT_ID ||= 'c'; process.env.GUILD_ID ||= 'g';

const { CATEGORIAS, categoriaPorId, LIMIARES, PRAZOS_DIAS } = require('../src/features/denuncias/categorias');
const {
  denunciaAtiva, hashDenunciante, registrarDenuncia, contagemDenuncias,
  prioridadeDenuncia, prazoLimitacaoDias, ehReincidencia, podeDesbloquear,
  anonimizarTexto, chaveAlvo
} = require('../src/features/denuncias/service');
const {
  resolverCanalDirecao, montarAlerta, canalEhPrivado
} = require('../src/features/denuncias/canalDirecao');

const SEGREDO_TESTE = 'segredo-de-teste-com-mais-de-16-chars';

function modeloFake() {
  const docs = [];
  const casa = (doc, filtro) => Object.entries(filtro).every(([chave, valor]) => {
    if (valor && typeof valor === 'object' && '$gte' in valor) {
      return new Date(doc[chave]).getTime() >= new Date(valor.$gte).getTime();
    }
    return String(doc[chave]) === String(valor);
  });
  return {
    docs,
    findOne: (filtro) => ({
      lean: async () => docs.find((d) => casa(d, filtro)) || null
    }),
    create: async (dados) => {
      const doc = { ...dados, _id: `d${docs.length + 1}`, createdAt: new Date() };
      docs.push(doc);
      return doc;
    }
  };
}

const base = {
  guildId: 'guild-1',
  denuncianteId: 'pessoa-que-denuncia',
  alvoUserId: 'alvo-1',
  alvoNick: 'NickAlvo',
  categoriaId: 'ofensa',
  texto: 'Ofendeu o duo a partida inteira mesmo pedindo para parar.'
};

test('categorias em linguagem simples com severidades do desenho', () => {
  const rotulos = CATEGORIAS.map((c) => c.rotulo);
  assert.ok(rotulos.includes('Se coloca acima dos outros'));
  assert.ok(rotulos.includes('Várias pessoas contra uma'));
  assert.ok(rotulos.includes('Ameaça, perseguição ou exposição de dados'));
  assert.equal(categoriaPorId('se-coloca-acima').severidade, 'leve');
  assert.equal(categoriaPorId('varias-contra-uma').severidade, 'media');
  assert.equal(categoriaPorId('varias-contra-uma').revisaoRapida, true);
  assert.equal(categoriaPorId('ameaca-perseguicao-dados').severidade, 'grave');
  assert.deepEqual(LIMIARES, { grave: 4, media: 6, leve: 8 });
  assert.deepEqual(PRAZOS_DIAS, { leve: 7, media: 14, grave: 30 });
});

test('sem segredo a denúncia fica desligada e nada é gravado', async () => {
  assert.equal(denunciaAtiva({}), false);
  assert.equal(denunciaAtiva({ DENUNCIA_SEGREDO_HASH: 'curto' }), false);
  assert.equal(denunciaAtiva({ DENUNCIA_SEGREDO_HASH: SEGREDO_TESTE }), true);
  const modelo = modeloFake();
  const r = await registrarDenuncia(base, { modelo, segredo: null });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'DENUNCIA_DESLIGADA');
  assert.equal(modelo.docs.length, 0);
});

test('denunciante só existe como hash: ID puro não aparece no registro', async () => {
  const modelo = modeloFake();
  const r = await registrarDenuncia(base, { modelo, segredo: SEGREDO_TESTE });
  assert.equal(r.ok, true);
  const gravado = JSON.stringify(modelo.docs[0]);
  assert.ok(!gravado.includes('pessoa-que-denuncia'));
  assert.match(modelo.docs[0].denuncianteHash, /^[a-f0-9]{64}$/);
  assert.equal(
    modelo.docs[0].denuncianteHash,
    hashDenunciante({ guildId: 'guild-1', identidade: 'pessoa-que-denuncia' }, SEGREDO_TESTE)
  );
  // Hash muda com o segredo: sem o segredo não dá para reverter/correlacionar.
  assert.notEqual(
    hashDenunciante({ guildId: 'guild-1', identidade: 'pessoa-que-denuncia' }, SEGREDO_TESTE),
    hashDenunciante({ guildId: 'guild-1', identidade: 'pessoa-que-denuncia' }, 'outro-segredo-bem-longo-aqui')
  );
});

test('1 denúncia ativa por par e texto idêntico bloqueado', async () => {
  const modelo = modeloFake();
  assert.equal((await registrarDenuncia(base, { modelo, segredo: SEGREDO_TESTE })).ok, true);
  const repetida = await registrarDenuncia(
    { ...base, texto: 'Outro relato diferente sobre a mesma pessoa aqui.' },
    { modelo, segredo: SEGREDO_TESTE }
  );
  assert.equal(repetida.codigo, 'JA_DENUNCIOU');
  const copia = await registrarDenuncia(
    { ...base, denuncianteId: 'outra-pessoa' },
    { modelo, segredo: SEGREDO_TESTE }
  );
  assert.equal(copia.codigo, 'TEXTO_IDENTICO');
  const legitima = await registrarDenuncia(
    { ...base, denuncianteId: 'outra-pessoa', texto: 'Vi ele xingando o iniciante no grupo ontem.' },
    { modelo, segredo: SEGREDO_TESTE }
  );
  assert.equal(legitima.ok, true);
  assert.equal(modelo.docs.length, 2);
});

test('contagem por pessoas diferentes em 90 dias respeita limiares 4/6/8', () => {
  const agora = new Date('2026-12-20T12:00:00Z');
  const mk = (hash, severidade, diasAtras = 1, status = 'ativa') => ({
    denuncianteHash: hash, severidade, categoria: 'ofensa', status,
    createdAt: new Date(agora.getTime() - diasAtras * 86400000)
  });
  const denuncias = [
    mk('h1', 'grave'), mk('h2', 'grave'), mk('h3', 'grave'), mk('h3', 'grave'),
    mk('h4', 'grave', 91), // fora da janela
    mk('h5', 'leve'), mk('h6', 'leve', 1, 'arquivada')
  ];
  const c = contagemDenuncias(denuncias, agora);
  assert.equal(c.severidades.grave.pessoas, 3);
  assert.equal(c.severidades.grave.fechouLimiar, false);
  assert.equal(c.severidades.leve.pessoas, 1);
  const fechou = contagemDenuncias([...denuncias, mk('h7', 'grave')], agora);
  assert.equal(fechou.severidades.grave.pessoas, 4);
  assert.equal(fechou.severidades.grave.fechouLimiar, true);
});

test('prioridade: risco agora e grave são urgentes; manada é revisão rápida', () => {
  assert.equal(prioridadeDenuncia({ categoria: categoriaPorId('ofensa'), riscoAgora: true }), 'urgente');
  assert.equal(prioridadeDenuncia({ categoria: categoriaPorId('preconceito'), riscoAgora: false }), 'urgente');
  assert.equal(prioridadeDenuncia({ categoria: categoriaPorId('varias-contra-uma'), riscoAgora: false }), 'revisao-rapida');
  assert.equal(prioridadeDenuncia({ categoria: categoriaPorId('ofensa'), riscoAgora: false }), 'fila');
});

test('prazos de limitação e reincidência dobrando em 180 dias', () => {
  assert.equal(prazoLimitacaoDias('leve'), 7);
  assert.equal(prazoLimitacaoDias('media'), 14);
  assert.equal(prazoLimitacaoDias('grave'), 30);
  assert.equal(prazoLimitacaoDias('media', true), 28);
  const agora = new Date('2026-12-20T12:00:00Z');
  assert.equal(ehReincidencia([{ fimEm: new Date('2026-11-01T12:00:00Z') }], agora), true);
  assert.equal(ehReincidencia([{ fimEm: new Date('2026-01-01T12:00:00Z') }], agora), false);
  assert.equal(ehReincidencia([], agora), false);
});

test('desbloqueio exige prazo cumprido + ação restaurativa registrada', () => {
  const agora = new Date('2026-12-20T12:00:00Z');
  const ativa = { status: 'ativa', fimEm: new Date('2026-12-19T12:00:00Z'), restaurativa: { em: new Date() } };
  assert.equal(podeDesbloquear(ativa, agora).ok, true);
  assert.equal(podeDesbloquear({ ...ativa, restaurativa: {} }, agora).ok, false);
  assert.equal(podeDesbloquear({ ...ativa, fimEm: new Date('2026-12-25T12:00:00Z') }, agora).ok, false);
});

test('texto anonimizado tira menções e chave do alvo agrupa por nick', () => {
  assert.equal(anonimizarTexto('ele chamou <@123> e @everyone de lixo'), 'ele chamou [menção] e [menção] de lixo');
  assert.equal(chaveAlvo({ alvoNick: 'Nick Alvo!' }), 'nick:nickalvo');
  assert.equal(chaveAlvo({ alvoUserId: '42', alvoNick: 'x' }), 'user:42');
});

function guildFake(canais) {
  return {
    id: 'guild-1',
    roles: { everyone: { id: 'guild-1' } },
    channels: {
      cache: new Map(canais.map((c) => [c.id, c])),
      fetch: async () => null
    }
  };
}
const canalFake = ({ id, name, privado }) => ({
  id, name,
  isTextBased: () => true,
  send: async () => {},
  permissionsFor: () => ({ has: () => !privado })
});

test('canal da direção: resolve por nome só se privado; público nunca recebe alerta', async () => {
  const privado = canalFake({ id: 'c1', name: 'bastidores-direcao', privado: true });
  const r1 = await resolverCanalDirecao(guildFake([privado]), {});
  assert.equal(r1.canal.id, 'c1');

  const publico = canalFake({ id: 'c2', name: 'bastidores-direcao', privado: false });
  const r2 = await resolverCanalDirecao(guildFake([publico]), {});
  assert.equal(r2.canal, null);
  assert.equal(r2.motivo, 'canal-nao-privado');

  const r3 = await resolverCanalDirecao(guildFake([]), {});
  assert.equal(r3.canal, null);
  assert.equal(r3.motivo, 'nao-configurado');

  const porEnv = await resolverCanalDirecao(guildFake([privado]), { CANAL_DIRECAO_ID: 'c1' });
  assert.equal(porEnv.canal.id, 'c1');
  assert.equal(canalEhPrivado(guildFake([privado]), privado), true);
});

test('alerta à direção nunca mostra denunciante nem hash', () => {
  const alerta = montarAlerta({
    categoria: 'varias-contra-uma', severidade: 'media',
    alvoNick: 'NickAlvo', alvoUserId: 'alvo-1',
    texto: 'O grupo pesando nele de novo <@999>.',
    riscoAgora: false,
    denuncianteHash: 'hash-que-nao-pode-aparecer'
  }, { severidades: { media: { pessoas: 2, limiar: 6, fechouLimiar: false } } });
  assert.match(alerta, /revisão rápida/);
  assert.match(alerta, /2\/6/);
  assert.ok(!alerta.includes('hash-que-nao-pode-aparecer'));
  assert.ok(!alerta.includes('<@999>'));
  assert.match(alerta, /anônimo de verdade/);
});
