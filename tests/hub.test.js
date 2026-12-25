const test = require('node:test');
const assert = require('node:assert/strict');
process.env.TOKEN ||= 't'; process.env.MONGODB_URI ||= 'mongodb://x';
process.env.CLIENT_ID ||= 'c'; process.env.GUILD_ID ||= 'g';
for (const k of ['CARGO_RLSIDESWIPE_ID','CARGO_JOGOSDIVERSOS_ID','CARGO_ORGANIZADORCAMPS_ID','CARGO_BRONZE_ID','CARGO_PRATA_ID','CARGO_OURO_ID','CARGO_PLATINA_ID','CARGO_DIAMANTE_ID','CARGO_CHAMPION_ID','CARGO_GRAND_CHAMPION_ID','CARGO_OMEGA_CHAMPION_ID']) process.env[k] ||= '1';

const { buildHub, buildPainelLfg, publicarPainel } = require('../src/features/hub/painelHub');
const { deveRepostar } = require('../src/features/hub/painelVivo');

test('hub tem 11 botões reaproveitando handlers existentes', () => {
  const ids = buildHub().components.flatMap((r) => r.components.map((b) => b.data.custom_id));
  assert.deepEqual(ids, ['btn_iniciar_ficha','hub_btn_campeonatos','btn_abrir_modal_jogar','hub_btn_call','btn_abrir_busca_nick','hub_btn_ajuda','hub_btn_jornada','hub_btn_rankings','hub_btn_denunciar','hub_btn_conta','hub_btn_arte']);
  assert.match(buildHub().embeds[0].data.title, /ÔMEGA/);
});

test('painel lfg usa Chama Time existente', () => {
  const ids = buildPainelLfg().components.flatMap((r) => r.components.map((b) => b.data.custom_id));
  assert.ok(ids.includes('btn_abrir_modal_jogar'));
});

test('publicarPainel edita o registrado e nunca duplica', async () => {
  let enviados = 0; let editados = 0;
  const msg = { id: 'm1', edit: async () => { editados++; } };
  const canal = { id: 'c1', messages: { fetch: async () => msg }, send: async () => { enviados++; return msg; } };
  const modelo = { findOne: async () => ({ mensagemId: 'm1' }), findOneAndUpdate: async () => {} };
  const r = await publicarPainel(canal, 'g1', 'hub', modelo);
  assert.equal(r.editado, true); assert.equal(enviados, 0); assert.equal(editados, 1);
});

test('deveRepostar respeita limiar e cooldown', () => {
  const agora = Date.now();
  assert.equal(deveRepostar({ mensagensDesdePainel: 14, limiarMensagens: 15 }, agora), false);
  assert.equal(deveRepostar({ mensagensDesdePainel: 15, limiarMensagens: 15, ultimoRepostEm: new Date(agora - 1000), cooldownMs: 600000 }, agora), false);
  assert.equal(deveRepostar({ mensagensDesdePainel: 20, limiarMensagens: 15, ultimoRepostEm: new Date(agora - 700000), cooldownMs: 600000 }, agora), true);
});

test('emojis dos botões do hub são unicode válidos (Ω não é emoji)', () => {
  const botoes = [...buildHub().components, ...buildPainelLfg().components]
    .flatMap((r) => r.components);
  for (const b of botoes) {
    const nome = b.data.emoji?.name;
    assert.ok(nome, `botão ${b.data.custom_id} sem emoji`);
    // Discord só aceita emoji unicode de verdade (Extended_Pictographic) ou custom com id;
    // símbolos como Ω/Ω são recusados com COMPONENT_INVALID_EMOJI.
    assert.match(nome, /\p{Extended_Pictographic}/u, `emoji inválido em ${b.data.custom_id}: ${nome}`);
  }
  const conta = botoes.find((b) => b.data.custom_id === 'hub_btn_conta');
  assert.equal(conta.data.emoji.name, '🔑');
});
