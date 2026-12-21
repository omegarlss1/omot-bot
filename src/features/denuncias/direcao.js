// Lado da direção (desenho V1 aprovado por Alex em 20/12/2026):
// lista/contagem conferível, limitação aplicada por humano, defesa lida
// sem denunciante, caminho de volta registrado. Só Administrator —
// nem staff ampla vê denúncia. Nenhuma tela mostra quem denunciou nem
// o hash de quem denunciou.
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require('discord.js');
const Denuncia = require('../../db/models/denuncia');
const LimitacaoParticipacao = require('../../db/models/limitacaoParticipacao');
const { categoriaPorId, LIMIARES, DEFESA_DIAS } = require('./categorias');
const {
  DIA_MS, anonimizarTexto, contagemDenuncias, denunciasDoAlvo,
  prazoLimitacaoDias, ehReincidencia, podeDesbloquear, formatarDataBR, chaveAlvo
} = require('./service');

function ehDirecao(member) {
  return Boolean(member?.permissions?.has?.(PermissionFlagsBits.Administrator));
}

function montarTextoLista({ alvoRotulo, denuncias, agora = new Date(), limitacaoAtiva = null }) {
  const contagem = contagemDenuncias(denuncias, agora);
  const linhas = [
    `🛡️ **Denúncias sobre ${alvoRotulo}** (90 dias, pessoas diferentes)`,
    ...['grave', 'media', 'leve'].map((severidade) => {
      const c = contagem.severidades[severidade];
      return `• ${severidade}: **${c.pessoas}/${LIMIARES[severidade]}**${c.fechouLimiar ? ' — **limiar fechado, vira caso**' : ''}`;
    })
  ];
  const porCategoria = Object.entries(contagem.categorias)
    .map(([id, pessoas]) => `${categoriaPorId(id)?.rotulo || id}: ${pessoas}`)
    .join(' · ');
  if (porCategoria) linhas.push(`Por categoria: ${porCategoria}`);
  if (limitacaoAtiva) {
    linhas.push(
      `⛔ Limitação ativa (${limitacaoAtiva.severidade}) até **${formatarDataBR(limitacaoAtiva.fimEm)}**`
      + ` · defesa ${limitacaoAtiva.defesaEm ? 'recebida' : 'não enviada'}`
      + ` · restaurativa ${limitacaoAtiva.restaurativa?.em ? 'registrada' : 'pendente'}`
    );
  }
  const recentes = [...(denuncias || [])]
    .filter((d) => !d.status || d.status === 'ativa')
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .slice(0, 10);
  if (recentes.length) {
    linhas.push('', '**Relatos anonimizados (mais recentes):**');
    for (const d of recentes) {
      const quando = d.createdAt ? formatarDataBR(d.createdAt) : 'sem data';
      const flags = [d.riscoAgora ? 'RISCO AGORA' : null, d.alertaPendente ? 'alerta pendente' : null]
        .filter(Boolean).join(', ');
      linhas.push(
        `• [${quando}] ${categoriaPorId(d.categoria)?.rotulo || d.categoria}${flags ? ` (${flags})` : ''}: `
        + anonimizarTexto(d.texto).slice(0, 300)
      );
    }
  } else {
    linhas.push('', 'Nenhuma denúncia ativa na janela de 90 dias.');
  }
  linhas.push('', 'Quem denunciou é anônimo de verdade: nem a direção sabe.');
  return linhas.join('\n').slice(0, 1900);
}

// Agrupa denúncias ativas por alvo para a visão geral da direção,
// sem nenhum dado de denunciante.
function agruparPorAlvo(denuncias, agora = new Date()) {
  const grupos = new Map();
  for (const d of denuncias || []) {
    if (!grupos.has(d.alvoChave)) grupos.set(d.alvoChave, []);
    grupos.get(d.alvoChave).push(d);
  }
  return [...grupos.entries()].map(([alvoChave, lista]) => ({
    alvoChave,
    alvoNick: lista[0]?.alvoNick || alvoChave,
    alvoUserId: lista.find((d) => d.alvoUserId)?.alvoUserId || null,
    contagem: contagemDenuncias(lista, agora),
    alertasPendentes: lista.filter((d) => d.alertaPendente).length
  })).sort((a, b) => b.contagem.total - a.contagem.total);
}

function montarDmLimitacao(limitacao) {
  const categoria = categoriaPorId(limitacao.categoria);
  const content = [
    'Ω **ÔMEGA — um aviso em privado, sem exposição**',
    '',
    'Na Ômega, a gente não julga pessoas; a gente protege o jogo de todo mundo.',
    `Chegaram relatos repetidos sobre **${categoria?.rotulo?.toLowerCase() || 'convivência'}** envolvendo você, e a direção decidiu limitar sua participação oficial por um tempo.`,
    '',
    `⏸️ **O que pausa:** inscrição em campeonato oficial e destaques, até **${formatarDataBR(limitacao.fimEm)}** (${limitacao.prazoDias} dias${limitacao.reincidencia ? ', reincidência' : ''}). Você continua na comunidade normalmente.`,
    `🗣️ **Sua defesa:** você pode contar o seu lado por texto até **${formatarDataBR(limitacao.defesaPrazoEm)}**, no botão abaixo. A direção lê e pode reverter ou encurtar.`,
    '🌱 **Caminho de volta:** cumprir o prazo + 1 ação restaurativa combinada com a direção (ex.: ajudar um iniciante numa ação casual). Cumprido, a participação volta e o contador zera.',
    '',
    'Nada disso foi anunciado em canal nenhum. Tentar descobrir ou retaliar quem relatou é grave e aumenta a limitação.'
  ].join('\n');
  const components = [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`denuncia_defesa_${limitacao._id}`)
      .setLabel('Enviar minha defesa')
      .setEmoji('🗣️')
      .setStyle(ButtonStyle.Primary)
  )];
  return { content, components };
}

async function aplicarLimitacao({
  guildId, userId, categoriaId, aplicadaPor, agora = new Date()
}, { modelo = LimitacaoParticipacao } = {}) {
  const categoria = categoriaPorId(categoriaId);
  if (!categoria) return { ok: false, codigo: 'CATEGORIA_INVALIDA', mensagem: 'Categoria não encontrada.' };
  const anterioresConsulta = modelo.find({ guildId, userId: String(userId) });
  const anteriores = typeof anterioresConsulta?.lean === 'function'
    ? await anterioresConsulta.lean() : await anterioresConsulta;
  if ((anteriores || []).some((l) => l.status === 'ativa')) {
    return { ok: false, codigo: 'JA_LIMITADO', mensagem: 'Essa pessoa já tem uma limitação ativa.' };
  }
  const reincidencia = ehReincidencia(anteriores, agora);
  const prazoDias = prazoLimitacaoDias(categoria.severidade, reincidencia);
  const limitacao = await modelo.create({
    guildId,
    userId: String(userId),
    categoria: categoria.id,
    severidade: categoria.severidade,
    inicioEm: agora,
    fimEm: new Date(agora.getTime() + prazoDias * DIA_MS),
    prazoDias,
    reincidencia,
    status: 'ativa',
    aplicadaPor: aplicadaPor || null,
    defesaPrazoEm: new Date(agora.getTime() + DEFESA_DIAS * DIA_MS)
  });
  return { ok: true, limitacao, categoria };
}

async function registrarRestaurativa({
  guildId, userId, descricao, registradaPor, agora = new Date()
}, { modelo = LimitacaoParticipacao } = {}) {
  const limitacao = await modelo.findOne({ guildId, userId: String(userId), status: 'ativa' });
  if (!limitacao) return { ok: false, codigo: 'SEM_LIMITACAO', mensagem: 'Essa pessoa não tem limitação ativa.' };
  limitacao.restaurativa = {
    descricao: String(descricao || '').trim().slice(0, 300) || 'ação restaurativa',
    em: agora,
    registradaPor: registradaPor || null
  };
  await limitacao.save();
  return { ok: true, limitacao };
}

async function desbloquear({
  guildId, userId, por, motivo = null, agora = new Date()
}, { modelo = LimitacaoParticipacao, modeloDenuncia = Denuncia } = {}) {
  const limitacao = await modelo.findOne({ guildId, userId: String(userId), status: 'ativa' });
  if (!limitacao) return { ok: false, codigo: 'SEM_LIMITACAO', mensagem: 'Essa pessoa não tem limitação ativa.' };
  const checagem = podeDesbloquear(limitacao, agora);
  if (!checagem.ok && !String(motivo || '').trim()) {
    return {
      ok: false,
      codigo: 'CAMINHO_INCOMPLETO',
      mensagem: `Ainda falta: ${checagem.faltam.join('; ')}. Para desbloquear antes (ex.: defesa aceita), informa o motivo — fica registrado.`
    };
  }
  limitacao.status = 'encerrada';
  limitacao.desbloqueio = { em: agora, por: por || null, motivo: String(motivo || '').trim() || null };
  await limitacao.save();
  // Contador zera na volta: denúncias do alvo são arquivadas.
  if (modeloDenuncia?.updateMany) {
    await modeloDenuncia.updateMany(
      {
        guildId,
        status: 'ativa',
        $or: [{ alvoUserId: String(userId) }, { alvoChave: chaveAlvo({ alvoUserId: userId }) }]
      },
      { $set: { status: 'arquivada' } }
    ).catch(() => null);
  }
  return { ok: true, limitacao, antecipado: !checagem.ok };
}

async function defesasPendentes(guildId, { modelo = LimitacaoParticipacao } = {}) {
  const consulta = modelo.find({ guildId, status: 'ativa', defesaTexto: { $ne: null } });
  const ordenada = typeof consulta?.sort === 'function' ? consulta.sort({ defesaEm: -1 }) : consulta;
  return typeof ordenada?.lean === 'function' ? ordenada.lean() : ordenada;
}

module.exports = {
  ehDirecao,
  montarTextoLista,
  agruparPorAlvo,
  montarDmLimitacao,
  aplicarLimitacao,
  registrarRestaurativa,
  desbloquear,
  defesasPendentes,
  denunciasDoAlvo
};
