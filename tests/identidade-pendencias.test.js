const test = require('node:test');
const assert = require('node:assert/strict');
process.env.TOKEN ||= 't'; process.env.MONGODB_URI ||= 'mongodb://x';
process.env.CLIENT_ID ||= 'c'; process.env.GUILD_ID ||= 'g';
const svc = require('../src/features/identidade/service');
const { importarHistoricas, validarDataset } = require('../src/features/identidade/importador');
const { calcularRanking } = require('../src/features/rankings/service');
const { buildConta, buildTroca } = require('../src/features/identidade/interactions');
const exemplo = require('./fixtures/pessoas-historicas-exemplo.json');

function modeloFake() {
  const docs = []; let seq = 0;
  const casa = (doc, filtro) => Object.entries(filtro).every(([k, v]) => String(doc[k]) === String(v));
  return {
    docs,
    findOne: (filtro) => ({ lean: async () => docs.find((d) => casa(d, filtro)) || null }),
    find: (filtro) => ({ lean: async () => docs.filter((d) => casa(d, filtro)) }),
    create: async (dados) => { const doc = { _id: `id${++seq}`, ...dados }; docs.push(doc); return doc; },
    updateOne: async (filtro, { $set }) => {
      const doc = docs.find((d) => casa(d, filtro));
      if (doc) Object.assign(doc, $set);
      return { modifiedCount: doc ? 1 : 0 };
    }
  };
}
const modelos = () => ({ Pessoa: modeloFake(), Vinculo: modeloFake(), Auditoria: modeloFake(), Solicitacao: modeloFake(), Historico: modeloFake() });

test('troca por código da conta antiga; secundária não gera', async () => {
  const m = modelos();
  const { pessoaId } = await svc.garantirPessoaDiscord({ guildId: 'g1', discordId: '111111111111111111' }, m);
  const { codigo } = await svc.gerarCodigoTroca({ guildId: 'g1', discordId: '111111111111111111' }, m);
  assert.ok(codigo);
  const r = await svc.usarCodigoTroca({ guildId: 'g1', novoDiscordId: '222222222222222222', codigo }, m);
  assert.equal(r.ok, true);
  assert.equal(await svc.ehPrincipalAtiva({ guildId: 'g1', discordId: '222222222222222222' }, m), true);
  assert.equal(await svc.pessoaDoDiscord({ guildId: 'g1', discordId: '111111111111111111' }, m), pessoaId);
  assert.equal((await svc.usarCodigoTroca({ guildId: 'g1', novoDiscordId: '333333333333333333', codigo }, m)).ok, false);
});

test('reivindicação só transfere com aprovação humana; fusão auditada', async () => {
  const m = modelos();
  await importarHistoricas({ guildId: 'g1', dataset: exemplo }, m);
  await svc.garantirPessoaDiscord({ guildId: 'g1', discordId: '999' }, m);
  const sol = await svc.criarSolicitacao({ guildId: 'g1', tipo: 'reivindicacao', solicitanteDiscordId: '999', nickHistorico: 'ficticia', nickAtualJogo: 'ficticia2', prova: 'sou eu', evidencias: ['reconhecimento-direcao', 'controle-nick-jogo'] }, m);
  assert.ok(sol.pessoaAlvoId);
  // Antes da decisão, nada colou:
  assert.notEqual(await svc.pessoaDoDiscord({ guildId: 'g1', discordId: '999' }, m), sol.pessoaAlvoId);
  const r = await svc.decidirSolicitacao({ guildId: 'g1', solicitacaoId: sol._id, aprovar: true, atorId: 'admin' }, m);
  assert.equal(r.ok, true);
  assert.equal(await svc.pessoaDoDiscord({ guildId: 'g1', discordId: '999' }, m), sol.pessoaAlvoId);
  assert.equal(m.Pessoa.docs.find((p) => p.pessoaId === sol.pessoaAlvoId).status, 'ativa');
  assert.ok(m.Auditoria.docs.some((a) => a.acao === 'fusao-reivindicacao'));
});

test('importador idempotente, histórico aguardando vínculo, sem usuário falso', async () => {
  const m = modelos();
  const r1 = await importarHistoricas({ guildId: 'g1', dataset: exemplo }, m);
  const r2 = await importarHistoricas({ guildId: 'g1', dataset: exemplo }, m);
  assert.deepEqual([r1.criadas, r2.criadas, r2.existentes], [1, 0, 1]);
  assert.equal(m.Pessoa.docs.length, 1);
  assert.equal(m.Pessoa.docs[0].status, 'historica');
  assert.equal(m.Historico.docs.length, 1);
  assert.equal(m.Vinculo.docs.filter((v) => v.provedor === 'discord').length, 0);
  assert.ok(validarDataset({}).length > 0);
});

test('ranking por pessoa: secundária não duplica, troca não racha', () => {
  const mapa = new Map([['111111111111111111', 'p1'], ['222222222222222222', 'p1'], ['333333333333333333', 'p2']]);
  const times = new Map([
    ['t1', { campeonatoId: 'c1', posicaoFinal: 1, jogadores: [{ userId: '111111111111111111' }, { userId: '222222222222222222' }] }],
    ['t2', { campeonatoId: 'c1', posicaoFinal: 2, jogadores: [{ userId: '333333333333333333' }] }]
  ]);
  const linhas = calcularRanking({
    partidas: [{ status: 'FINALIZADA', timeA: 't1', timeB: 't2', vencedorId: 't1', updatedAt: new Date('2026-06-01') }],
    times, campeonatos: new Map([['c1', { status: 'FINALIZADO', dataEvento: new Date('2026-06-01') }]]),
    temporada: 2026, mapaPessoas: mapa
  });
  assert.equal(linhas.length, 2);
  assert.equal(linhas[0].pessoaId, 'p1');
  assert.equal(linhas[0].vitorias, 1);
  assert.equal(linhas[0].titulos, 1);
  assert.equal(linhas[0].participacoes, 1);
});

test('telas do hub sem ID interno/telefone exposto', () => {
  const texto = JSON.stringify([buildConta(), buildTroca()]);
  assert.ok(!/p_[a-f0-9]{16}/.test(texto));
  assert.ok(texto.includes('Conta e histórico') || texto.includes('histórico'));
});

test('protocolo: pódio exige 2 evidências; conflito congela', async () => {
  const m = modelos();
  await importarHistoricas({ guildId: 'g1', dataset: exemplo }, m); // colocação 1
  await svc.garantirPessoaDiscord({ guildId: 'g1', discordId: '999' }, m);
  await svc.garantirPessoaDiscord({ guildId: 'g1', discordId: '888' }, m);
  const a = await svc.criarSolicitacao({ guildId: 'g1', tipo: 'reivindicacao', solicitanteDiscordId: '999', nickHistorico: 'ficticia', nickAtualJogo: 'ficticia2', evidencias: ['reconhecimento-direcao'] }, m);
  const semDuas = await svc.decidirSolicitacao({ guildId: 'g1', solicitacaoId: a._id, aprovar: true, atorId: 'admin' }, m);
  assert.equal(semDuas.motivo, 'evidencias-insuficientes-podio');
  await svc.criarSolicitacao({ guildId: 'g1', tipo: 'reivindicacao', solicitanteDiscordId: '888', nickHistorico: 'ficticia', nickAtualJogo: 'outra', evidencias: ['x', 'y'] }, m);
  const congelado = await svc.decidirSolicitacao({ guildId: 'g1', solicitacaoId: a._id, aprovar: true, atorId: 'admin', evidenciasConfirmadas: ['controle-nick-jogo'] }, m);
  assert.equal(congelado.motivo, 'conflito-congelado');
  const resolvido = await svc.decidirSolicitacao({ guildId: 'g1', solicitacaoId: a._id, aprovar: true, atorId: 'admin', evidenciasConfirmadas: ['controle-nick-jogo'], resolverConflito: true }, m);
  assert.equal(resolvido.ok, true);
  const disputa = await svc.desvincularDisputa({ guildId: 'g1', pessoaId: a.pessoaAlvoId, discordId: '999', atorId: 'admin' }, m);
  assert.equal(disputa.ok, true);
  assert.equal(m.Pessoa.docs.find((p) => p.pessoaId === a.pessoaAlvoId).status, 'historica');
});

test('caminho A: busca por alias, fundamento, título exige duas evidências', async () => {
  const m = modelos();
  await importarHistoricas({ guildId: 'g1', dataset: exemplo }, m);
  await svc.garantirPessoaDiscord({ guildId: 'g1', discordId: '999' }, m);
  const achadas = await svc.buscarHistoricas({ guildId: 'g1', termo: 'ficticia' }, m);
  assert.equal(achadas.length, 1);
  assert.equal(achadas[0].titulos, 1);
  assert.equal(achadas[0].bloqueada, false);
  const uma = await svc.vincularManualDirecao({ guildId: 'g1', discordId: '999', pessoaId: achadas[0].pessoaId, fundamentos: ['reconheco-pessoalmente'], atorId: 'alex' }, m);
  assert.equal(uma.motivo, 'evidencias-insuficientes-podio');
  const duas = await svc.vincularManualDirecao({ guildId: 'g1', discordId: '999', pessoaId: achadas[0].pessoaId, fundamentos: ['reconheco-pessoalmente', 'whatsapp-conhecido'], atorId: 'alex' }, m);
  assert.equal(duas.ok, true);
  assert.equal(await svc.pessoaDoDiscord({ guildId: 'g1', discordId: '999' }, m), achadas[0].pessoaId);
  assert.ok(m.Auditoria.docs.some((a) => a.acao === 'vinculo-manual-direcao' && a.detalhe.includes('reconheco-pessoalmente')));
  const conflito = await svc.vincularManualDirecao({ guildId: 'g1', discordId: '888', pessoaId: achadas[0].pessoaId, fundamentos: ['reconheco-pessoalmente', 'aval-vinculado'], atorId: 'alex' }, m);
  assert.equal(conflito.motivo, 'ja-vinculada-conflito');
});
