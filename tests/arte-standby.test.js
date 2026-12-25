const test = require('node:test');
const assert = require('node:assert/strict');
const svc = require('../src/features/arte/service');
const { buildHub } = require('../src/features/hub/painelHub');
const { aplicarSaida } = require('../src/features/lgpd/service');

function rascunhoBase() {
  return {
    guildId: 'g1', userId: 'u1', estado: 'aguardando-dados',
    respostas: { exibirIdade: null, idadeNaArte: null, fotoEscolha: null, musica: {}, musicaAlternativa: {}, semMusica: false },
    previa: { versao: 0 }, fila: {}, instagram: {}, lembretes: { enviados: 0 },
    createdAt: new Date('2026-12-01T12:00:00-03:00')
  };
}
const perfil = { nick_principal: 'Lil', estado: 'SP', pais: 'Brasil' };

test('rascunho avança passo a passo e cada resposta muda o estado', () => {
  const r = rascunhoBase();
  svc.aplicarResposta(r, { exibirIdade: true, idadeNaArte: 20 });
  assert.equal(r.estado, 'aguardando-foto');
  svc.aplicarResposta(r, { fotoEscolha: 'avatar' });
  assert.equal(r.estado, 'aguardando-arte');
  svc.aplicarResposta(r, { arteEscolhida: 'arte-01' });
  assert.equal(r.estado, 'aguardando-musica');
  svc.aplicarResposta(r, { musica: { nome: 'A', artista: 'B' }, musicaAlternativa: { nome: 'C', artista: 'D' } });
  assert.equal(r.estado, 'aguardando-aprovacao');
  assert.equal(svc.proximoPasso(r), 'previa');
});

test('alternativas: sem foto e sem música fecham o fluxo', () => {
  const r = rascunhoBase();
  svc.aplicarResposta(r, { exibirIdade: false });
  svc.aplicarResposta(r, { fotoEscolha: 'sem-foto', arteEscolhida: 'arte-32' });
  svc.aplicarResposta(r, { semMusica: true });
  assert.equal(svc.proximoPasso(r), 'previa');
  const ok = svc.aprovarPrevia(r, perfil);
  assert.equal(ok.ok, true);
  assert.equal(r.estado, 'aprovada-na-fila');
  assert.equal(r.instagram.musicaTexto, null);
  assert.match(r.instagram.legenda, /Lil agora é Membro Ômega/);
  assert.doesNotMatch(r.instagram.legenda, /anos/);
});

test('pausar não perde o ponto e retomar volta ao mesmo estado', () => {
  const r = rascunhoBase();
  svc.aplicarResposta(r, { exibirIdade: false });
  svc.pausar(r);
  assert.equal(r.estado, 'pausada');
  svc.retomar(r);
  assert.equal(r.estado, 'aguardando-foto');
});

test('prévia versionada: editar após aprovar invalida aprovação e fila', () => {
  const r = rascunhoBase();
  svc.aplicarResposta(r, { exibirIdade: false });
  svc.aplicarResposta(r, { fotoEscolha: 'avatar', arteEscolhida: 'arte-01' });
  svc.aplicarResposta(r, { musica: { nome: 'A', artista: 'B' } });
  svc.aprovarPrevia(r, perfil);
  assert.equal(r.previa.aprovadaVersao, 1);
  svc.aplicarResposta(r, { musica: { nome: 'X', artista: 'Y' } });
  assert.equal(r.estado, 'aguardando-aprovacao');
  assert.equal(r.previa.aprovadaEm, null);
  svc.gerarPrevia(r, perfil);
  assert.equal(r.previa.versao, 2);
});

test('lembretes: no máximo dois, depois stand-by silencioso; pausada nunca', () => {
  const r = rascunhoBase();
  r.ultimaRespostaEm = new Date('2026-12-01T12:00:00-03:00');
  assert.equal(svc.lembreteDevido(r, new Date('2026-12-03T12:00:00-03:00')), false);
  assert.equal(svc.lembreteDevido(r, new Date('2026-12-04T12:00:00-03:00')), true);
  r.lembretes.enviados = 1;
  assert.equal(svc.lembreteDevido(r, new Date('2026-12-10T12:00:00-03:00')), false);
  assert.equal(svc.lembreteDevido(r, new Date('2026-12-11T12:00:00-03:00')), true);
  r.lembretes.enviados = 2;
  assert.equal(svc.lembreteDevido(r, new Date('2027-06-01T12:00:00-03:00')), false);
  r.lembretes.enviados = 0; r.estado = 'pausada';
  assert.equal(svc.lembreteDevido(r, new Date('2027-06-01T12:00:00-03:00')), false);
});

test('fila: posição visível e visão da organização sem dado privado', () => {
  const a = rascunhoBase(); a.userId = 'u1';
  const b = rascunhoBase(); b.userId = 'u2';
  for (const r of [a, b]) {
    svc.aplicarResposta(r, { exibirIdade: true, idadeNaArte: 33 });
    svc.aplicarResposta(r, { fotoEscolha: 'foto', arteEscolhida: 'arte-01' });
    svc.aplicarResposta(r, { musica: { nome: 'Segredo', artista: 'Alguém' } });
  }
  svc.aprovarPrevia(a, perfil, new Date('2026-12-20T12:00:00-03:00'));
  svc.aprovarPrevia(b, perfil, new Date('2026-12-21T12:00:00-03:00'));
  assert.equal(svc.posicaoNaFila(b, [a, b]), 2);
  const visao = svc.visaoOrganizacao([a, b]);
  assert.equal(visao.contagem['aprovada-na-fila'], 2);
  const texto = JSON.stringify(visao);
  assert.doesNotMatch(texto, /Segredo|33|idadeNaArte|fotoEscolha/);
});

test('hub: Meu Perfil e Continuar minha arte, sem "Ficha" visível', () => {
  const hub = buildHub();
  const texto = JSON.stringify(hub);
  assert.match(texto, /Meu Perfil/);
  assert.match(texto, /Continuar minha arte/);
  assert.doesNotMatch(texto, /Minha Ficha/);
  const ids = hub.components.flatMap((row) => row.components.map((c) => c.data.custom_id));
  assert.ok(ids.includes('hub_btn_arte'));
  assert.ok(ids.includes('btn_iniciar_ficha')); // customId legado mantido
});

test('LGPD: saída apaga rascunho de arte; publicada segue a escolha', async () => {
  const chamadas = [];
  const Arte = {
    deleteMany: async (q) => chamadas.push(['delete', q]),
    updateMany: async (q, u) => chamadas.push(['update', q, u])
  };
  const modelos = { Arte, Pessoa: { updateMany: async () => {}, deleteMany: async () => {} },
    Vinculo: { deleteMany: async () => {} }, Perfil: { findOne: () => ({ lean: async () => ({ nick_principal: 'Lil' }) }), deleteMany: async () => {}, updateMany: async () => {} },
    Avaliacao: { deleteMany: async () => {} }, Auditoria: { create: async () => {} } };
  await aplicarSaida({ guildId: 'g1', pessoaId: 'p1', userId: 'u1', escolha: 'apagar-tudo' }, modelos);
  assert.deepEqual(chamadas[0], ['delete', { guildId: 'g1', userId: 'u1' }]);
  chamadas.length = 0;
  await aplicarSaida({ guildId: 'g1', pessoaId: 'p1', userId: 'u1', escolha: 'anonimizar-historico' }, modelos);
  assert.equal(chamadas[0][1].estado.$ne, 'publicada');
  assert.equal(chamadas[1][0], 'update');
});
