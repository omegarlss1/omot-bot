process.env.TOKEN = process.env.TOKEN || 'x';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/x';
for (const k of ['CARGO_RLSIDESWIPE_ID','CARGO_JOGOSDIVERSOS_ID','CARGO_ORGANIZADORCAMPS_ID','CARGO_BRONZE_ID','CARGO_PRATA_ID','CARGO_OURO_ID','CARGO_PLATINA_ID','CARGO_DIAMANTE_ID','CARGO_CHAMPION_ID','CARGO_GRAND_CHAMPION_ID','CARGO_OMEGA_CHAMPION_ID']) {
  process.env[k] = process.env[k] || '1';
}
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { FICHA_MODAL_STEPS, TITULOS_ETAPAS_PERFIL, VALORES_RANK_PERMITIDOS, VALORES_RANK_STAFF } = require('../src/features/perfil/constants');
const { buildFichaNavegacao, buildFichaModalEtapa } = require('../src/features/perfil/modals');
const { minimizarMesAnoNascimento, idadeDoPerfil, aplicarSaida } = require('../src/features/lgpd/service');
const conf = require('../src/features/perfil/conferencia');

test('5 etapas na ordem de Alex, País abaixo de Estado, Clã com til', () => {
  assert.equal(TITULOS_ETAPAS_PERFIL.length, 5);
  const e1 = FICHA_MODAL_STEPS[0].map((c) => c.id);
  assert.deepEqual(e1, ['nome_comum_input', 'mes_ano_nascimento_input', 'estado_input', 'pais_input']);
  assert.match(FICHA_MODAL_STEPS[3][0].label, /Clã atual/);
  assert.match(FICHA_MODAL_STEPS[3][1].label, /Clãs anteriores/);
  assert.match(FICHA_MODAL_STEPS[2][1].placeholder, /Touch 3 dedos, Teclado \+ Controle/);
  const nav = buildFichaNavegacao({});
  const labels = nav.flatMap((r) => r.components.map((c) => c.data.label));
  for (const t of TITULOS_ETAPAS_PERFIL) assert.ok(labels.includes(t), t);
  const modal1 = buildFichaModalEtapa(0, {});
  assert.equal(modal1.data.title, TITULOS_ETAPAS_PERFIL[0]);
});

test('grafia Clã/Clãs em todo texto visível do perfil (sem CLA)', () => {
  for (const f of ['constants.js', 'modals.js', 'interactions.js', 'embeds.js', 'conferencia.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src/features/perfil', f), 'utf8');
    assert.ok(!/\bCLA\b|\bCLAs\b/.test(src), f);
  }
});

test('mês/ano sem dia, idade considera o mês, menor de 13 recusado', () => {
  const agora = new Date(2026, 11, 26);
  assert.deepEqual(minimizarMesAnoNascimento('05/2001', agora),
    { ok: true, mesNascimento: 5, anoNascimento: 2001, idade: 25 });
  assert.equal(minimizarMesAnoNascimento('15/05/2001', agora).mesNascimento, 5); // dia descartado
  assert.equal(minimizarMesAnoNascimento('13/2001', agora).ok, false);
  assert.equal(minimizarMesAnoNascimento('01/2020', agora).ok, false);
  assert.equal(idadeDoPerfil({ anoNascimento: 2001, mesNascimento: 12 }, new Date(2026, 10, 1)), 24);
});

test('ranks do jogo sem Ômega Champion; staff inclui Ômega Champion', () => {
  assert.deepEqual(VALORES_RANK_PERMITIDOS,
    ['Bronze', 'Prata', 'Ouro', 'Platina', 'Diamante', 'Champion', 'Grand Champion']);
  assert.equal(VALORES_RANK_STAFF.at(-1), 'Ômega Champion');
  assert.equal(conf.rankMaior('Diamante', 'Grand Champion'), 'Grand Champion');
  assert.equal(conf.rankMaior('Ômega Champion', 'Grand Champion'), 'Ômega Champion');
});

function guildFake({ privado = true } = {}) {
  const enviados = [];
  const canal = {
    id: '99', name: 'bastidores-direcao',
    isTextBased: () => true,
    send: async (payload) => { enviados.push(payload); return { id: 'msg1' }; },
    permissionOverwrites: { cache: new Map([['g1', { id: 'g1', deny: { has: () => privado } }]]) }
  };
  return {
    guild: {
      id: 'g1',
      roles: { everyone: { id: 'g1' }, cache: new Map() },
      channels: { cache: new Map([['99', canal]]) }
    },
    enviados
  };
}

const perfilFake = {
  guildId: 'g1', userId: '42', nomeComum: 'Alex', mesNascimento: 5, anoNascimento: 2001,
  estado: 'SP', pais: 'Brasil', nick_principal: 'Alxs', rankX1: 'Bronze', rankX2: 'Diamante',
  bio: 'oi', input: 'Touch', controleTipo: 'Touch 3 dedos',
  claAtual: 'Ôlimpia', clasAnteriores: ['Antigo'],
  printsRank: { x1: { url: 'https://x/1.png' }, x2: { url: 'https://x/2.png' } }
};

test('conferência posta perfil completo + 2 prints só em canal privado', async () => {
  const { guild, enviados } = guildFake();
  const res = await conf.enviarConferenciaStaff(guild, perfilFake, {});
  assert.equal(res.enviado, true);
  assert.equal(enviados[0].files.length, 2);
  const desc = enviados[0].embeds[0].data.description;
  assert.match(desc, /Clã atual: Ôlimpia/);
  assert.match(desc, /05\/2001/);
  const ids = enviados[0].components.flatMap((r) => r.components.map((c) => c.data.custom_id));
  assert.deepEqual(ids, ['staff_rank_x1_42', 'staff_rank_x2_42', 'staff_print_novo_42']);

  const aberto = guildFake({ privado: false });
  const res2 = await conf.enviarConferenciaStaff(aberto.guild, perfilFake, {});
  assert.equal(res2.enviado, false);
  assert.equal(aberto.enviados.length, 0); // nunca posta perfil completo em canal aberto
});

test('staff confirma x1+x2 (Ômega Champion), grava e aplica um cargo por eixo', async () => {
  const perfil = { ...perfilFake, conferenciaPerfil: { estado: 'pendente' }, save: async () => {} };
  const Perfil = { findOne: async () => perfil };
  const { onStaffRankConfirmado, onStaffPedirPrintNovo } = conf.criarHandlersConferencia(Perfil);
  const cargosMembro = new Set(['r-diamante']);
  const roles = new Map([
    ['r-diamante', { id: 'r-diamante', name: 'Diamante x2' }],
    ['r-omega', { id: 'r-omega', name: 'Ômega Champion x1' }]
  ]);
  const membro = { roles: {
    cache: { has: (id) => cargosMembro.has(id) },
    add: async (id) => cargosMembro.add(id),
    remove: async (ids) => ids.forEach((id) => cargosMembro.delete(id))
  } };
  const respostas = [];
  const base = {
    guildId: 'g1',
    member: { permissions: { has: () => true }, roles: { cache: new Map() } },
    user: { id: '7' },
    guild: { id: 'g1', roles: { cache: roles }, members: { fetch: async () => membro } },
    client: { users: { fetch: async () => ({ send: async () => {} }) } },
    reply: async (p) => respostas.push(p), update: async (p) => respostas.push(p),
    deferred: false, replied: false, isButton: () => false
  };
  await onStaffRankConfirmado({ ...base, customId: 'staff_rank_x2_42', values: ['Diamante'] });
  assert.equal(perfil.rankX2Confirmado, 'Diamante');
  await onStaffRankConfirmado({ ...base, customId: 'staff_rank_x1_42', values: ['Ômega Champion'] });
  assert.equal(perfil.conferenciaPerfil.estado, 'confirmado');
  assert.deepEqual([...cargosMembro].sort(), ['r-diamante', 'r-omega']); // um cargo por eixo

  await onStaffPedirPrintNovo({ ...base, customId: 'staff_print_novo_42' });
  assert.equal(perfil.conferenciaPerfil.estado, 'print-novo');
  assert.equal(perfil.printsRank.x1.url, null);
});

test('saída LGPD apaga mês/ano, prints e conferência', async () => {
  let set = null;
  const modelos = {
    Pessoa: { updateMany: async () => {} }, Vinculo: { deleteMany: async () => {} },
    Perfil: {
      findOne: () => ({ lean: async () => ({ nick_principal: 'Alxs' }) }),
      updateMany: async (q, u) => { set = u.$set; }
    },
    Avaliacao: { deleteMany: async () => {} }, Arte: { deleteMany: async () => {}, updateMany: async () => {} },
    Auditoria: { create: async () => {} }
  };
  await aplicarSaida({ guildId: 'g1', pessoaId: 'p1', userId: '42', escolha: 'anonimizar-historico' }, modelos);
  assert.equal(set.mesNascimento, null);
  assert.equal(set.printsRank.x1.url, null);
  assert.equal(set.conferenciaPerfil.estado, null);
});
