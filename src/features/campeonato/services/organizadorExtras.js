// Ferramentas do organizador (20/12/2026): paginação/busca das listas,
// configuração da janela de check-in, prévia de broadcast, expiração da
// sessão de criação e auditoria. Funções puras sempre que possível para
// testar sem Discord/Mongo; a persistência da auditoria é best-effort e
// nunca derruba a ação principal.

const AuditoriaOrganizador = require('../../../db/models/auditoriaOrganizador');

const SESSAO_CRIACAO_TTL_MS = 30 * 60 * 1000;
const BROADCAST_PREVIA_TTL_MS = 10 * 60 * 1000;

// ---------- paginação e busca ----------

function normalizarTexto(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

function filtrarPorTermo(itens, termo, textoDoItem) {
  const busca = normalizarTexto(termo);
  if (!busca) return [...itens];
  return itens.filter((item) => normalizarTexto(textoDoItem(item)).includes(busca));
}

function paginarLista(itens, pagina = 1, porPagina = 10) {
  const total = itens.length;
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  const paginaAtual = Math.min(Math.max(1, Math.trunc(Number(pagina) || 1)), totalPaginas);
  const inicio = (paginaAtual - 1) * porPagina;
  return {
    itens: itens.slice(inicio, inicio + porPagina),
    pagina: paginaAtual,
    totalPaginas,
    total,
    inicio: total ? inicio + 1 : 0,
    fim: Math.min(total, inicio + porPagina),
    temAnterior: paginaAtual > 1,
    temProxima: paginaAtual < totalPaginas
  };
}

// ---------- janela de check-in ----------

function validarCheckinConfig(antesBruto, toleranciaBruta) {
  const antesMin = Number(String(antesBruto ?? '').trim());
  const toleranciaMin = Number(String(toleranciaBruta ?? '').trim());
  if (!Number.isInteger(antesMin) || antesMin < 0 || antesMin > 120) {
    return { ok: false, erro: 'A abertura do check-in deve ser um número inteiro entre 0 e 120 minutos antes da partida.' };
  }
  if (!Number.isInteger(toleranciaMin) || toleranciaMin < 1 || toleranciaMin > 60) {
    return { ok: false, erro: 'A tolerância deve ser um número inteiro entre 1 e 60 minutos depois do horário.' };
  }
  if (antesMin + toleranciaMin > 180) {
    return { ok: false, erro: 'A janela total do check-in não pode passar de 3 horas.' };
  }
  return { ok: true, antesMin, toleranciaMin };
}

function janelaCheckInDe(inicioPartida, { antesMin, toleranciaMin }) {
  const inicio = new Date(inicioPartida).getTime();
  return {
    inicio: new Date(inicio - antesMin * 60 * 1000),
    fim: new Date(inicio + toleranciaMin * 60 * 1000)
  };
}

// Só recalcula partidas cuja janela ainda não abriu: mexer numa janela já
// aberta poderia fechar o check-in de quem está confirmando agora.
function deveRecalcularJanela(partida, agora = new Date()) {
  if (!partida || partida.status !== 'AGUARDANDO_CHECKIN') return false;
  if (partida.checkIns?.timeA?.fez || partida.checkIns?.timeB?.fez) return false;
  if (!partida.estimatedStartAt || !partida.janelaCheckIn?.inicio) return false;
  return new Date(partida.janelaCheckIn.inicio) > agora
    && new Date(partida.estimatedStartAt) > agora;
}

// ---------- sessão de criação ----------

function tocarSessao(sessao, agora = new Date(), ttlMs = SESSAO_CRIACAO_TTL_MS) {
  if (!sessao) return sessao;
  sessao.atualizadoEm = agora;
  sessao.expiraEm = new Date(agora.getTime() + ttlMs);
  return sessao;
}

function sessaoExpirada(sessao, agora = new Date()) {
  if (!sessao) return true;
  if (!sessao.expiraEm) return false; // sessão legada em memória, sem carimbo
  return new Date(sessao.expiraEm) <= agora;
}

// ---------- broadcast ----------

function capitaoDoTimeSimples(time) {
  const jogadores = time?.jogadores || [];
  return jogadores.find((j) => String(j.userId) === String(time?.capitaoId))
    || jogadores.find((j) => j.isCapitao)
    || jogadores[0]
    || null;
}

function ehManual(jogador) {
  return Boolean(jogador)
    && (jogador.origem === 'WHATSAPP' || String(jogador.userId || '').startsWith('MANUAL_WHATSAPP_'))
    && !jogador.discordVinculadoId;
}

function idDiscordDoJogador(jogador) {
  if (!jogador) return null;
  if (jogador.discordVinculadoId) return String(jogador.discordVinculadoId);
  return ehManual(jogador) ? null : String(jogador.userId);
}

const ROTULOS_PUBLICO_BROADCAST = {
  todos: 'Todos os inscritos (capitães mencionados)',
  capitaes: 'Só capitães',
  sem_checkin: 'Só quem não fez check-in',
  manuais: 'Só manuais/WhatsApp (texto para copiar)'
};

// Monta exatamente o que será enviado, para a prévia ser fiel: mesmo
// conteúdo, mesmas menções, mesma contagem de destinatários.
function montarBroadcast({ campeonato, times = [], partidas = [], publico = 'todos', mensagem }) {
  const texto = String(mensagem || '').trim();
  let timesAlvo = times;
  if (publico === 'sem_checkin') {
    const idsSem = new Set();
    for (const partida of partidas) {
      if (partida.status !== 'AGUARDANDO_CHECKIN') continue;
      if (!partida.checkIns?.timeA?.fez && partida.timeA) idsSem.add(String(partida.timeA));
      if (!partida.checkIns?.timeB?.fez && partida.timeB) idsSem.add(String(partida.timeB));
    }
    timesAlvo = times.filter((time) => idsSem.has(String(time._id)));
  }

  const capitaes = timesAlvo.map(capitaoDoTimeSimples).filter(Boolean);
  const mencoesIds = [...new Set(capitaes.map(idDiscordDoJogador).filter(Boolean))];
  const manuais = publico === 'manuais'
    ? times.flatMap((time) => (time.jogadores || []).filter(ehManual)
      .map((jogador) => ({ nick: jogador.nickSnapshot || jogador.nome || 'Jogador', time: time.nome || 'Time' })))
    : capitaes.filter(ehManual)
      .map((jogador) => ({ nick: jogador.nickSnapshot || jogador.nome || 'Jogador', time: null }));

  const quantidade = publico === 'manuais' ? manuais.length : timesAlvo.length;
  const mencoes = publico === 'manuais' ? '' : mencoesIds.map((id) => `<@${id}>`).join(' ');
  const conteudo = `📣 **Broadcast da organização — ${String(campeonato?.rank || '').toUpperCase()}** (${publico})\n${mencoes ? `${mencoes}\n` : ''}${texto}`;
  const textosWhatsApp = publico === 'manuais'
    ? manuais.map((manual) => `📱 ${manual.nick}: ${texto}`).join('\n')
    : '';

  return {
    publico,
    rotuloPublico: ROTULOS_PUBLICO_BROADCAST[publico] || publico,
    mensagem: texto,
    conteudo,
    mencoesIds,
    manuais,
    quantidade,
    textosWhatsApp
  };
}

// ---------- auditoria ----------

// Remove qualquer sequência que pareça telefone/ID manual antes de gravar
// ou exibir. Auditoria registra a ação, nunca o contato do jogador.
function sanitizarDetalhesAuditoria(detalhes) {
  if (!detalhes) return null;
  const limpo = String(detalhes)
    .replace(/MANUAL_WHATSAPP_\d+/gi, '[jogador manual]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[número removido]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
  return limpo || null;
}

const ROTULOS_ACAO_AUDITORIA = {
  arquivar_campeonato: 'Arquivou campeonato',
  restaurar_campeonato: 'Restaurou campeonato',
  aprovar_inscricao: 'Aprovou inscrição',
  recusar_inscricao: 'Recusou inscrição',
  registrar_wo: 'Registrou W.O.',
  checkin_manual: 'Check-in manual',
  estender_checkin: 'Estendeu check-in',
  broadcast_enviado: 'Enviou broadcast',
  vincular_manual: 'Vinculou jogador manual ao Discord',
  configurar_checkin: 'Configurou janela de check-in',
  fechar_inscricoes: 'Fechou inscrições',
  gerar_partidas: 'Gerou partidas',
  cancelar_campeonato: 'Cancelou campeonato',
  reabrir_campeonato: 'Reabriu campeonato',
  finalizar_campeonato: 'Finalizou campeonato',
  excluir_time: 'Excluiu time',
  excluir_jogador: 'Excluiu jogador',
  trocar_capitao: 'Trocou capitão',
  conceder_conquista: 'Concedeu conquista do Álbum',
  revogar_conquista: 'Revogou conquista do Álbum'
};

async function registrarAuditoria({ guildId, campeonatoId, atorId, acao, alvoTipo, alvoId, detalhes }) {
  if (!atorId || !acao) return null;
  try {
    return await AuditoriaOrganizador.create({
      guildId: guildId || null,
      campeonatoId: campeonatoId || null,
      atorId: String(atorId),
      acao,
      alvoTipo: alvoTipo || null,
      alvoId: alvoId ? String(alvoId) : null,
      detalhes: sanitizarDetalhesAuditoria(detalhes)
    });
  } catch (error) {
    console.error('[auditoria] falha ao registrar ação do organizador:', error.message);
    return null;
  }
}

function formatarLinhaAuditoria(registro) {
  const quando = registro.criadoEm
    ? `<t:${Math.floor(new Date(registro.criadoEm).getTime() / 1000)}:g>`
    : 'sem data';
  const rotulo = ROTULOS_ACAO_AUDITORIA[registro.acao] || registro.acao;
  const detalhes = sanitizarDetalhesAuditoria(registro.detalhes);
  return `${quando} · <@${registro.atorId}> — **${rotulo}**${detalhes ? ` · ${detalhes}` : ''}`;
}

module.exports = {
  SESSAO_CRIACAO_TTL_MS,
  BROADCAST_PREVIA_TTL_MS,
  normalizarTexto,
  filtrarPorTermo,
  paginarLista,
  validarCheckinConfig,
  janelaCheckInDe,
  deveRecalcularJanela,
  tocarSessao,
  sessaoExpirada,
  montarBroadcast,
  ROTULOS_PUBLICO_BROADCAST,
  sanitizarDetalhesAuditoria,
  ROTULOS_ACAO_AUDITORIA,
  registrarAuditoria,
  formatarLinhaAuditoria
};
