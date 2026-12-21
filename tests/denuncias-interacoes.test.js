const test = require('node:test');
const assert = require('node:assert/strict');
process.env.TOKEN ||= 't'; process.env.MONGODB_URI ||= 'mongodb://x';
process.env.CLIENT_ID ||= 'c'; process.env.GUILD_ID ||= 'g';
for (const k of ['CARGO_RLSIDESWIPE_ID','CARGO_JOGOSDIVERSOS_ID','CARGO_ORGANIZADORCAMPS_ID','CARGO_BRONZE_ID','CARGO_PRATA_ID','CARGO_OURO_ID','CARGO_PLATINA_ID','CARGO_DIAMANTE_ID','CARGO_CHAMPION_ID','CARGO_GRAND_CHAMPION_ID','CARGO_OMEGA_CHAMPION_ID']) process.env[k] ||= '1';

const {
  buildTelaDenuncia, buildModalDenuncia, onBotaoDenunciar, onModalDenuncia,
  onModalDefesa, parseRisco
} = require('../src/features/denuncias/interactions');
const {
  ehDirecao, montarTextoLista, montarDmLimitacao, aplicarLimitacao,
  registrarRestaurativa, desbloquear
} = require('../src/features/denuncias/direcao');
const comandoDenuncias = require('../src/bot/commands/denuncias');
const { InteractionRegistry } = require('../src/interactions/registry');

function interacaoFake(extra = {}) {
  const respostas = [];
  return {
    respostas,
    guildId: 'guild-1',
    guild: { id: 'guild-1' },
    user: { id: 'quem-clicou' },
    message: null,
    reply: async (payload) => { respostas.push(payload); return payload; },
    showModal: async (modal) => { respostas.push({ modal }); return modal; },
    ...extra
  };
}

test('tela de denúncia: categorias simples, privacidade e formulário sem print', () => {
  const tela = buildTelaDenuncia();
  const select = tela.components[0].components[0].toJSON();
  const rotulos = select.options.map((o) => o.label);
  assert.ok(rotulos.includes('Se coloca acima dos outros'));
  assert.ok(rotulos.includes('Várias pessoas contra uma'));
  assert.ok(rotulos.includes('Ameaça, perseguição ou exposição de dados'));
  assert.match(tela.embeds[0].data.description, /anônima de verdade/);
  assert.match(tela.embeds[0].data.description, /Sem print/);

  const modal = buildModalDenuncia('varias-contra-uma').toJSON();
  const campos = modal.components.map((r) => r.components[0]);
  assert.deepEqual(campos.map((c) => c.custom_id), ['quem', 'relato', 'risco']);
  assert.match(campos[2].label, /Alguém está em risco agora\?/);
  assert.equal(parseRisco('sim'), true);
  assert.equal(parseRisco('não'), false);
});

test('botão Denunciar desligado é honesto; ligado abre tela efêmera', async () => {
  const desligado = interacaoFake();
  await onBotaoDenunciar(desligado, { denunciaAtiva: () => false });
  assert.match(desligado.respostas[0].content, /ainda não foram ativadas/);
  assert.equal(desligado.respostas[0].flags, 64);

  const ligado = interacaoFake();
  await onBotaoDenunciar(ligado, { denunciaAtiva: () => true });
  assert.equal(ligado.respostas[0].flags, 64);
  assert.ok(ligado.respostas[0].components.length > 0);
});

test('modal registra, alerta a direção e confirma sem expor quem denunciou', async () => {
  let alertaRecebido = null;
  const denuncia = {
    alvoNick: 'NickAlvo', alvoUserId: 'alvo-1', categoria: 'ofensa',
    severidade: 'media', texto: 'relato', riscoAgora: true,
    save: async () => {}
  };
  const interaction = interacaoFake({
    customId: 'denuncia_modal_ofensa',
    fields: {
      getTextInputValue: (id) => ({ quem: 'NickAlvo', relato: 'relato completo aqui', risco: 'sim' }[id])
    }
  });
  await onModalDenuncia(interaction, {
    resolverAlvo: async () => 'alvo-1',
    registrarDenuncia: async (dados) => {
      assert.equal(dados.riscoAgora, true);
      assert.equal(dados.alvoUserId, 'alvo-1');
      return { ok: true, denuncia };
    },
    denunciasDoAlvo: async () => [],
    enviarAlertaDirecao: async (guild, d) => { alertaRecebido = d; return { enviado: true }; }
  });
  assert.equal(alertaRecebido, denuncia);
  assert.equal(denuncia.alertaPendente, false);
  assert.match(interaction.respostas[0].content, /Denúncia recebida/);
  assert.match(interaction.respostas[0].content, /190/);
  assert.equal(interaction.respostas[0].flags, 64);
});

test('alerta sem canal vira pendência registrada, nunca post em lugar errado', async () => {
  const denuncia = {
    alvoNick: 'NickAlvo', alvoUserId: null, categoria: 'ofensa',
    severidade: 'media', texto: 'relato', riscoAgora: false,
    save: async () => {}
  };
  const interaction = interacaoFake({
    customId: 'denuncia_modal_ofensa',
    fields: {
      getTextInputValue: (id) => ({ quem: 'NickAlvo', relato: 'relato completo aqui', risco: 'não' }[id])
    }
  });
  await onModalDenuncia(interaction, {
    resolverAlvo: async () => null,
    registrarDenuncia: async () => ({ ok: true, denuncia }),
    denunciasDoAlvo: async () => [],
    enviarAlertaDirecao: async () => ({ enviado: false, motivo: 'nao-configurado' })
  });
  assert.equal(denuncia.alertaPendente, true);
  assert.match(interaction.respostas[0].content, /Denúncia recebida/);
});

function modeloLimitacaoFake() {
  const docs = [];
  const casa = (doc, filtro) => Object.entries(filtro)
    .every(([k, v]) => String(doc[k]) === String(v));
  return {
    docs,
    find: (filtro) => ({ lean: async () => docs.filter((d) => casa(d, filtro)) }),
    findOne: async (filtro) => docs.find((d) => casa(d, filtro)) || null,
    findById: async (id) => docs.find((d) => String(d._id) === String(id)) || null,
    create: async (dados) => {
      const doc = { ...dados, _id: `lim${docs.length + 1}`, save: async () => doc };
      docs.push(doc);
      return doc;
    }
  };
}

test('direção: só Administrator; lista nunca mostra hash de denunciante', () => {
  const { PermissionFlagsBits } = require('discord.js');
  assert.equal(ehDirecao({ permissions: { has: (p) => p === PermissionFlagsBits.Administrator } }), true);
  assert.equal(ehDirecao({ permissions: { has: () => false } }), false);
  assert.equal(ehDirecao(null), false);

  const texto = montarTextoLista({
    alvoRotulo: 'NickAlvo',
    denuncias: [{
      categoria: 'ofensa', severidade: 'media', status: 'ativa',
      texto: 'xingou <@123> no grupo', riscoAgora: false,
      denuncianteHash: 'hash-secreto-que-nao-aparece',
      createdAt: new Date()
    }]
  });
  assert.match(texto, /media: \*\*1\/6\*\*/);
  assert.ok(!texto.includes('hash-secreto-que-nao-aparece'));
  assert.ok(!texto.includes('<@123>'));
});

test('limitação: prazo por severidade, DM com defesa e caminho de volta completo', async () => {
  const modelo = modeloLimitacaoFake();
  const agora = new Date('2026-12-20T12:00:00Z');
  const r = await aplicarLimitacao(
    { guildId: 'g', userId: 'alvo-1', categoriaId: 'varias-contra-uma', aplicadaPor: 'direcao', agora },
    { modelo }
  );
  assert.equal(r.ok, true);
  assert.equal(r.limitacao.prazoDias, 14);
  assert.equal(r.limitacao.severidade, 'media');

  const dm = montarDmLimitacao(r.limitacao);
  assert.match(dm.content, /várias pessoas contra uma/);
  assert.match(dm.content, /defesa/i);
  assert.match(dm.content, /caminho de volta/i);
  assert.match(dm.content, /sem exposição/i);
  assert.equal(dm.components[0].components[0].data.custom_id, `denuncia_defesa_${r.limitacao._id}`);

  const duplicada = await aplicarLimitacao(
    { guildId: 'g', userId: 'alvo-1', categoriaId: 'ofensa', agora }, { modelo }
  );
  assert.equal(duplicada.codigo, 'JA_LIMITADO');

  // Desbloquear antes do caminho completo exige motivo registrado.
  const semMotivo = await desbloquear(
    { guildId: 'g', userId: 'alvo-1', por: 'direcao', agora }, { modelo, modeloDenuncia: null }
  );
  assert.equal(semMotivo.codigo, 'CAMINHO_INCOMPLETO');

  await registrarRestaurativa(
    { guildId: 'g', userId: 'alvo-1', descricao: 'ajudou iniciante', registradaPor: 'direcao', agora },
    { modelo }
  );
  const depoisDoPrazo = new Date(agora.getTime() + 15 * 86400000);
  let arquivadas = false;
  const volta = await desbloquear(
    { guildId: 'g', userId: 'alvo-1', por: 'direcao', agora: depoisDoPrazo },
    { modelo, modeloDenuncia: { updateMany: async () => { arquivadas = true; } } }
  );
  assert.equal(volta.ok, true);
  assert.equal(volta.limitacao.status, 'encerrada');
  assert.equal(arquivadas, true);

  // Reincidência dentro de 180 dias dobra o prazo.
  const deNovo = await aplicarLimitacao(
    { guildId: 'g', userId: 'alvo-1', categoriaId: 'ofensa', agora: depoisDoPrazo }, { modelo }
  );
  assert.equal(deNovo.limitacao.reincidencia, true);
  assert.equal(deNovo.limitacao.prazoDias, 28);
});

test('defesa por texto grava na limitação do próprio membro', async () => {
  const modelo = modeloLimitacaoFake();
  const { limitacao } = await aplicarLimitacao(
    { guildId: 'g', userId: 'quem-clicou', categoriaId: 'ofensa' }, { modelo }
  );
  const interaction = interacaoFake({
    customId: `denuncia_defesa_modal_${limitacao._id}`,
    guild: { id: 'g', channels: { cache: new Map(), fetch: async () => null } },
    fields: { getTextInputValue: () => 'Meu lado da história, com calma e detalhes.' }
  });
  await onModalDefesa(interaction, { modelo });
  assert.match(limitacao.defesaTexto, /Meu lado/);
  assert.match(interaction.respostas[0].content, /Defesa enviada/);
});

test('comando /denuncias é só direção e recusa quem não é Administrator', async () => {
  const json = comandoDenuncias.data.toJSON();
  assert.equal(json.name, 'denuncias');
  assert.deepEqual(
    json.options.map((o) => o.name),
    ['lista', 'limitar', 'defesas', 'restaurativa', 'desbloquear']
  );
  const interaction = interacaoFake({
    member: { permissions: { has: () => false } },
    options: { getSubcommand: () => 'lista' }
  });
  await comandoDenuncias.execute(interaction);
  assert.match(interaction.respostas[0].content, /Só a direção/);
  assert.equal(interaction.respostas[0].flags, 64);
});

test('inscrição em campeonato oficial pausa com limitação, sem expor a terceiros', async () => {
  const { garantirSemLimitacao } = require('../src/features/campeonato/services/inscricao');
  const modelo = {
    findOne: () => ({
      lean: async () => ({ status: 'ativa', fimEm: new Date('2027-01-03T12:00:00Z') })
    })
  };
  await assert.rejects(
    garantirSemLimitacao('g', ['alvo-1'], { proprioId: 'alvo-1', modelo }),
    /pausada até 03\/01\/2027/
  );
  await assert.rejects(
    garantirSemLimitacao('g', ['alvo-1'], { proprioId: 'capitao', modelo }),
    (err) => !/limita/i.test(err.message) && /direção/.test(err.message)
  );
  const semLimitacao = { findOne: () => ({ lean: async () => null }) };
  await garantirSemLimitacao('g', ['alvo-1'], { modelo: semLimitacao });
});

test('log de erro de denúncia nunca registra quem clicou', async () => {
  const registry = new InteractionRegistry();
  registry.button('hub_btn_denunciar', async () => { throw new Error('falha simulada'); });
  const logs = [];
  const original = console.error;
  console.error = (...args) => logs.push(JSON.stringify(args));
  try {
    await assert.rejects(registry.dispatch({
      isButton: () => true,
      isAnySelectMenu: () => false,
      isModalSubmit: () => false,
      customId: 'hub_btn_denunciar',
      user: { id: 'identidade-que-nao-pode-vazar' },
      guildId: 'g'
    }));
  } finally {
    console.error = original;
  }
  assert.ok(logs.length > 0);
  assert.ok(!logs.join(' ').includes('identidade-que-nao-pode-vazar'));
  assert.match(logs.join(' '), /anônimo/);
});
