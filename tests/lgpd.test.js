const test = require('node:test');
const assert = require('node:assert/strict');
const {
  minimizarNascimento, migrarPerfisLgpd, registrarConsentimentoFoto,
  apagarFotoBanner, fotoBannerUtilizavel, usoAutoavaliacaoPermitido,
  aplicarSaida, ehMenor, localizacaoPermitida, ESCOLHA_PADRAO_FORA_DO_BOT
} = require('../src/features/lgpd/service');
const { buildEmbedFicha, buildEmbedAvaliacao } = require('../src/features/perfil/embeds');
const { payloadPrivacidade } = require('../src/features/lgpd/interactions');

test('nascimento: só ano/idade, data exata minimizada, menor de 13 recusado', () => {
  const agora = new Date('2026-12-21T12:00:00Z');
  assert.deepEqual(minimizarNascimento('2001', agora), { ok: true, anoNascimento: 2001, idade: 25 });
  assert.equal(minimizarNascimento('15/03/2001', agora).anoNascimento, 2001);
  assert.equal(minimizarNascimento('2020', agora).ok, false);
});

test('migração idempotente apaga data exata', async () => {
  const docs = [{ _id: 1, dataNascimento: '2000-01-01', idade: 0 }];
  const modelo = {
    find: () => ({ lean: async () => docs.filter((d) => d.dataNascimento) }),
    updateOne: async (q, u) => { const d = docs[0]; Object.assign(d, u.$set); delete d.dataNascimento; }
  };
  assert.equal((await migrarPerfisLgpd(modelo)).migrados, 1);
  assert.equal(docs[0].anoNascimento, 2000);
  assert.equal('dataNascimento' in docs[0], false);
  assert.equal((await migrarPerfisLgpd(modelo)).migrados, 0);
});

test('nome real não aparece por padrão; nick é identidade', () => {
  const perfil = { nick_principal: 'Alxso', nomeComum: 'Flavio', anoNascimento: 2001, estado: 'SP', pais: 'Brasil' };
  const texto = JSON.stringify(buildEmbedFicha(perfil, null).toJSON());
  assert.equal(texto.includes('Flavio'), false);
  assert.equal(texto.includes('ALXSO'), true);
});

test('foto banner: consentimento revogável apaga arquivo', async () => {
  const perfil = {};
  registrarConsentimentoFoto(perfil, 'arquivo-1');
  assert.equal(fotoBannerUtilizavel(perfil), true);
  let apagado = null;
  await apagarFotoBanner(perfil, async (ref) => { apagado = ref; });
  assert.equal(apagado, 'arquivo-1');
  assert.equal(fotoBannerUtilizavel(perfil), false);
  assert.equal(perfil.fotoBanner.fonte, 'avatar-discord');
});

test('autoavaliação: finalidade travada e visibilidade', () => {
  assert.equal(usoAutoavaliacaoPermitido('autoavaliacao-carta-perfil'), true);
  assert.equal(usoAutoavaliacaoPermitido('balanceamento'), false);
  const oculto = buildEmbedAvaliacao({ nick_principal: 'Alxso', avaliacaoVisivel: false }, null).toJSON();
  assert.match(oculto.description, /não mostrar/);
  const dono = buildEmbedAvaliacao({ nick_principal: 'Alxso', avaliacaoVisivel: false }, null, { dono: true }).toJSON();
  assert.match(dono.description, /autoavaliação/i);
});

function modelosFake() {
  const chamadas = [];
  const mk = (nome) => ({
    findOne: () => ({ lean: async () => ({ nick_principal: 'Alxso' }) }),
    deleteMany: async () => chamadas.push(`${nome}:delete`),
    updateMany: async (q, u) => chamadas.push(`${nome}:update:${JSON.stringify(u.$set)}`),
    create: async (d) => chamadas.push(`${nome}:create:${d.detalhe}`)
  });
  return { chamadas, modelos: { Pessoa: mk('pessoa'), Vinculo: mk('vinculo'), Perfil: mk('perfil'), Avaliacao: mk('avaliacao'), Auditoria: mk('auditoria') } };
}

test('saída anonimizar: vínculos fora, histórico nome da época + Ω, escolha registrada', async () => {
  const { chamadas, modelos } = modelosFake();
  const r = await aplicarSaida({ guildId: 'g', pessoaId: 'p1', userId: 'u1', escolha: 'anonimizar-historico' }, modelos);
  assert.equal(r.podeMudarDeIdeia, true);
  assert.ok(chamadas.includes('vinculo:delete'));
  assert.ok(chamadas.some((c) => c.includes('Alxso Ω')));
  assert.ok(chamadas.some((c) => c.includes('saidaEscolha')));
});

test('saída apagar tudo e padrão fora do bot', async () => {
  const { chamadas, modelos } = modelosFake();
  await aplicarSaida({ guildId: 'g', pessoaId: 'p1', userId: 'u1', escolha: 'apagar-tudo' }, modelos);
  assert.ok(chamadas.includes('pessoa:delete'));
  assert.equal(ESCOLHA_PADRAO_FORA_DO_BOT, 'anonimizar-historico');
});

test('menor: sem foto obrigatória, localização só estado/país; tela de saída tem select', () => {
  assert.equal(ehMenor({ anoNascimento: new Date().getFullYear() - 15 }), true);
  assert.equal(localizacaoPermitida({ estado: 'SP', pais: 'Brasil' }).fotoObrigatoria, false);
  const payload = payloadPrivacidade({});
  assert.match(payload.content, /mudar de ideia/);
  assert.equal(payload.components[0].components[0].options.length, 3);
});
