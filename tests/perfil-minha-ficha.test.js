const test = require('node:test');
const assert = require('node:assert/strict');
process.env.TOKEN ||= 't'; process.env.MONGODB_URI ||= 'mongodb://x';
process.env.CLIENT_ID ||= 'c'; process.env.GUILD_ID ||= 'g';
for (const k of ['CARGO_RLSIDESWIPE_ID','CARGO_JOGOSDIVERSOS_ID','CARGO_ORGANIZADORCAMPS_ID','CARGO_BRONZE_ID','CARGO_PRATA_ID','CARGO_OURO_ID','CARGO_PLATINA_ID','CARGO_DIAMANTE_ID','CARGO_CHAMPION_ID','CARGO_GRAND_CHAMPION_ID','CARGO_OMEGA_CHAMPION_ID']) process.env[k] ||= '1';

function query(resultado) {
  return {
    lean: async () => resultado,
    select: () => query(resultado),
    then: (res, rej) => Promise.resolve(resultado).then(res, rej)
  };
}
const PerfilMembro = require('../src/db/models/perfilMembro');
let perfilAtual = null;
PerfilMembro.findOne = () => query(perfilAtual);

const perfil = require('../src/features/perfil/interactions');
const { InteractionRegistry } = require('../src/interactions/registry');

const FICHA_COMPLETA = {
  guildId: 'g1', userId: 'u1', nick_principal: 'AlexOmega', nomeComum: 'Alex',
  input: 'Touch', rankX1: 'Grand Champion', rankX2: 'Grand Champion', picoRank: 'Grand Champion',
  estado: 'SP', pais: 'Brasil', nicks_secundarios: []
};

function mockInteraction({ customId = 'btn_iniciar_ficha', messageFlags = 0 } = {}) {
  const calls = { reply: [], update: [], channelSend: [] };
  const interaction = {
    customId,
    user: { id: 'u1', username: 'Alex' },
    guildId: 'g1',
    guild: { id: 'g1', members: { fetch: async () => null } },
    member: { displayName: 'Alex', user: { username: 'Alex', displayAvatarURL: () => 'https://example.com/a.png' }, permissions: { has: () => false }, roles: { cache: [] } },
    channel: { id: 'c1', send: async (p) => { calls.channelSend.push(p); } },
    message: messageFlags === null ? undefined : { id: 'm1', flags: messageFlags, edit: async () => {} },
    deferred: false, replied: false,
    isButton: () => true,
    isChatInputCommand: () => messageFlags === null,
    reply: async (p) => { calls.reply.push(p); interaction.replied = true; },
    update: async (p) => { calls.update.push(p); interaction.replied = true; },
    deferReply: async () => { interaction.deferred = true; },
    editReply: async (p) => { calls.reply.push(p); }
  };
  return { interaction, calls };
}

function customIds(payload) {
  return (payload.components || []).flatMap((row) => {
    const json = typeof row.toJSON === 'function' ? row.toJSON() : row;
    return (json.components || []).map((c) => c.custom_id);
  });
}

test('com ficha: Minha Ficha abre a visão do perfil com aba Álbum de Conquistas e Editar ficha', async () => {
  perfilAtual = { ...FICHA_COMPLETA };
  const { interaction, calls } = mockInteraction();
  await perfil.onIniciarFicha(interaction);
  assert.equal(calls.reply.length, 1);
  assert.equal(calls.reply[0].flags, 64, 'efêmero');
  assert.equal(calls.reply[0].embeds.length, 1, 'embed da ficha');
  const ids = customIds(calls.reply[0]);
  assert.ok(ids.includes('btn_aba_perfil_mural_u1'), 'aba Álbum de Conquistas alcançável');
  assert.ok(ids.includes('btn_aba_perfil_ficha_u1'));
  assert.ok(ids.includes('btn_aba_perfil_avaliacao_u1'));
  assert.ok(ids.includes('btn_aba_perfil_stats_u1'));
  assert.ok(ids.includes('btn_editar_ficha'), 'botão Editar ficha');
  assert.ok(!ids.includes('btn_etapa_1'), 'não cai direto nas etapas de edição');
  assert.equal(calls.channelSend.length, 0);
});

test('sem ficha: Minha Ficha abre a criação (etapas/selects), sem beco sem saída', async () => {
  perfilAtual = null;
  const { interaction, calls } = mockInteraction();
  await perfil.onIniciarFicha(interaction);
  assert.equal(calls.reply.length, 1);
  assert.equal(calls.reply[0].flags, 64);
  const ids = customIds(calls.reply[0]);
  assert.ok(ids.length > 0, 'fluxo de criação tem componentes');
  assert.ok(!ids.includes('btn_aba_perfil_mural_u1'), 'sem ficha não mostra abas');
});

test('editar a partir da visão: btn_editar_ficha abre as etapas com voltar ao perfil', async () => {
  perfilAtual = { ...FICHA_COMPLETA };
  const registry = new InteractionRegistry();
  perfil.register(registry);
  const { interaction, calls } = mockInteraction({ customId: 'btn_editar_ficha', messageFlags: 64 });
  const handled = await registry.dispatch(interaction);
  assert.equal(handled, true);
  const payload = calls.update[0] || calls.reply[0];
  const ids = customIds(payload);
  assert.ok(ids.includes('btn_etapa_1'), 'etapas de edição');
  assert.ok(ids.includes('btn_salvar_concluir_ficha'));
  assert.ok(ids.includes('btn_ver_perfil'), 'voltar à visão do perfil');
});

test('/ficha com ficha também abre a visão (slash efêmero)', async () => {
  perfilAtual = { ...FICHA_COMPLETA };
  const { interaction, calls } = mockInteraction({ customId: undefined, messageFlags: null });
  await perfil.onIniciarFicha(interaction);
  assert.equal(calls.reply[0].flags, 64);
  assert.ok(customIds(calls.reply[0]).includes('btn_aba_perfil_mural_u1'));
});
