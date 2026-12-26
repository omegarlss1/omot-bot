// Clique "Continuar minha arte" ponta a ponta (bug 25/12/2026: "sua
// interação falhou"). Handler defere antes de banco/render para nunca
// estourar a janela de ~3s do Discord, com e sem rascunho.
const test = require('node:test');
const assert = require('node:assert/strict');
const ArteMembro = require('../src/db/models/arteMembro');
const PerfilMembro = require('../src/db/models/perfilMembro');
const { onAbrirArte, register } = require('../src/features/arte/interactions');
const { InteractionRegistry } = require('../src/interactions/registry');

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

function interacaoHub(ordem) {
  return {
    guildId: 'g1', customId: 'hub_btn_arte',
    user: { id: 'u1', displayAvatarURL: () => 'https://cdn.exemplo/avatar.png' },
    message: { flags: { bitfield: 0 } }, // hub público
    deferred: false, replied: false, ephemeral: null,
    isButton: () => true,
    deferReply: async function (opts) { ordem.push('defer'); this.deferred = true; this.ephemeral = opts?.flags === 64; },
    deferUpdate: async function () { ordem.push('deferUpdate'); this.deferred = true; },
    editReply: async (p) => { ordem.push('editReply'); return p; },
    reply: async (p) => { ordem.push('reply'); return p; }
  };
}

function mockBanco({ rascunho, atrasoMs = 50 }) {
  let atual = rascunho;
  ArteMembro.findOne = async () => { await espera(atrasoMs); return atual; };
  ArteMembro.create = async (d) => {
    await espera(atrasoMs);
    atual = { ...d, respostas: { exibirIdade: null }, previa: {}, save: async () => {} };
    return atual;
  };
  PerfilMembro.findOne = () => ({ lean: async () => ({ nick_principal: 'ALXSO', idade: 25, estado: 'SP', pais: 'Brasil' }) });
  return () => atual;
}

test('clique sem rascunho: defere antes do banco lento e abre a tela de dados', async () => {
  const ordem = [];
  const get = mockBanco({ rascunho: null });
  const i = interacaoHub(ordem);
  await onAbrirArte(i);
  assert.equal(ordem[0], 'defer');
  assert.equal(ordem.at(-1), 'editReply');
  assert.equal(get().estado, 'aguardando-dados');
});

test('clique com rascunho na galeria: defere antes do render e entrega prévia', async () => {
  const ordem = [];
  mockBanco({
    rascunho: {
      guildId: 'g1', userId: 'u1', estado: 'aguardando-arte',
      respostas: { exibirIdade: false, fotoEscolha: 'sem-foto' }, previa: {}, save: async () => {}
    }
  });
  const i = interacaoHub(ordem);
  let payload;
  i.editReply = async (p) => { ordem.push('editReply'); payload = p; };
  await onAbrirArte(i);
  assert.equal(ordem[0], 'defer');
  assert.match(payload.content, /Galeria de artes/);
  assert.equal(payload.files.length, 1);
});

test('roteador despacha hub_btn_arte e botão da tela efêmera usa deferUpdate', async () => {
  const ordem = [];
  mockBanco({
    rascunho: {
      guildId: 'g1', userId: 'u1', estado: 'aguardando-dados',
      respostas: { exibirIdade: null }, previa: {}, save: async () => {}
    }
  });
  const registry = new InteractionRegistry();
  register(registry);
  const i = interacaoHub(ordem);
  i.customId = 'arte_idade_nao';
  i.message = { flags: { bitfield: 64 } }; // tela efêmera da arte
  const handled = await registry.dispatch(i);
  assert.equal(handled, true);
  assert.equal(ordem[0], 'deferUpdate');
  assert.equal(ordem.at(-1), 'editReply');
});

test('banco falhando depois do defer: tela honesta com tentar de novo, sem lançar', async () => {
  const ordem = [];
  ArteMembro.findOne = async () => { throw new Error('mongo fora'); };
  const i = interacaoHub(ordem);
  let payload;
  i.editReply = async (p) => { ordem.push('editReply'); payload = p; };
  await onAbrirArte(i); // não lança
  assert.equal(ordem[0], 'defer');
  assert.match(payload.content, /Tentar de novo/);
  const { ultimoErroInteracao } = require('../src/features/hub/efemero');
  assert.equal(ultimoErroInteracao().customId, 'hub_btn_arte');
  assert.match(ultimoErroInteracao().message, /mongo fora/);
  assert.equal(ultimoErroInteracao().userId, undefined);
});

test('defer falhando fica registrado no diagnóstico, não engolido calado', async () => {
  const { deferirPainelMutavel, ultimoErroInteracao } = require('../src/features/hub/efemero');
  const i = {
    customId: 'hub_btn_arte', deferred: false, replied: false,
    message: { flags: { bitfield: 0 } },
    deferReply: async () => { const e = new Error('Unknown interaction'); e.code = 10062; throw e; }
  };
  assert.equal(await deferirPainelMutavel(i), false);
  assert.equal(ultimoErroInteracao().etapa, 'defer');
  assert.equal(ultimoErroInteracao().code, 10062);
});

test('defer pendurado: timeout registra etapa e libera o fluxo (bug 18h22)', async () => {
  const { deferirPainelMutavel, ultimoErroInteracao } = require('../src/features/hub/efemero');
  const i = {
    customId: 'hub_btn_arte', deferred: false, replied: false,
    message: { flags: { bitfield: 0 } },
    deferReply: () => new Promise(() => {}) // nunca resolve
  };
  assert.equal(await deferirPainelMutavel(i, 50), false);
  assert.equal(ultimoErroInteracao().etapa, 'defer-timeout');
  assert.equal(ultimoErroInteracao().code, 'DEFER_TIMEOUT');
});

test('banco pendurado no clique: tela honesta + diagnóstico, sem infinito', async () => {
  const { _definirTimeoutsParaTeste } = require('../src/features/arte/interactions');
  _definirTimeoutsParaTeste({ banco: 50, abrir: 500, resposta: 200 });
  const ordem = [];
  ArteMembro.findOne = () => new Promise(() => {}); // Mongo pendurado
  const i = interacaoHub(ordem);
  let payload;
  i.editReply = async (p) => { ordem.push('editReply'); payload = p; };
  await onAbrirArte(i);
  assert.equal(ordem[0], 'defer');
  assert.match(payload.content, /Tentar de novo/);
  const { ultimoErroInteracao } = require('../src/features/hub/efemero');
  assert.match(ultimoErroInteracao().message, /demorou mais de/);
  _definirTimeoutsParaTeste({ banco: 6000, abrir: 15000, resposta: 10000 });
});

test('perfil pendurado não trava a abertura (dados do membro com perfil)', async () => {
  const { _definirTimeoutsParaTeste } = require('../src/features/arte/interactions');
  _definirTimeoutsParaTeste({ banco: 50, abrir: 2000, resposta: 500 });
  const ordem = [];
  mockBanco({
    rascunho: {
      guildId: 'g1', userId: 'u1', estado: 'aguardando-dados',
      respostas: { exibirIdade: null }, previa: {}, save: async () => {}
    }
  });
  PerfilMembro.findOne = () => ({ lean: () => new Promise(() => {}) });
  const i = interacaoHub(ordem);
  let payload;
  i.editReply = async (p) => { ordem.push('editReply'); payload = p; };
  await onAbrirArte(i);
  assert.match(payload.content, /Minha arte de membro/);
  _definirTimeoutsParaTeste({ banco: 6000, abrir: 15000, resposta: 10000 });
});

test('idade sim com documento Mongoose real: salva e abre a tela de foto (bug 25/12 18h58)', async () => {
  // Regressão: aplicarResposta reatribuía `respostas` espalhado e o
  // Mongoose perdia fotoAjuste — save quebrava com Cast to Object
  // failed for value "undefined". Documento real + validate no lugar
  // do save prova o caminho idade -> salvar -> próxima tela.
  const ordem = [];
  const doc = new ArteMembro({ guildId: 'g1', userId: 'u1', estado: 'aguardando-dados' });
  let salvou = false;
  doc.save = async function () { await this.validate(); salvou = true; return this; };
  ArteMembro.findOne = async () => doc;
  PerfilMembro.findOne = () => ({ lean: async () => ({ nick_principal: 'ALXSO', idade: 25, estado: 'SP', pais: 'Brasil' }) });
  const registry = new InteractionRegistry();
  register(registry);
  const i = interacaoHub(ordem);
  i.customId = 'arte_idade_sim';
  i.message = { flags: { bitfield: 64 } }; // tela efêmera da arte
  let payload;
  i.editReply = async (p) => { ordem.push('editReply'); payload = p; };
  assert.equal(await registry.dispatch(i), true);
  assert.equal(salvou, true);
  assert.equal(doc.respostas.exibirIdade, true);
  assert.equal(doc.respostas.idadeNaArte, 25);
  assert.deepEqual(
    { zoom: doc.respostas.fotoAjuste.zoom, x: doc.respostas.fotoAjuste.x, y: doc.respostas.fotoAjuste.y },
    { zoom: 1, x: 0, y: 0 });
  assert.equal(doc.estado, 'aguardando-foto');
  assert.match(payload.content, /Como sua imagem entra na arte/);
});
