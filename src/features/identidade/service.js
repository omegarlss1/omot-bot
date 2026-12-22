// Camada de identidade "Pessoa Ômega" (aprovada por Alex em 21/12/2026).
// A pessoa é a chave; Discord/WhatsApp/nick são vínculos. Regras:
// - só uma conta Discord principal ativa recebe cargos/benefícios;
// - um Discord ID pertence a uma única pessoa para sempre: tentar
//   vincular a outra pessoa é conflito manual, nunca transfere;
// - pessoa histórica existe aguardando vínculo, sem usuário falso;
// - troca de conta é auditada, antiga vira "substituída";
// - pessoaId é opaco e nunca deve ser exibido publicamente.
const crypto = require('crypto');
const PessoaOmega = require('../../db/models/pessoaOmega');
const VinculoIdentidade = require('../../db/models/vinculoIdentidade');
const AuditoriaIdentidade = require('../../db/models/auditoriaIdentidade');

function gerarPessoaId() {
  return `p_${crypto.randomUUID().replace(/-/g, '')}`;
}

async function auditar(modelos, dados) {
  try { await modelos.Auditoria.create(dados); } catch { /* auditoria nunca derruba fluxo */ }
}

function modelosPadrao() {
  return { Pessoa: PessoaOmega, Vinculo: VinculoIdentidade, Auditoria: AuditoriaIdentidade };
}

async function buscarVinculo(modelos, guildId, provedor, idExterno) {
  return modelos.Vinculo.findOne({ guildId, provedor, idExterno: String(idExterno) }).lean();
}

// Garante pessoa para um Discord ID: se já vinculado, devolve a pessoa;
// senão cria pessoa nova + vínculo principal. Idempotente.
async function garantirPessoaDiscord({ guildId, discordId, nomeExibicao = null }, modelos = modelosPadrao()) {
  const existente = await buscarVinculo(modelos, guildId, 'discord', discordId);
  if (existente) return { pessoaId: existente.pessoaId, criada: false, vinculo: existente };
  const pessoaId = gerarPessoaId();
  await modelos.Pessoa.create({ guildId, pessoaId, nomeExibicao, status: 'ativa' });
  const vinculo = await modelos.Vinculo.create({
    guildId, pessoaId, provedor: 'discord', idExterno: String(discordId),
    principal: true, status: 'ativa', metodoVerificacao: 'migracao-ou-primeiro-uso'
  });
  await auditar(modelos, { guildId, pessoaId, acao: 'pessoa-criada-via-discord' });
  return { pessoaId, criada: true, vinculo };
}

async function pessoaDoDiscord({ guildId, discordId }, modelos = modelosPadrao()) {
  // Sem conexão (testes), não pendura: devolve null e o chamador usa fallback.
  if (modelos === undefined || (modelos.Vinculo && modelos.Vinculo.db && modelos.Vinculo.db.readyState !== 1)) return null;
  const vinculo = await buscarVinculo(modelos, guildId, 'discord', discordId);
  return vinculo ? vinculo.pessoaId : null;
}

async function ehPrincipalAtiva({ guildId, discordId }, modelos = modelosPadrao()) {
  const vinculo = await buscarVinculo(modelos, guildId, 'discord', discordId);
  return Boolean(vinculo && vinculo.principal && vinculo.status === 'ativa');
}

// Vincula conta extra. Se o idExterno já pertence a outra pessoa:
// conflito manual — retorna erro, não transfere nada.
async function vincularConta({ guildId, pessoaId, provedor, idExterno, principal = false, metodoVerificacao = null, atorId = null }, modelos = modelosPadrao()) {
  const existente = await buscarVinculo(modelos, guildId, provedor, idExterno);
  if (existente && existente.pessoaId !== pessoaId) {
    await auditar(modelos, { guildId, pessoaId, acao: 'conflito-vinculo-manual', detalhe: provedor, atorId });
    return { ok: false, motivo: 'conflito-manual' };
  }
  if (existente) return { ok: true, vinculo: existente, jaExistia: true };
  if (principal) {
    const atual = await modelos.Vinculo.findOne({ guildId, pessoaId, provedor, principal: true, status: 'ativa' }).lean();
    if (atual) return { ok: false, motivo: 'ja-tem-principal-ativa' };
  }
  const vinculo = await modelos.Vinculo.create({
    guildId, pessoaId, provedor, idExterno: String(idExterno),
    principal, status: principal ? 'ativa' : 'secundaria', metodoVerificacao
  });
  await auditar(modelos, { guildId, pessoaId, acao: 'conta-vinculada', detalhe: provedor, atorId });
  return { ok: true, vinculo };
}

// Troca de conta Discord: antiga substituída, nova principal, auditado.
async function trocarContaDiscord({ guildId, pessoaId, novoDiscordId, metodoVerificacao, atorId = null }, modelos = modelosPadrao()) {
  const existente = await buscarVinculo(modelos, guildId, 'discord', novoDiscordId);
  if (existente && existente.pessoaId !== pessoaId) {
    await auditar(modelos, { guildId, pessoaId, acao: 'conflito-troca-manual', atorId });
    return { ok: false, motivo: 'conflito-manual' };
  }
  const antiga = await modelos.Vinculo.findOne({ guildId, pessoaId, provedor: 'discord', principal: true, status: 'ativa' }).lean();
  if (antiga && typeof modelos.Vinculo.updateOne === 'function') {
    await modelos.Vinculo.updateOne(
      { guildId, provedor: 'discord', idExterno: antiga.idExterno },
      { $set: { principal: false, status: 'substituida', desvinculadoEm: new Date() } }
    );
  }
  let vinculo = existente;
  if (!vinculo) {
    vinculo = await modelos.Vinculo.create({
      guildId, pessoaId, provedor: 'discord', idExterno: String(novoDiscordId),
      principal: true, status: 'ativa', metodoVerificacao
    });
  } else if (typeof modelos.Vinculo.updateOne === 'function') {
    await modelos.Vinculo.updateOne(
      { guildId, provedor: 'discord', idExterno: String(novoDiscordId) },
      { $set: { principal: true, status: 'ativa' } }
    );
  }
  await auditar(modelos, { guildId, pessoaId, acao: 'troca-conta-discord', detalhe: metodoVerificacao, atorId });
  return { ok: true, vinculo };
}

async function criarPessoaHistorica({ guildId, nomeExibicao, aliases = [] }, modelos = modelosPadrao()) {
  const pessoaId = gerarPessoaId();
  const pessoa = await modelos.Pessoa.create({ guildId, pessoaId, nomeExibicao, status: 'historica', aliases });
  await auditar(modelos, { guildId, pessoaId, acao: 'pessoa-historica-criada' });
  return pessoa;
}

// Migração idempotente: para cada (guildId,userId) distinto das
// coleções legadas, garante pessoa e carimba pessoaId onde faltar.
// Reversível em desenho: só adiciona coleções/campos novos.
async function migrarIdentidades({ colecoes }, modelos = modelosPadrao()) {
  let pessoasCriadas = 0; let registrosCarimbados = 0;
  for (const colecao of colecoes) {
    const pares = await colecao.distinctPares();
    for (const { guildId, userId } of pares) {
      if (!guildId || !userId) continue;
      const { pessoaId, criada } = await garantirPessoaDiscord({ guildId, discordId: userId }, modelos);
      if (criada) pessoasCriadas += 1;
      registrosCarimbados += await colecao.carimbar({ guildId, userId, pessoaId });
    }
  }
  return { pessoasCriadas, registrosCarimbados };
}

module.exports = {
  gerarPessoaId, garantirPessoaDiscord, pessoaDoDiscord, ehPrincipalAtiva,
  vincularConta, trocarContaDiscord, criarPessoaHistorica, migrarIdentidades
};
