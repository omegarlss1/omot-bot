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
const SolicitacaoIdentidade = require('../../db/models/solicitacaoIdentidade');
const HistoricoPessoa = require('../../db/models/historicoPessoa');

function gerarPessoaId() {
  return `p_${crypto.randomUUID().replace(/-/g, '')}`;
}

async function auditar(modelos, dados) {
  try { await modelos.Auditoria.create(dados); } catch { /* auditoria nunca derruba fluxo */ }
}

function modelosPadrao() {
  return { Pessoa: PessoaOmega, Vinculo: VinculoIdentidade, Auditoria: AuditoriaIdentidade, Solicitacao: SolicitacaoIdentidade, Historico: HistoricoPessoa };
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


// --- Resolução por pessoa (rankings/campeonatos) ---
async function mapaPessoasDiscord({ guildId }, modelos = modelosPadrao()) {
  const mapa = new Map();
  if (!modelos.Vinculo.find) return mapa;
  const q = modelos.Vinculo.find({ guildId, provedor: 'discord' });
  const vinculos = q.lean ? await q.lean() : await q;
  for (const v of vinculos || []) mapa.set(String(v.idExterno), v.pessoaId);
  return mapa;
}
async function idsDiscordDaPessoa({ guildId, pessoaId }, modelos = modelosPadrao()) {
  if (!pessoaId || !modelos.Vinculo.find) return [];
  const q = modelos.Vinculo.find({ guildId, pessoaId, provedor: 'discord' });
  const vinculos = q.lean ? await q.lean() : await q;
  return (vinculos || []).map((v) => String(v.idExterno));
}
async function idsEquivalentesDiscord({ guildId, discordId }, modelos = modelosPadrao()) {
  const pessoaId = await pessoaDoDiscord({ guildId, discordId }, modelos);
  if (!pessoaId) return [String(discordId)];
  const ids = await idsDiscordDaPessoa({ guildId, pessoaId }, modelos);
  return [...new Set([String(discordId), ...ids])];
}

// --- Troca de conta: código da conta antiga OU aprovação da direção ---
function hashCodigo(codigo) { return crypto.createHash('sha256').update(String(codigo)).digest('hex'); }
async function gerarCodigoTroca({ guildId, discordId }, modelos = modelosPadrao()) {
  const pessoaId = await pessoaDoDiscord({ guildId, discordId }, modelos);
  if (!pessoaId) return { ok: false, motivo: 'sem-pessoa' };
  if (!(await ehPrincipalAtiva({ guildId, discordId }, modelos))) return { ok: false, motivo: 'nao-principal' };
  const codigo = crypto.randomBytes(4).toString('hex').toUpperCase();
  await modelos.Solicitacao.create({ guildId, tipo: 'codigo-troca', solicitanteDiscordId: String(discordId), pessoaId, codigoHash: hashCodigo(codigo), status: 'pendente', expiraEm: new Date(Date.now() + 30 * 60 * 1000) });
  await auditar(modelos, { guildId, pessoaId, acao: 'codigo-troca-gerado' });
  return { ok: true, codigo };
}
async function usarCodigoTroca({ guildId, novoDiscordId, codigo }, modelos = modelosPadrao()) {
  const sol = await modelos.Solicitacao.findOne({ guildId, tipo: 'codigo-troca', codigoHash: hashCodigo(String(codigo || '').trim().toUpperCase()), status: 'pendente' }).lean();
  if (!sol) return { ok: false, motivo: 'codigo-invalido' };
  if (sol.expiraEm && new Date(sol.expiraEm) < new Date()) return { ok: false, motivo: 'codigo-expirado' };
  const r = await trocarContaDiscord({ guildId, pessoaId: sol.pessoaId, novoDiscordId, metodoVerificacao: 'codigo-conta-antiga' }, modelos);
  if (r.ok && modelos.Solicitacao.updateOne) {
    await modelos.Solicitacao.updateOne({ guildId, codigoHash: sol.codigoHash }, { $set: { status: 'usada', decididoEm: new Date() } });
  }
  return r;
}
async function criarSolicitacao({ guildId, tipo, solicitanteDiscordId, nickHistorico = null, nickAtualJogo = null, prova = null, evidencias = [] }, modelos = modelosPadrao()) {
  const pessoaId = await pessoaDoDiscord({ guildId, discordId: solicitanteDiscordId }, modelos);
  let pessoaAlvoId = null;
  if (tipo === 'reivindicacao' && nickHistorico && modelos.Pessoa.find) {
    const alvo = normalizarNick(nickHistorico);
    const q = modelos.Pessoa.find({ guildId, status: 'historica' });
    const historicas = q.lean ? await q.lean() : await q;
    const achada = (historicas || []).find((p) => normalizarNick(p.nomeExibicao) === alvo
      || (p.aliases || []).some((a) => normalizarNick(a.nome) === alvo));
    // Nick parecido/exato só localiza candidato: nada transfere sem
    // validação humana (decidirSolicitacao pela direção).
    if (achada) pessoaAlvoId = achada.pessoaId;
  }
  const sol = await modelos.Solicitacao.create({ guildId, tipo, solicitanteDiscordId: String(solicitanteDiscordId), pessoaId, pessoaAlvoId, nickHistorico, nickAtualJogo, prova, evidencias, status: 'pendente' });
  await auditar(modelos, { guildId, pessoaId, acao: `solicitacao-${tipo}` });
  return sol;
}
function normalizarNick(n) { return String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

// Decisão da direção (Alex/ADM). Aprovar troca: conta do solicitante
// vira principal da pessoa dele. Aprovar reivindicação: histórico
// funde na pessoa histórica (sobrevivente), conta vira principal
// dela, pessoa anterior arquivada — tudo auditado, reversível no
// registro. Conflito com outra pessoa nunca transfere automático.
async function decidirSolicitacao({ guildId, solicitacaoId, aprovar, atorId, evidenciasConfirmadas = [], resolverConflito = false }, modelos = modelosPadrao()) {
  const sol = await modelos.Solicitacao.findOne({ guildId, _id: solicitacaoId }).lean()
    || (modelos.Solicitacao.docs || []).find((d) => String(d._id) === String(solicitacaoId));
  if (!sol || sol.status !== 'pendente') return { ok: false, motivo: 'nao-pendente' };
  const fechar = async (status) => {
    if (modelos.Solicitacao.updateOne) await modelos.Solicitacao.updateOne({ guildId, _id: sol._id }, { $set: { status, decididoPor: atorId, decididoEm: new Date() } });
    else Object.assign(sol, { status, decididoPor: atorId });
  };
  if (!aprovar) { await fechar('recusada'); await auditar(modelos, { guildId, pessoaId: sol.pessoaId, acao: 'solicitacao-recusada', detalhe: sol.tipo, atorId }); return { ok: true, status: 'recusada' }; }
  // Protocolo de reivindicação (proposta 21/12/2026): conflito entre
  // dois reivindicantes congela — primeiro a chegar não ganha; Alex
  // decide com resolverConflito. Pódio/título exige 2 evidências
  // independentes confirmadas pela direção; sem pódio, declaração +
  // nick atual no jogo + sem conflito basta.
  if (sol.tipo === 'reivindicacao' && sol.pessoaAlvoId && modelos.Solicitacao.find) {
    const q = modelos.Solicitacao.find({ guildId, tipo: 'reivindicacao', pessoaAlvoId: sol.pessoaAlvoId, status: 'pendente' });
    const pendentes = q.lean ? await q.lean() : await q;
    const outras = (pendentes || []).filter((o) => String(o._id) !== String(sol._id)
      && String(o.solicitanteDiscordId) !== String(sol.solicitanteDiscordId));
    if (outras.length && !resolverConflito) return { ok: false, motivo: 'conflito-congelado' };
    if (modelos.Historico?.find) {
      const qh = modelos.Historico.find({ guildId, pessoaId: sol.pessoaAlvoId });
      const feitos = qh.lean ? await qh.lean() : await qh;
      const temPodio = (feitos || []).some((f) => f.colocacao && f.colocacao <= 3);
      const evid = new Set([...(sol.evidencias || []), ...evidenciasConfirmadas].filter(Boolean));
      if (temPodio && evid.size < 2) return { ok: false, motivo: 'evidencias-insuficientes-podio' };
      if (!temPodio && !sol.nickAtualJogo) return { ok: false, motivo: 'falta-nick-atual-jogo' };
    }
  }
  let r;
  if (sol.tipo === 'troca-aprovacao') {
    // Solicitante é a conta NOVA; pessoa alvo vem do nick/prova validado
    // pela direção e gravado em pessoaAlvoId, ou a própria pessoa.
    const pessoaId = sol.pessoaAlvoId || sol.pessoaId;
    if (!pessoaId) return { ok: false, motivo: 'sem-pessoa-alvo' };
    r = await trocarContaDiscord({ guildId, pessoaId, novoDiscordId: sol.solicitanteDiscordId, metodoVerificacao: 'aprovacao-direcao', atorId }, modelos);
  } else if (sol.tipo === 'reivindicacao') {
    if (!sol.pessoaAlvoId) return { ok: false, motivo: 'historico-nao-localizado' };
    const atual = await buscarVinculo(modelos, guildId, 'discord', sol.solicitanteDiscordId);
    if (atual && atual.pessoaId !== sol.pessoaAlvoId && modelos.Vinculo.updateOne) {
      await modelos.Vinculo.updateOne({ guildId, provedor: 'discord', idExterno: String(sol.solicitanteDiscordId) },
        { $set: { pessoaId: sol.pessoaAlvoId, principal: true, status: 'ativa', metodoVerificacao: 'reivindicacao-validada' } });
      if (modelos.Pessoa.updateOne) await modelos.Pessoa.updateOne({ guildId, pessoaId: atual.pessoaId }, { $set: { status: 'arquivada' } });
      await auditar(modelos, { guildId, pessoaId: sol.pessoaAlvoId, acao: 'fusao-reivindicacao', detalhe: atual.pessoaId, atorId });
    } else if (!atual) {
      await vincularConta({ guildId, pessoaId: sol.pessoaAlvoId, provedor: 'discord', idExterno: sol.solicitanteDiscordId, principal: true, metodoVerificacao: 'reivindicacao-validada', atorId }, modelos);
    }
    if (modelos.Pessoa.updateOne) await modelos.Pessoa.updateOne({ guildId, pessoaId: sol.pessoaAlvoId }, { $set: { status: 'ativa' } });
    r = { ok: true };
  } else return { ok: false, motivo: 'tipo-invalido' };
  if (!r.ok) return r;
  await fechar('aprovada');
  await auditar(modelos, { guildId, pessoaId: sol.pessoaAlvoId || sol.pessoaId, acao: 'solicitacao-aprovada', detalhe: sol.tipo, atorId });
  return { ok: true, status: 'aprovada' };
}

// Disputa posterior: desvincula impostor e devolve histórico a
// aguardando vínculo, auditado (sanção é decisão da direção).
async function desvincularDisputa({ guildId, pessoaId, discordId, atorId }, modelos = modelosPadrao()) {
  const vinculo = await buscarVinculo(modelos, guildId, 'discord', discordId);
  if (!vinculo || vinculo.pessoaId !== pessoaId) return { ok: false, motivo: 'vinculo-nao-encontrado' };
  if (modelos.Vinculo.updateOne) await modelos.Vinculo.updateOne(
    { guildId, provedor: 'discord', idExterno: String(discordId) },
    { $set: { principal: false, status: 'revogada', desvinculadoEm: new Date() } });
  if (modelos.Pessoa.updateOne) await modelos.Pessoa.updateOne({ guildId, pessoaId }, { $set: { status: 'historica' } });
  await auditar(modelos, { guildId, pessoaId, acao: 'disputa-desvinculado', atorId });
  return { ok: true };
}
// --- Operacionalização aprovada: busca + clique, ID nunca exibido ---
const FUNDAMENTOS = ['reconheco-pessoalmente', 'whatsapp-conhecido', 'controle-nick-jogo', 'aval-vinculado'];
async function buscarHistoricas({ guildId, termo }, modelos = modelosPadrao()) {
  const alvo = normalizarNick(termo);
  if (!alvo || !modelos.Pessoa.find) return [];
  const q = modelos.Pessoa.find({ guildId });
  const pessoas = q.lean ? await q.lean() : await q;
  const candidatos = (pessoas || []).filter((p) => p.status !== 'arquivada' && (
    normalizarNick(p.nomeExibicao).includes(alvo)
    || (p.aliases || []).some((a) => normalizarNick(a.nome).includes(alvo))));
  const saida = [];
  for (const p of candidatos.slice(0, 25)) {
    let titulos = 0; let edicoes = 0;
    if (modelos.Historico?.find) {
      const qh = modelos.Historico.find({ guildId, pessoaId: p.pessoaId });
      const feitos = qh.lean ? await qh.lean() : await qh;
      edicoes = (feitos || []).length;
      titulos = (feitos || []).filter((f) => f.colocacao === 1).length;
    }
    saida.push({
      pessoaId: p.pessoaId, nomeExibicao: p.nomeExibicao,
      aliases: (p.aliases || []).map((a) => a.nome),
      status: p.status, titulos, edicoes,
      bloqueada: p.status === 'ativa'
    });
  }
  return saida.sort((a, b) => (a.bloqueada - b.bloqueada));
}
// Núcleo da fusão: Discord vira principal da histórica, provisória
// arquivada, auditoria com aprovador+fundamento.
async function fundirNaHistorica({ guildId, discordId, pessoaId, fundamentos = [], atorId }, modelos = modelosPadrao()) {
  const atual = await buscarVinculo(modelos, guildId, 'discord', discordId);
  if (atual && atual.pessoaId !== pessoaId && modelos.Vinculo.updateOne) {
    await modelos.Vinculo.updateOne({ guildId, provedor: 'discord', idExterno: String(discordId) },
      { $set: { pessoaId, principal: true, status: 'ativa', metodoVerificacao: 'vinculo-direcao' } });
    if (modelos.Pessoa.updateOne) await modelos.Pessoa.updateOne({ guildId, pessoaId: atual.pessoaId }, { $set: { status: 'arquivada' } });
  } else if (!atual) {
    const r = await vincularConta({ guildId, pessoaId, provedor: 'discord', idExterno: discordId, principal: true, metodoVerificacao: 'vinculo-direcao', atorId }, modelos);
    if (!r.ok) return r;
  }
  if (modelos.Pessoa.updateOne) await modelos.Pessoa.updateOne({ guildId, pessoaId }, { $set: { status: 'ativa' } });
  await auditar(modelos, { guildId, pessoaId, acao: 'vinculo-manual-direcao', detalhe: fundamentos.join(','), atorId });
  return { ok: true };
}
async function resumoHistorica({ guildId, pessoaId }, modelos = modelosPadrao()) {
  const pessoa = await modelos.Pessoa.findOne({ guildId, pessoaId }).lean();
  if (!pessoa) return null;
  let titulos = 0; let edicoes = 0;
  if (modelos.Historico?.find) {
    const qh = modelos.Historico.find({ guildId, pessoaId });
    const feitos = qh.lean ? await qh.lean() : await qh;
    edicoes = (feitos || []).length;
    titulos = (feitos || []).filter((f) => f.colocacao === 1).length;
  }
  return { pessoaId, nomeExibicao: pessoa.nomeExibicao, aliases: (pessoa.aliases || []).map((a) => a.nome), status: pessoa.status, titulos, edicoes, bloqueada: pessoa.status === 'ativa' };
}
async function vincularManualDirecao({ guildId, discordId, pessoaId, fundamentos = [], atorId }, modelos = modelosPadrao()) {
  const pessoa = await modelos.Pessoa.findOne({ guildId, pessoaId }).lean();
  if (!pessoa) return { ok: false, motivo: 'pessoa-nao-encontrada' };
  if (pessoa.status === 'ativa') {
    const principal = await modelos.Vinculo.findOne({ guildId, pessoaId, provedor: 'discord', principal: true, status: 'ativa' }).lean();
    if (principal && String(principal.idExterno) !== String(discordId)) return { ok: false, motivo: 'ja-vinculada-conflito' };
  }
  // Título exige duas evidências; reconhecimento pessoal conta uma.
  if (modelos.Historico?.find) {
    const qh = modelos.Historico.find({ guildId, pessoaId });
    const feitos = qh.lean ? await qh.lean() : await qh;
    if ((feitos || []).some((f) => f.colocacao && f.colocacao <= 3)
      && new Set(fundamentos.filter((f) => FUNDAMENTOS.includes(f))).size < 2) {
      return { ok: false, motivo: 'evidencias-insuficientes-podio' };
    }
  }
  if (!fundamentos.length) return { ok: false, motivo: 'sem-fundamento' };
  return fundirNaHistorica({ guildId, discordId, pessoaId, fundamentos, atorId }, modelos);
}

module.exports = {
  gerarPessoaId, garantirPessoaDiscord, pessoaDoDiscord, ehPrincipalAtiva,
  vincularConta, trocarContaDiscord, criarPessoaHistorica, migrarIdentidades,
  mapaPessoasDiscord, idsDiscordDaPessoa, idsEquivalentesDiscord,
  gerarCodigoTroca, usarCodigoTroca, criarSolicitacao, decidirSolicitacao, desvincularDisputa, normalizarNick, FUNDAMENTOS, buscarHistoricas, resumoHistorica, vincularManualDirecao, fundirNaHistorica
};
