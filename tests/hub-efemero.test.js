const test = require('node:test');
const assert = require('node:assert/strict');
process.env.TOKEN ||= 't'; process.env.MONGODB_URI ||= 'mongodb://x';
process.env.CLIENT_ID ||= 'c'; process.env.GUILD_ID ||= 'g';
for (const k of ['CARGO_RLSIDESWIPE_ID','CARGO_JOGOSDIVERSOS_ID','CARGO_ORGANIZADORCAMPS_ID','CARGO_BRONZE_ID','CARGO_PRATA_ID','CARGO_OURO_ID','CARGO_PLATINA_ID','CARGO_DIAMANTE_ID','CARGO_CHAMPION_ID','CARGO_GRAND_CHAMPION_ID','CARGO_OMEGA_CHAMPION_ID']) process.env[k] ||= '1';

// Sem Mongo nos testes: modelos viram stubs (mesma referência que os módulos usam).
function query(resultado) {
  return {
    lean: async () => resultado,
    select: () => query(resultado),
    then: (res, rej) => Promise.resolve(resultado).then(res, rej)
  };
}
const PerfilMembro = require('../src/db/models/perfilMembro');
PerfilMembro.findOne = () => query(null);
const AvaliacaoPerfil = require('../src/db/models/avaliacaoPerfil');
AvaliacaoPerfil.findOne = () => query(null);
const PainelVivo = require('../src/db/models/painelVivo');
PainelVivo.findOne = async () => null;
PainelVivo.findOneAndUpdate = async () => ({});

const { responderEfemero, mensagemEhEfemera } = require('../src/features/hub/efemero');
const { obterMensagemFuncionalidade } = require('../src/features/hub/mensagem');
const perfil = require('../src/features/perfil/interactions');
const avaliacao = require('../src/features/avaliacao/interactions');
const hub = require('../src/features/hub/interactions');
const { InteractionRegistry } = require('../src/interactions/registry');

// Mock de interação registrando tudo que poderia vazar para o canal público.
function mockInteraction({ tipo = 'button', messageFlags = 0, customId = 'btn_iniciar_ficha', values = [], fields = {} } = {}) {
  const calls = { reply: [], update: [], editReply: [], followUp: [], deferUpdate: [], deferReply: [], channelSend: [], messageEdit: [], showModal: [] };
  const interaction = {
    customId,
    values,
    user: { id: 'u1', username: 'Alex' },
    guildId: 'g1',
    guild: { id: 'g1', members: { fetch: async () => null } },
    member: { displayName: 'Alex', permissions: { has: () => false }, roles: { cache: [] } },
    channelId: 'c1',
    channel: {
      id: 'c1',
      send: async (payload) => { calls.channelSend.push(payload); return { id: 'publica1' }; },
      messages: { fetch: async () => null }
    },
    message: messageFlags === null ? undefined : {
      id: 'm1',
      flags: messageFlags,
      edit: async (payload) => { calls.messageEdit.push(payload); }
    },
    fields: { getTextInputValue: (id) => fields[id] ?? '' },
    deferred: false,
    replied: false,
    ephemeral: null,
    isButton: () => tipo === 'button',
    isStringSelectMenu: () => tipo === 'select',
    isUserSelectMenu: () => tipo === 'userSelect',
    isAnySelectMenu: () => tipo === 'select' || tipo === 'userSelect',
    isModalSubmit: () => tipo === 'modal',
    isChatInputCommand: () => tipo === 'slash',
    reply: async (payload) => { calls.reply.push(payload); interaction.replied = true; },
    update: async (payload) => { calls.update.push(payload); interaction.replied = true; },
    editReply: async (payload) => { calls.editReply.push(payload); },
    followUp: async (payload) => { calls.followUp.push(payload); },
    deferUpdate: async () => { calls.deferUpdate.push(1); interaction.deferred = true; },
    deferReply: async (payload) => { calls.deferReply.push(payload); interaction.deferred = true; interaction.ephemeral = payload?.flags === 64; },
    deleteReply: async () => {},
    showModal: async (modal) => { calls.showModal.push(modal); }
  };
  return { interaction, calls };
}

function assertNaoVazou(calls) {
  assert.equal(calls.channelSend.length, 0, 'não pode criar mensagem pública (channel.send)');
  assert.equal(calls.messageEdit.length, 0, 'não pode editar mensagem pública compartilhada');
  assert.equal(calls.deferUpdate.length, 0, 'não pode deferUpdate em painel público');
}

test('(a) clique público em Minha Ficha responde efêmero e não cria mensagem pública', async () => {
  const { interaction, calls } = mockInteraction({ messageFlags: 0 });
  const legado = { id: 'func1', edit: async () => { calls.messageEdit.push(1); } };
  await perfil.onIniciarFicha(interaction, legado); // 2º parâmetro legado é ignorado
  assert.equal(calls.showModal.length, 1, 'sem perfil abre o formulário da etapa 1 direto');
  assert.equal(calls.reply.length, 0);
  assert.equal(calls.update.length, 0);
  assertNaoVazou(calls);
});

test('(a2) /ficha (slash, sem mensagem) sem perfil abre formulário direto', async () => {
  const { interaction, calls } = mockInteraction({ tipo: 'slash', messageFlags: null, customId: undefined });
  await perfil.onIniciarFicha(interaction);
  assert.equal(calls.showModal.length, 1);
  assertNaoVazou(calls);
});

test('(b) interação em mensagem efêmera atualiza a própria mensagem (update)', async () => {
  const { interaction, calls } = mockInteraction({ tipo: 'select', messageFlags: 64, customId: 'select_ficha_input', values: ['Touch'] });
  await perfil.onSelectFichaOpcao(interaction);
  assert.equal(calls.update.length, 1);
  assert.equal(calls.update[0].flags, undefined);
  assert.equal(calls.reply.length, 0);
  assertNaoVazou(calls);
});

test('(b2) busca por user-select em mensagem efêmera é roteada e atualiza', async () => {
  const registry = new InteractionRegistry();
  perfil.register(registry);
  const { interaction, calls } = mockInteraction({ tipo: 'userSelect', messageFlags: 64, customId: 'select_user_perfil', values: ['u2'] });
  const handled = await registry.dispatch(interaction);
  assert.equal(handled, true);
  assert.equal(calls.update.length, 1);
  assert.equal(calls.reply.length, 0);
  assertNaoVazou(calls);
});

test('(c) modal submit de mensagem efêmera atualiza; sem efêmero responde efêmero', async () => {
  const registry = new InteractionRegistry();
  perfil.register(registry);

  const efemero = mockInteraction({
    tipo: 'modal', messageFlags: 64, customId: 'modal_ficha_perfil_1',
    fields: { nome_comum_input: 'Alex' }
  });
  await registry.dispatch(efemero.interaction);
  assert.equal(efemero.calls.update.length, 1);
  assert.equal(efemero.calls.reply.length, 0);
  assertNaoVazou(efemero.calls);

  const publico = mockInteraction({
    tipo: 'modal', messageFlags: 0, customId: 'modal_ficha_perfil_1',
    fields: { nome_comum_input: 'Alex' }
  });
  await registry.dispatch(publico.interaction);
  assert.equal(publico.calls.reply.length, 1);
  assert.equal(publico.calls.reply[0].flags, 64);
  assert.equal(publico.calls.update.length, 0);
  assertNaoVazou(publico.calls);

  const semMensagem = mockInteraction({ tipo: 'modal', messageFlags: null, customId: 'modal_buscar_perfil_nick' });
  await perfil.responderFichaNoPainel(semMensagem.interaction, { content: 'oi', embeds: [], components: [] });
  assert.equal(semMensagem.calls.reply.length, 1);
  assert.equal(semMensagem.calls.reply[0].flags, 64);
  assertNaoVazou(semMensagem.calls);
});

test('(d) avaliação 75: clique público responde efêmero; dentro do fluxo atualiza', async () => {
  const inicio = mockInteraction({ messageFlags: 0, customId: 'hub_btn_avaliar_75' });
  await avaliacao.iniciarAvaliacao(inicio.interaction);
  assert.equal(inicio.calls.reply.length, 1);
  assert.equal(inicio.calls.reply[0].flags, 64);
  assert.ok(inicio.calls.reply[0].embeds.length >= 1);
  assertNaoVazou(inicio.calls);

  const dentro = mockInteraction({ tipo: 'select', messageFlags: 64, customId: 'avaliar_binario_0_0' });
  await avaliacao.responderAvaliacao(dentro.interaction, { content: '', embeds: [], components: [] });
  assert.equal(dentro.calls.update.length, 1);
  assert.equal(dentro.calls.reply.length, 0);
  assertNaoVazou(dentro.calls);
});

test('(d2) iniciarAvaliacao com mensagem comum (!avaliar) não posta nada', async () => {
  let postou = 0;
  const message = {
    author: { id: 'u1', bot: false },
    guildId: 'g1',
    channel: { id: 'c1', send: async () => { postou++; } },
    reply: async () => { postou++; }
  };
  await avaliacao.iniciarAvaliacao(message);
  assert.equal(postou, 0);
});

test('(e) hub_voltar_principal em painel público não sobrescreve o painel', async () => {
  const publico = mockInteraction({ messageFlags: 0, customId: 'hub_voltar_principal' });
  await hub.onVoltarPainelPrincipal(publico.interaction);
  assert.equal(publico.calls.update.length, 0, 'update em painel público sobrescreveria o hub');
  assert.equal(publico.calls.reply.length, 1);
  assert.equal(publico.calls.reply[0].flags, 64);
  assertNaoVazou(publico.calls);

  const efemero = mockInteraction({ messageFlags: 64, customId: 'hub_voltar_principal' });
  await hub.onVoltarPainelPrincipal(efemero.interaction);
  assert.equal(efemero.calls.update.length, 1);
  assert.equal(efemero.calls.reply.length, 0);
  assertNaoVazou(efemero.calls);
});

test('botões antigos hub_btn_* respondem efêmero sem deferUpdate', async () => {
  for (const rota of ['editar_ficha', 'ver_meu_perfil', 'ver_outros_perfis', 'avaliar_75']) {
    const { interaction, calls } = mockInteraction({ messageFlags: 0, customId: `hub_btn_${rota}` });
    await hub.processarBotaoHub(interaction, rota);
    if (rota === 'editar_ficha') {
      assert.equal(calls.showModal.length, 1, rota); // sem perfil: formulário direto
    } else {
      assert.equal(calls.reply.length, 1, rota);
      assert.equal(calls.reply[0].flags, 64, rota);
    }
    assert.equal(calls.update.length, 0, rota);
    assertNaoVazou(calls);
  }
});

test('deferUpdate em painel público nunca vira editReply (followUp efêmero)', async () => {
  const { interaction, calls } = mockInteraction({ messageFlags: 0 });
  interaction.deferred = true; // como se alguém tivesse deferido update no hub
  await responderEfemero(interaction, { content: 'oi', embeds: [], components: [] });
  assert.equal(calls.editReply.length, 0);
  assert.equal(calls.followUp.length, 1);
  assert.equal(calls.followUp[0].flags, 64);
  assertNaoVazou(calls);
});

test('deferReply efêmero (slash/modal) usa editReply na própria resposta', async () => {
  const { interaction, calls } = mockInteraction({ tipo: 'slash', messageFlags: null });
  interaction.deferred = true;
  interaction.ephemeral = true;
  await responderEfemero(interaction, { content: 'oi', embeds: [], components: [] });
  assert.equal(calls.editReply.length, 1);
  assert.equal(calls.followUp.length, 0);
});

test('mensagemEhEfemera lê flags numérico e bitfield do discord.js', () => {
  assert.equal(mensagemEhEfemera({ flags: 64 }), true);
  assert.equal(mensagemEhEfemera({ flags: 0 }), false);
  assert.equal(mensagemEhEfemera({ flags: { bitfield: 64, has: (f) => f === 64 } }), true);
  assert.equal(mensagemEhEfemera({ flags: { bitfield: 0, has: () => false } }), false);
  assert.equal(mensagemEhEfemera(null), false);
  assert.equal(mensagemEhEfemera(undefined), false);
});

test('obterMensagemFuncionalidade aposentada: retorna null sem postar', async () => {
  const { interaction, calls } = mockInteraction({ messageFlags: 0 });
  assert.equal(await obterMensagemFuncionalidade(interaction), null);
  assertNaoVazou(calls);
});

test('/setup-painel-principal publica só o hub único, sem mensagem de funcionalidade', async () => {
  const cmd = require('../src/bot/commands/setup-painel-principal');
  const enviados = [];
  const editReplies = [];
  const interaction = {
    guildId: 'g1',
    channel: {
      id: 'c1',
      send: async (payload) => { enviados.push(payload); return { id: 'hub1' }; },
      messages: { fetch: async () => null }
    },
    deferReply: async () => {},
    editReply: async (payload) => { editReplies.push(payload); }
  };
  await cmd.execute(interaction);
  assert.equal(enviados.length, 1, 'só o hub, nada de segunda mensagem');
  const ids = enviados[0].components.flatMap((r) => r.components.map((b) => b.data.custom_id));
  assert.deepEqual(ids, ['btn_iniciar_ficha', 'hub_btn_campeonatos', 'btn_abrir_modal_jogar', 'hub_btn_call', 'btn_abrir_busca_nick', 'hub_btn_ajuda', 'hub_btn_jornada', 'hub_btn_rankings', 'hub_btn_denunciar', 'hub_btn_conta', 'hub_btn_arte']);
  assert.match(String(editReplies[0]), /Hub publicado/);
});
