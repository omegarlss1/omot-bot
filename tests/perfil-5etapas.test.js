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
  assert.match(FICHA_MODAL_STEPS[2][2].placeholder, /Touch 3 dedos, Teclado \+ Controle/);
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

// ─── Correções Alex 26/12/2026 (teste real do Meu Perfil) ───────────────────
const perfilInteractions = require('../src/features/perfil/interactions');
const { buildNicksSecundariosView } = require('../src/features/perfil/embeds');

function payloadFake() {
  const capturado = {};
  return {
    capturado,
    interaction: (customId, values) => ({
      customId, values, user: { id: 'u-correcoes' }, guildId: 'g1',
      reply: async (payload) => { capturado.payload = payload; },
      update: async (payload) => { capturado.payload = payload; },
      deferReply: async () => {}, deferUpdate: async () => {},
      editReply: async (payload) => { capturado.payload = payload; },
      replied: false, deferred: false
    })
  };
}
function idsComponentes(payload) {
  return (payload.components || []).flatMap((r) => r.components.map((c) => c.data.custom_id));
}
function labelsComponentes(payload) {
  return (payload.components || []).flatMap((r) => r.components.map((c) => c.data.label).filter(Boolean));
}

test('correção 1+2: etapa 2 = Rank x1/x2 + Controle, select não navega, Confirmar avança', async () => {
  assert.match(TITULOS_ETAPAS_PERFIL[1], /Rank x1 \/ Rank x2 \/ Controle/);
  assert.match(TITULOS_ETAPAS_PERFIL[2], /Nick \/ Bio \/ Especificar controle/);
  assert.deepEqual(FICHA_MODAL_STEPS[1], []);
  assert.deepEqual(FICHA_MODAL_STEPS[2].map((c) => c.id),
    ['nick_principal_input', 'bio_input', 'controle_tipo_input']);
  perfilInteractions.fichaEmAndamento.set('u-correcoes', {});
  const { capturado, interaction } = payloadFake();
  await perfilInteractions.onSelectFichaOpcao(interaction('select_ficha_rank_x1', ['Bronze']));
  // Continua na etapa 2, com os 3 selects e Confirmar (desabilitado: falta x2/controle)
  assert.deepEqual(idsComponentes(capturado.payload).slice(0, 3),
    ['select_ficha_rank_x1', 'select_ficha_rank_x2', 'select_ficha_input']);
  const confirmar = capturado.payload.components.flatMap((r) => r.components)
    .find((c) => c.data.custom_id === 'btn_confirmar_etapa2');
  assert.ok(confirmar && confirmar.data.disabled);
  await perfilInteractions.onSelectFichaOpcao(interaction('select_ficha_rank_x2', ['Diamante']));
  await perfilInteractions.onSelectFichaOpcao(interaction('select_ficha_input', ['Touch']));
  const confirmar2 = capturado.payload.components.flatMap((r) => r.components)
    .find((c) => c.data.custom_id === 'btn_confirmar_etapa2');
  assert.equal(confirmar2.data.disabled, false);
  const interConfirmar = interaction('btn_confirmar_etapa2');
  interConfirmar.showModal = async (m) => { capturado.modal = m; };
  await perfilInteractions.onConfirmarEtapa2(interConfirmar);
  // Confirmar abre o formulário da etapa 3 direto, sem voltar à lista
  assert.equal(capturado.modal.data.custom_id, 'modal_ficha_perfil_3');
});

test('correção 3: nick preserva caixa como digitado (principal e secundário)', async () => {
  const modal = buildFichaModalEtapa(2, { nick_principal_input: 'AlXs' });
  const campoNick = modal.components[0].components[0];
  assert.equal(campoNick.data.value, 'AlXs');
  perfilInteractions.fichaEmAndamento.set('u-correcoes', { nick_principal_input: 'AlXs', nicks_secundarios: [] });
  const { capturado, interaction } = payloadFake();
  const inter = interaction('modal_add_nick_sec');
  inter.fields = { getTextInputValue: () => 'OmOtZiN' };
  await perfilInteractions.onModalAdicionarNickSec(inter);
  assert.deepEqual(perfilInteractions.fichaEmAndamento.get('u-correcoes').nicks_secundarios, ['OmOtZiN']);
  assert.match(capturado.payload.embeds[0].data.description, /AlXs/);
  assert.match(capturado.payload.embeds[0].data.description, /OmOtZiN/);
});

test('correção 4: nicks secundários confirma/finaliza, sem próxima etapa fantasma', () => {
  const view = buildNicksSecundariosView({ nick_principal_input: 'AlXs', nicks_secundarios: [] });
  assert.ok(!labelsComponentes(view).some((l) => /próxima etapa|Continuar para etapa/i.test(l)));
  assert.ok(labelsComponentes(view).some((l) => /Confirmar e finalizar/.test(l)));
  assert.ok(idsComponentes(view).includes('btn_salvar_concluir_ficha'));
});

// ─── Auditoria de fluxo (regra Alex 26/12/2026): sem tela intermediária ────
test('etapa 3 abre o formulário direto, sem tela intermediária', async () => {
  perfilInteractions.fichaEmAndamento.set('u-correcoes', { nick_principal_input: 'AlXs' });
  const { capturado, interaction } = payloadFake();
  const inter = interaction('btn_etapa_3');
  inter.showModal = async (modal) => { capturado.modal = modal; };
  await perfilInteractions.onAbrirEtapaFicha(inter);
  assert.equal(capturado.modal.data.custom_id, 'modal_ficha_perfil_3');
  assert.equal(capturado.payload, undefined); // nenhuma tela intermediária
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/features/perfil/interactions.js'), 'utf8');
  assert.ok(!src.includes('telaEtapa3'));
});

test('caminho completo avança direto: etapa 1 → 2 → formulário 3 → formulário 4 → prints 5', async () => {
  const PerfilMembro = require('../src/db/models/perfilMembro');
  const findOneOriginal = PerfilMembro.findOne;
  PerfilMembro.findOne = () => ({ select: () => ({ lean: async () => null }) });
  try {
  perfilInteractions.fichaEmAndamento.set('u-correcoes', {});
  const { capturado, interaction } = payloadFake();
  // Tipos reais do Discord: botão/select/comando têm showModal; envio de
  // formulário (modal submit) NÃO tem — tentar abrir modal dele quebra
  // (bug Alex 26/12/2026 13h55).
  const botao = (inter) => { inter.showModal = async (m) => { capturado.modal = m; }; return inter; };
  const submit = (inter) => { inter.isModalSubmit = () => true; return inter; };
  // Submit etapa 1 abre a tela de selects da etapa 2 (sem voltar à lista)
  let inter = submit(interaction('modal_ficha_perfil_1'));
  inter.fields = { getTextInputValue: (id) => ({ nome_comum_input: 'Alex', mes_ano_nascimento_input: '05/2001', estado_input: 'SP', pais_input: 'Brasil' }[id] || '') };
  await perfilInteractions.onModalFichaPerfil(inter);
  assert.ok(idsComponentes(capturado.payload).includes('btn_confirmar_etapa2'));
  // Confirmar etapa 2 (botão) abre o formulário da etapa 3 direto
  perfilInteractions.fichaEmAndamento.set('u-correcoes', { ...perfilInteractions.fichaEmAndamento.get('u-correcoes'), rank_x1: 'Bronze', rank_x2: 'Diamante', input: 'Touch' });
  await perfilInteractions.onConfirmarEtapa2(botao(interaction('btn_confirmar_etapa2')));
  assert.equal(capturado.modal.data.custom_id, 'modal_ficha_perfil_3');
  // Submit etapa 3 NÃO abre modal: mostra botão único para a etapa 4
  inter = submit(interaction('modal_ficha_perfil_3'));
  inter.fields = { getTextInputValue: (id) => ({ nick_principal_input: 'AlXs', bio_input: 'oi', controle_tipo_input: 'Touch 3 dedos' }[id] || '') };
  await perfilInteractions.onModalFichaPerfil(inter);
  assert.ok(idsComponentes(capturado.payload).includes('btn_etapa_4'));
  assert.match(capturado.payload.content, /Etapa anterior salva/);
  // Toque no botão abre o formulário da etapa 4
  await perfilInteractions.onAbrirEtapaFicha(botao(interaction('btn_etapa_4')));
  assert.equal(capturado.modal.data.custom_id, 'modal_ficha_perfil_4');
  // Submit etapa 4 abre a tela de prints da etapa 5
  inter = submit(interaction('modal_ficha_perfil_4'));
  inter.fields = { getTextInputValue: (id) => ({ cla_atual_input: 'Ôlimpia', clas_anteriores_input: '' }[id] || '') };
  await perfilInteractions.onModalFichaPerfil(inter);
  assert.ok(idsComponentes(capturado.payload).includes('btn_print_rank_x2'));
  } finally { PerfilMembro.findOne = findOneOriginal; }
});

test('regressão bug 26/12 13h55: submit etapa 1 com etapa 2 completa não tenta showModal', async () => {
  // Caso real do Alex: ranks/controle já salvos, etapa 3 incompleta.
  // Antes: avancar tentava showModal a partir do modal submit e a
  // interação falhava ("interaction.showModal is not a function").
  perfilInteractions.fichaEmAndamento.set('u-correcoes',
    { rank_x1: 'Bronze', rank_x2: 'Diamante', input: 'Touch' });
  const { capturado, interaction } = payloadFake();
  const inter = interaction('modal_ficha_perfil_1');
  inter.isModalSubmit = () => true; // sem showModal, como no Discord real
  inter.fields = { getTextInputValue: (id) => ({ nome_comum_input: 'Alex', mes_ano_nascimento_input: '05/2001', estado_input: 'SP', pais_input: 'Brasil' }[id] || '') };
  await perfilInteractions.onModalFichaPerfil(inter);
  assert.ok(idsComponentes(capturado.payload).includes('btn_etapa_3'));
  assert.match(capturado.payload.content, /Preencher|preencher/);
  // Toque abre o formulário da etapa 3
  const toque = interaction('btn_etapa_3');
  toque.showModal = async (m) => { capturado.modal = m; };
  await perfilInteractions.onAbrirEtapaFicha(toque);
  assert.equal(capturado.modal.data.custom_id, 'modal_ficha_perfil_3');
});

// Bug 26/12/2026 (Alex): print enviado por DM e Ômot dizia que não enviou.
// Causa: client sem intent DirectMessages/GuildMessages e sem
// Partials.Channel — messageCreate nunca disparava para DM.
test('client pede intents de mensagem e partial de canal (DM chega)', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(require('node:path').join(__dirname, '..', 'src/bot/client.js'), 'utf8');
  assert.match(src, /GatewayIntentBits\.DirectMessages/);
  assert.match(src, /GatewayIntentBits\.GuildMessages/);
  assert.match(src, /Partials\.Channel/);
});

function msgDM(userId, anexos) {
  const respostas = [];
  return {
    author: { id: userId, bot: false }, guild: null,
    attachments: new Map(anexos.map((a, i) => [String(i), a])),
    reply: async (t) => { respostas.push(t); },
    respostas
  };
}
const img = (url, size = 1000) => ({ url, size, contentType: 'image/png', name: 'print.png' });

test('etapa 5: print x2 por DM confirma, abre janela do x1 e fecha os dois', async () => {
  const { aoMensagemPerfilPrint, printAguardando, fichaEmAndamento } = require('../src/features/perfil/interactions');
  fichaEmAndamento.set('u-print', {});
  printAguardando.set('u-print', { tipo: 'x2', ate: Date.now() + 60000 });
  const m1 = msgDM('u-print', [img('https://x/x2.png')]);
  assert.equal(await aoMensagemPerfilPrint(m1), true);
  assert.match(m1.respostas[0], /Print de rank x2 recebido/);
  assert.match(m1.respostas[0], /perfil do jogo/);
  assert.equal(printAguardando.get('u-print').tipo, 'x1');
  const m2 = msgDM('u-print', [img('https://x/x1.png')]);
  assert.equal(await aoMensagemPerfilPrint(m2), true);
  assert.match(m2.respostas[0], /Os dois prints estão guardados/);
  assert.equal(fichaEmAndamento.get('u-print').print_x2_url, 'https://x/x2.png');
  assert.equal(fichaEmAndamento.get('u-print').print_x1_url, 'https://x/x1.png');
  assert.equal(printAguardando.has('u-print'), false);
});

test('etapa 5: dois anexos juntos, formato errado e janela vencida sem silêncio', async () => {
  const { aoMensagemPerfilPrint, printAguardando, fichaEmAndamento } = require('../src/features/perfil/interactions');
  fichaEmAndamento.set('u-print2', {});
  printAguardando.set('u-print2', { tipo: 'x1', ate: Date.now() + 60000 });
  const m = msgDM('u-print2', [img('https://x/a.png'), img('https://x/b.png')]);
  assert.equal(await aoMensagemPerfilPrint(m), true);
  assert.match(m.respostas[0], /Os dois prints/);
  printAguardando.set('u-print2', { tipo: 'x1', ate: Date.now() + 60000 });
  const mFmt = msgDM('u-print2', [{ url: 'https://x/doc.pdf', size: 10, contentType: 'application/pdf', name: 'doc.pdf' }]);
  assert.equal(await aoMensagemPerfilPrint(mFmt), true);
  assert.match(mFmt.respostas[0], /não é uma imagem/);
  printAguardando.set('u-print2', { tipo: 'x1', ate: Date.now() - 1000 });
  const mVenc = msgDM('u-print2', [img('https://x/c.png')]);
  assert.equal(await aoMensagemPerfilPrint(mVenc), true);
  assert.match(mVenc.respostas[0], /janela de 30 minutos.*venceu/);
});

test('etapa 5: janela persistida no banco reconhece print após restart (memória vazia)', async () => {
  const PerfilMembro = require('../src/db/models/perfilMembro');
  const { aoMensagemPerfilPrint, printAguardando, fichaEmAndamento } = require('../src/features/perfil/interactions');
  printAguardando.delete('u-restart'); fichaEmAndamento.delete('u-restart');
  const findOneOriginal = PerfilMembro.findOne;
  const updateOriginal = PerfilMembro.findOneAndUpdate;
  let persistido = null;
  PerfilMembro.findOne = async () => ({ _id: 'p1', printRankAguardando: { tipo: 'x2', ate: new Date(Date.now() + 60000) } });
  PerfilMembro.findOneAndUpdate = async (filtro, update) => { persistido = update.$set; return {}; };
  try {
    const m = msgDM('u-restart', [img('https://x/x2.png')]);
    assert.equal(await aoMensagemPerfilPrint(m), true);
    assert.match(m.respostas[0], /Print de rank x2 recebido/);
    assert.equal(persistido['printsRank.x2.url'], 'https://x/x2.png');
    assert.equal(persistido.printRankAguardando.tipo, 'x1');
  } finally { PerfilMembro.findOne = findOneOriginal; PerfilMembro.findOneAndUpdate = updateOriginal; }
});

test('finalizar defere antes do banco e nunca trava sem tela honesta', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/features/perfil/interactions.js'), 'utf8');
  assert.match(src, /async function onSalvarConcluirFicha[\s\S]{0,400}deferirPainelMutavel/);
  assert.match(src, /registrarErroInteracao\(interaction, err, 'finalizar-perfil'\)/);
  const client = fs.readFileSync(path.join(__dirname, '..', 'src/bot/client.js'), 'utf8');
  assert.match(client, /Partials\.Message/);
});

// ─── Revalidação seletiva de rank (correção Alex 26/12/2026) ───────────────
test('editar sem mudar rank não posta; mudar só x1/x2 confere só esse eixo', async () => {
  const validado = {
    rankX1: 'Bronze', rankX2: 'Diamante',
    rankX1Confirmado: 'Bronze', rankX2Confirmado: 'Diamante',
    conferenciaPerfil: { estado: 'confirmado', mensagemId: 'm0' }
  };
  assert.deepEqual(conf.eixosParaConferir(validado, 'Bronze', 'Diamante'), []);
  assert.deepEqual(conf.eixosParaConferir(validado, 'Prata', 'Diamante'), ['x1']);
  assert.deepEqual(conf.eixosParaConferir(validado, 'Bronze', 'Champion'), ['x2']);
  assert.deepEqual(conf.eixosParaConferir(validado, 'Prata', 'Champion'), ['x1', 'x2']);
  assert.deepEqual(conf.eixosParaConferir(null, 'Bronze', 'Diamante'), ['x1', 'x2']);
  // Pendente já postada não duplica; pendente sem mensagem tenta postar.
  const pendente = { rankX1: 'Bronze', rankX2: 'Diamante', rankX1Confirmado: null, rankX2Confirmado: null, conferenciaPerfil: { estado: 'pendente', mensagemId: 'm1' } };
  assert.deepEqual(conf.eixosParaConferir(pendente, 'Bronze', 'Diamante'), []);
  assert.deepEqual(conf.eixosParaConferir({ ...pendente, conferenciaPerfil: { estado: 'pendente', mensagemId: null } }, 'Bronze', 'Diamante'), ['x1', 'x2']);

  // Postagem seletiva: só seletor/print do eixo mudado, intacto citado.
  const { guild, enviados } = guildFake();
  const perfil = { ...perfilFake, rankX1: 'Prata', rankX2Confirmado: 'Diamante' };
  const res = await conf.enviarConferenciaStaff(guild, perfil, {}, ['x1']);
  assert.equal(res.enviado, true);
  assert.equal(enviados[0].files.length, 1);
  assert.equal(enviados[0].files[0].name, 'print-perfil-jogo-x1.png');
  const ids = enviados[0].components.flatMap((r) => r.components.map((c) => c.data.custom_id));
  assert.deepEqual(ids, ['staff_rank_x1_42', 'staff_print_novo_x1_42']);
  assert.match(enviados[0].embeds[0].data.description, /Rank x2 já validado/);

  // Pedir print novo num eixo só não apaga print/validação do outro.
  const perfil2 = { ...perfilFake, rankX1Confirmado: null, rankX2Confirmado: 'Diamante', conferenciaPerfil: { estado: 'pendente' }, save: async () => {} };
  const { onStaffPedirPrintNovo } = conf.criarHandlersConferencia({ findOne: async () => perfil2 });
  await onStaffPedirPrintNovo({
    customId: 'staff_print_novo_x1_42', guildId: 'g1', user: { id: '7' },
    member: { permissions: { has: () => true }, roles: { cache: new Map() } },
    client: { users: { fetch: async () => ({ send: async () => {} }) } },
    reply: async () => {}, update: async () => {}, deferred: false, replied: false
  });
  assert.equal(perfil2.printsRank.x1.url, null);
  assert.equal(perfil2.printsRank.x2.url, 'https://x/2.png');
  assert.equal(perfil2.rankX2Confirmado, 'Diamante');

  // Finalizar usa a regra: sem eixos não posta nem reseta conferência.
  const src = fs.readFileSync(path.join(__dirname, '..', 'src/features/perfil/interactions.js'), 'utf8');
  assert.match(src, /eixosParaConferir\(perfilAtual, rankX1, rankX2\)/);
  assert.match(src, /sem-mudanca-de-rank/);
});
