const test = require('node:test');
const assert = require('node:assert/strict');
process.env.TOKEN ||= 't'; process.env.MONGODB_URI ||= 'mongodb://x';
process.env.CLIENT_ID ||= 'c'; process.env.GUILD_ID ||= 'g';

const {
  garantirPessoaDiscord, pessoaDoDiscord, ehPrincipalAtiva, vincularConta,
  trocarContaDiscord, criarPessoaHistorica, migrarIdentidades
} = require('../src/features/identidade/service');

function modeloFake() {
  const docs = [];
  const casa = (doc, filtro) => Object.entries(filtro).every(([k, v]) => String(doc[k]) === String(v));
  return {
    docs,
    findOne: (filtro) => ({ lean: async () => docs.find((d) => casa(d, filtro)) || null }),
    create: async (dados) => { const doc = { ...dados }; docs.push(doc); return doc; },
    updateOne: async (filtro, { $set }) => {
      const doc = docs.find((d) => casa(d, filtro));
      if (doc) Object.assign(doc, $set);
      return { modifiedCount: doc ? 1 : 0 };
    }
  };
}
const modelos = () => ({ Pessoa: modeloFake(), Vinculo: modeloFake(), Auditoria: modeloFake() });

test('garantir pessoa é idempotente e principal ativa', async () => {
  const m = modelos();
  const a = await garantirPessoaDiscord({ guildId: 'g1', discordId: '111' }, m);
  const b = await garantirPessoaDiscord({ guildId: 'g1', discordId: '111' }, m);
  assert.equal(a.pessoaId, b.pessoaId);
  assert.equal(b.criada, false);
  assert.equal(m.Pessoa.docs.length, 1);
  assert.equal(await ehPrincipalAtiva({ guildId: 'g1', discordId: '111' }, m), true);
  assert.equal(await pessoaDoDiscord({ guildId: 'g1', discordId: '999' }, m), null);
});

test('secundária não vira principal nem duplica; conflito é manual', async () => {
  const m = modelos();
  const { pessoaId } = await garantirPessoaDiscord({ guildId: 'g1', discordId: '111' }, m);
  const sec = await vincularConta({ guildId: 'g1', pessoaId, provedor: 'discord', idExterno: '222' }, m);
  assert.equal(sec.ok, true);
  assert.equal(await ehPrincipalAtiva({ guildId: 'g1', discordId: '222' }, m), false);
  const outra = await garantirPessoaDiscord({ guildId: 'g1', discordId: '333' }, m);
  const conflito = await vincularConta({ guildId: 'g1', pessoaId: outra.pessoaId, provedor: 'discord', idExterno: '111' }, m);
  assert.deepEqual(conflito, { ok: false, motivo: 'conflito-manual' });
  assert.equal(await pessoaDoDiscord({ guildId: 'g1', discordId: '111' }, m), pessoaId);
});

test('troca de conta substitui antiga, nova principal, auditada', async () => {
  const m = modelos();
  const { pessoaId } = await garantirPessoaDiscord({ guildId: 'g1', discordId: '111' }, m);
  const r = await trocarContaDiscord({ guildId: 'g1', pessoaId, novoDiscordId: '444', metodoVerificacao: 'aprovacao-direcao', atorId: 'admin' }, m);
  assert.equal(r.ok, true);
  assert.equal(await ehPrincipalAtiva({ guildId: 'g1', discordId: '444' }, m), true);
  assert.equal(await ehPrincipalAtiva({ guildId: 'g1', discordId: '111' }, m), false);
  assert.equal(m.Vinculo.docs.find((v) => v.idExterno === '111').status, 'substituida');
  assert.ok(m.Auditoria.docs.some((a) => a.acao === 'troca-conta-discord'));
});

test('pessoa histórica aguardando vínculo, sem conta falsa', async () => {
  const m = modelos();
  const p = await criarPessoaHistorica({ guildId: 'g1', nomeExibicao: 'Lenda 2024', aliases: [{ nome: 'lenda', fonte: 'CopaFácil' }] }, m);
  assert.equal(p.status, 'historica');
  assert.equal(m.Vinculo.docs.length, 0);
});

test('migração idempotente carimba sem duplicar pessoa', async () => {
  const m = modelos();
  const registros = [
    { guildId: 'g1', userId: '111', pessoaId: null },
    { guildId: 'g1', userId: '111', pessoaId: null },
    { guildId: 'g1', userId: '222', pessoaId: null }
  ];
  const colecao = {
    distinctPares: async () => [{ guildId: 'g1', userId: '111' }, { guildId: 'g1', userId: '222' }],
    carimbar: async ({ userId, pessoaId }) => {
      let n = 0;
      for (const r of registros) if (r.userId === userId && !r.pessoaId) { r.pessoaId = pessoaId; n += 1; }
      return n;
    }
  };
  const r1 = await migrarIdentidades({ colecoes: [colecao] }, m);
  const r2 = await migrarIdentidades({ colecoes: [colecao] }, m);
  assert.equal(r1.pessoasCriadas, 2);
  assert.equal(r2.pessoasCriadas, 0);
  assert.equal(r2.registrosCarimbados, 0);
  assert.ok(registros.every((r) => r.pessoaId));
});
