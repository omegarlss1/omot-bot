const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, StringSelectMenuBuilder, UserSelectMenuBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const config = require('../../config');
const { embedCriarEvento, embedSelecionarRanks, embedEventoCriado, embedPainelInscricao, embedInscricaoConfirmada, embedResumoCorte, embedMenuFormato, embedPainelPartida, embedPlacarEnviado, embedDisputaOrganizador, embedClassificacao, embedCampeaoDefinido, embedPainelAdmin, embedCancelamentoConfirmado, embedReaberturaConfirmada, embedTimeDesclassificado, embedPlacarAjustado, toActionRows, montarComponentes } = require('./embeds');
const { criarEvento, EventoError } = require('./service');
const { gerarDescricaoEvento, estimarDuracao, textoEstimativa, formatarDuracao } = require('./services/duracao');
const { rotuloFasesFinais, normalizarFasesFinais } = require('./services/agendamento');
const { inscreverCapitao, inscreverTimeCompleto, inscreverJogadorManual, vincularManualAoDiscord, fecharInscricoes, executarCorte, definirFormato, findCampeonatoPorCanalInscricao, findCampeonatoPorCanal, listarInscricoes, InscricaoError } = require('./services/inscricao');
const { paginarLista, filtrarPorTermo, validarCheckinConfig, janelaCheckInDe, deveRecalcularJanela, tocarSessao, sessaoExpirada, montarBroadcast, registrarAuditoria, formatarLinhaAuditoria, BROADCAST_PREVIA_TTL_MS } = require('./services/organizadorExtras');
const AuditoriaOrganizador = require('../../db/models/auditoriaOrganizador');
const { validarInscricao, InscricaoError: ValidacaoInscricaoError } = require('./validators/inscricao');
const { CorteError } = require('./validators/corte');
const { gerarBracket, BracketError, propagarResultadoPartida, obterFormatoCampeonato } = require('./services/bracket');
const { minimoTimesFormato, fasesEliminatoria } = require('./services/formatos');
const { registrarCheckIn, registrarCheckInOrganizador, verificarAdversarioFaltou, registrarWO, CheckinError } = require('./services/checkin');
const { enviarPlacar, validarPlacar, parsePlacar, PlacarError } = require('./services/placar');
const { placarEhValido } = require('./validators/placar');
const { calcularClassificacao } = require('./services/classificacao');
const { finalizarCampeonato, obterClassificacaoFinal, FinalizacaoError } = require('./services/finalizacao');
const { cancelarCampeonato, reabrirCampeonato, arquivarCampeonato, desarquivarCampeonato, excluirCampeonato, excluirCampeonatos, desclassificarTime, ajustarPlacar, AdminError } = require('./services/admin');
const { notificarCampeao, anunciarNoCanal } = require('./services/notificacoes');
const { resumoTorre, decidirCheckInVencido, origemLado, textoWhatsApp, capitaoDoTime, mascararTelefone } = require('./services/torreControle');
const { atualizarJornadasCampeonato } = require('./services/jornada');
const Campeonato = require('../../db/models/campeonato');
const AjudaCampeonato = require('../../db/models/ajudaCampeonato');
const Evento = require('../../db/models/evento');
const Partida = require('../../db/models/partida');
const Time = require('../../db/models/time');
const CampeonatoFactory = require('./factory/CampeonatoFactory');
const { criarCanaisRank, recriarCanaisInscricoesPartidas, permOrgao, permBot, permRank, PERMISSOES_LEITURA, ehMembroDoTime } = require('./permissions');
const { instance: eventosCampeonato, EVENTOS } = require('./events');

const selecaoRanks = new Map();
const selecoesExclusao = new Map();
const selecoesJogadoresTime = new Map();
const inscricoesTimePendentes = new Map();
const inscricoesTimeUsuarioPendentes = new Map(); // Inscrever Time (até 3) com escolha de usuário
const wosPendentes = new Map();
const configPainel = new Map(); // FLUXO 2: estado do painel de configuração por usuário
let clientPainelOrganizador = null;
let listenersPainelOrganizadorRegistrados = false;
const atualizacoesPainelPendentes = new Map();
const edicoesRanksPendentes = new Map();
const listasOrganizador = new Map(); // paginação/busca efêmera por organizador+campeonato+tipo
const vinculosPendentes = new Map(); // vínculo manual aguardando confirmação
const broadcastsPendentes = new Map(); // prévia de broadcast aguardando confirmação

// Sessão de criação com prazo: tela abandonada expira em 30 min e o clique
// nela responde avisando, em vez de ficar morta e clicável.
function obterSessaoConfig(userId) {
  const chave = `camp:config:${userId}`;
  const cfg = configPainel.get(chave);
  if (!cfg) return null;
  if (sessaoExpirada(cfg)) {
    configPainel.delete(chave);
    return null;
  }
  tocarSessao(cfg);
  return cfg;
}

function salvarSessaoConfig(userId, cfg) {
  tocarSessao(cfg);
  configPainel.set(`camp:config:${userId}`, cfg);
  return cfg;
}

function obterSelecaoCriacao(userId) {
  const chave = `camp:selecao:${userId}`;
  const selecao = selecaoRanks.get(chave);
  if (!selecao) return null;
  if (sessaoExpirada(selecao)) {
    selecaoRanks.delete(chave);
    return null;
  }
  tocarSessao(selecao);
  return selecao;
}

function payloadSessaoCriacaoExpirada() {
  return {
    content: '⏰ **Esta tela de criação expirou** (30 minutos sem uso, ou o bot reiniciou). Nada foi criado a partir dela. Comece de novo pelo botão abaixo.',
    embeds: [],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('btn_novo_campeonato').setLabel('＋ Criar Novo Campeonato').setStyle(ButtonStyle.Primary)
    )]
  };
}

function limitarTextoPainel(linhas, limite) {
  const texto = linhas.join('\n') || 'Nenhum dado disponível.';
  if (texto.length <= limite) return texto;
  const marcador = '\n… conteúdo truncado; consulte os canais do campeonato.';
  return `${texto.slice(0, limite - marcador.length)}${marcador}`;
}

function rotuloJogadorPainel(jogador) {
  if (!jogador) return 'Jogador não definido';
  if (jogador.origem === 'WHATSAPP' || String(jogador.userId || '').startsWith('MANUAL_WHATSAPP_')) {
    return String(jogador.nickSnapshot || jogador.nome || 'Jogador sem nick').replace(/[*_`~|]/g, '\\$&');
  }
  return jogador.userId ? `<@${jogador.userId}>` : String(jogador.nickSnapshot || 'Jogador sem nick');
}

function rotuloFasePainel(partida, campeonato, totalTimes) {
  const fase = String(partida.fase || '');
  if (fase === 'FINAL' || fase.toLowerCase() === 'final') return 'Final';
  const rodada = Number(partida.rodada) || Number(fase.match(/\d+/)?.[0]) || 1;
  if ([campeonato.modalidade, campeonato.formato].some((formato) => String(formato || '').toLowerCase().includes('round-robin'))) {
    return `Rodada ${rodada}`;
  }
  const totalRodadas = Math.ceil(Math.log2(Math.max(2, totalTimes)));
  const timesNaFase = 2 ** Math.max(1, totalRodadas - rodada + 1);
  const nomes = { 2: 'Final', 4: 'Semifinal', 8: 'Quartas de Final', 16: 'Oitavas de Final' };
  return nomes[timesNaFase] || `Rodada ${rodada}`;
}

function buildPainelOrganizadorCampeonato({ campeonato, times = [], partidas = [], ajudas = [] }) {
  const timesPorId = new Map(times.map((time) => [String(time._id), time]));
  const linhasInscritos = [];
  times.forEach((time, index) => {
    linhasInscritos.push(`**Time ${index + 1} — ${time.nome || 'Sem nome'}**`);
    const jogadores = time.jogadores || [];
    if (jogadores.length) jogadores.forEach((jogador) => linhasInscritos.push(`• ${rotuloJogadorPainel(jogador)}`));
    else linhasInscritos.push('• Sem jogadores');
  });
  if (campeonato.limiteInscricoes) {
    linhasInscritos.push(`\n**Total:** ${times.length}/${campeonato.limiteInscricoes} times`);
  } else {
    linhasInscritos.push(`\n**Total:** ${times.length} time(s)`);
  }

  const linhasPartidas = partidas.map((partida) => {
    const timeA = timesPorId.get(String(partida.timeA || partida.timeAId || ''));
    const timeB = timesPorId.get(String(partida.timeB || partida.timeBId || ''));
    const checkin = (lado, time) => {
      if (partida.checkIns?.[lado]?.fez) return '✅ confirmado';
      if (!time) return '❳ aguardando time';
      const capitao = (time.jogadores || []).find((jogador) => jogador.userId === time.capitaoId)
        || (time.jogadores || []).find((jogador) => jogador.isCapitao);
      return `❳ aguardando ${rotuloJogadorPainel(capitao)}`;
    };
    const placarA = partida.placarEnviado?.timeA?.placar;
    const placarB = partida.placarEnviado?.timeB?.placar;
    let placar = placarA || placarB || '0 x 0';
    if (placarA && placarB && placarA !== placarB) placar = `${placarA} (A) / ${placarB} (B)`;
    const fase = rotuloFasePainel(partida, campeonato, times.length);
    const status = String(partida.status || 'AGUARDANDO_CHECKIN').replace(/_/g, ' ').toLowerCase();
    return `**${fase}** — ${timeA?.nome || 'A definir'} ${placar} ${timeB?.nome || 'A definir'}\nTime A: ${checkin('timeA', timeA)} | Time B: ${checkin('timeB', timeB)} · ${status}`;
  });

  const torre = resumoTorre({ campeonato, times, partidas, ajudas });
  const linhasTorre = [
    `**Progresso:** ${torre.progresso.concluidas}/${torre.progresso.total} partidas concluídas · ${torre.progresso.times} time(s)`,
    `**Agora:** 🟢 ${torre.agora.aoVivo} ao vivo · 🟡 ${torre.agora.checkin} aguardando check-in · 🧾 ${torre.agora.validar} placar(es) p/ validar`,
    `**Próxima ação:** ${torre.proximaAcao}`,
    '',
    torre.alertas.length ? `**⚠️ Precisa de você (${torre.alertas.length})**` : '**✅ Nada travado agora.**',
    ...torre.alertas.slice(0, 5).map((a, i) => `${i + 1}. ${a.titulo}\n   ${a.detalhe}`),
    ...(torre.alertas.length > 5 ? [`… e mais ${torre.alertas.length - 5} item(ns) na fila.`] : [])
  ];
  const rotulosAcao = {
    abrir_partida: 'Abrir partida', chamar_capitaes: 'Chamar capitães', estender_prazo: 'Estender 5 min',
    checkin_manual: 'Check-in manual', revisar_wo: 'Revisar W.O.', registrar_wo: 'Registrar W.O.',
    ver_prints: 'Ver prints', ajustar_placar: 'Ajustar placar', gerenciar_times: 'Gerenciar times',
    aprovar_inscricao: 'Aprovar inscrição', recusar_inscricao: 'Recusar inscrição',
    abrir_ajuda: 'Abrir ajuda', resolver_ajuda: 'Resolver ajuda'
  };
  const botoesTorre = torre.alertas.slice(0, 2).flatMap((alerta) =>
    (alerta.acoes || []).slice(0, 2).map((acao) => ({
      type: 2, style: acao === 'registrar_wo' ? 4 : 1,
      label: rotulosAcao[acao] || acao,
      custom_id: `btn_camp_torre_${acao}_${alerta.partidaId || alerta.timeId || alerta.ajudaId}`
    }))
  ).slice(0, 5);

  const admin = campeonato.arquivado
    ? {
      embeds: [{
        title: '📦 Campeonato arquivado',
        description: 'Histórico, canais, partidas e inscrições preservados. Arquivar é reversível: restaure quando quiser voltar a operar este campeonato.',
        color: 0x808080
      }],
      components: [[
        { type: 2, style: 1, label: '♻️ Restaurar campeonato', custom_id: 'btn_camp_restaurar_campeonato_' + campeonato._id, emoji: { name: '♻️' } }
      ]]
    }
    : embedPainelAdmin({ campeonato, totalTimes: times.length });
  return {
    embeds: [
      {
        title: `🛠️ Torre de controle — ${campeonato.nome}`,
        description: limitarTextoPainel(linhasTorre, 3000),
        color: torre.alertas.length ? 0xFF8C00 : 0x23A559
      },
      {
        title: `👥 Inscritos — ${campeonato.nome}`,
        description: limitarTextoPainel(linhasInscritos, 2300),
        color: 0x00C2FF
      },
      {
        title: `🎮 Partidas — ${campeonato.nome}`,
        description: limitarTextoPainel(linhasPartidas, 2300),
        color: 0x5865F2
      },
      ...admin.embeds
    ],
    components: toActionRows([...(botoesTorre.length && !campeonato.arquivado ? [botoesTorre] : []), ...admin.components].slice(0, 5))
  };
}

async function atualizarPainelOrganizadorCampeonato(campeonatoId) {
  if (!clientPainelOrganizador) throw new Error('Cliente do Discord não configurado para atualizar o painel do organizador.');
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato?.canais?.organizador || !campeonato.painelOrganizador?.fixaMessageId) return false;

  const canal = await clientPainelOrganizador.channels.fetch(campeonato.canais.organizador);
  if (!canal?.isTextBased?.()) throw new Error(`Canal do organizador inválido para o campeonato ${campeonatoId}.`);
  const [times, partidas, ajudas] = await Promise.all([
    Time.find({ campeonatoId: campeonato._id }).lean(),
    Partida.find({ campeonatoId: campeonato._id }).sort({ rodada: 1, criadoEm: 1 }).lean(),
    AjudaCampeonato.find({ campeonatoId: campeonato._id, status: 'ABERTA' }).lean().catch(() => [])
  ]);
  const payload = buildPainelOrganizadorCampeonato({ campeonato, times, partidas, ajudas });
  let mensagem = await canal.messages.fetch(campeonato.painelOrganizador.fixaMessageId).catch((error) => {
    if (error?.code === 10008) return null;
    throw error;
  });

  if (!mensagem) {
    mensagem = await canal.send(payload);
    await Campeonato.updateOne({ _id: campeonato._id }, {
      $set: {
        'painelOrganizador.fixaMessageId': mensagem.id,
        'painelOrganizador.dinamicaMessageId': mensagem.id,
        'painelOrganizador.mensagens.inscritos': mensagem.id,
        'painelOrganizador.mensagens.checkin': mensagem.id,
        'painelOrganizador.mensagens.partidas': mensagem.id,
        'painelOrganizador.mensagens.gestao': mensagem.id
      }
    });
    return true;
  }

  await mensagem.edit(payload);
  return true;
}

async function anunciarInscricaoPublicamente(campeonatoId, timeId, client = clientPainelOrganizador) {
  if (!client) throw new Error('Cliente do Discord não configurado para anunciar inscrições.');
  const [campeonato, time, totalInscritos] = await Promise.all([
    Campeonato.findById(campeonatoId).lean(),
    Time.findById(timeId).lean(),
    Time.countDocuments({ campeonatoId })
  ]);
  if (!campeonato) throw new Error(`Campeonato não encontrado ao anunciar inscrição: ${campeonatoId}.`);
  if (!time) throw new Error(`Time não encontrado ao anunciar inscrição: ${timeId}.`);
  if (!campeonato.canais?.inscricoes) {
    throw new Error(`Canal de inscrições não configurado para o campeonato ${campeonatoId}.`);
  }

  const canal = await client.channels.fetch(campeonato.canais.inscricoes);
  if (!canal?.isTextBased?.()) {
    throw new Error(`Canal de inscrições inválido para o campeonato ${campeonatoId}.`);
  }
  const nomeTime = time.nome || time.jogadores?.[0]?.nickSnapshot || 'Novo participante';
  const anuncio = await canal.send({
    content: `✅ **${nomeTime}** se inscreveu em **${campeonato.nome}**! Já são **${totalInscritos} ${totalInscritos === 1 ? 'inscrição' : 'inscrições'}**.`
  });
  if (campeonato.painelInscricaoMessageId) {
    const mensagem = await canal.messages.fetch(campeonato.painelInscricaoMessageId).catch((error) => {
      if (error?.code === 10008) return null;
      throw error;
    });
    if (mensagem) {
      const painel = embedPainelInscricao(campeonato, totalInscritos);
      await mensagem.edit({ embeds: painel.embeds, components: toActionRows(painel.components) });
    }
  }
  return anuncio;
}

function fasesDoFormato(formato, totalTimes = 8, partidasExistentes = []) {
  const fases = {
    single: fasesEliminatoria(totalTimes),
    double: [
      { key: 'winners', nome: 'winners' },
      { key: 'losers', nome: 'losers' },
      { key: 'final', nome: 'final' }
    ],
    'round-robin': [{ key: 'round-robin', nome: 'round-robin' }],
    'grupos-mata-mata': [
      { key: 'groups', nome: 'grupos' },
      ...fasesEliminatoria(8)
    ]
  };
  if (!fases[formato]) throw new Error(`Formato sem canais de fase configurados: ${formato}.`);
  const resultado = [...fases[formato]];
  const nomesLegados = {
    'mata-mata': 'mata-mata',
    groups: 'grupos',
    winners: 'winners',
    losers: 'losers',
    final: 'final',
    'round-robin': 'round-robin'
  };
  for (const partida of partidasExistentes) {
    const key = partida.bracketMeta?.canalFase;
    if (key && !resultado.some((fase) => fase.key === key)) {
      resultado.push({ key, nome: nomesLegados[key] || key });
    }
  }
  return resultado;
}

async function criarCanaisFases(guild, campeonato, formato, totalTimes, partidasExistentes = []) {
  const fases = fasesDoFormato(formato, totalTimes, partidasExistentes);
  const botId = guild.client?.user?.id || guild.members.me?.id;
  if (!botId) throw new Error('Não foi possível identificar o bot ao criar os canais das fases.');
  const permissoes = [
    { id: guild.roles.everyone.id, deny: PERMISSOES_LEITURA },
    permOrgao(),
    permBot(botId),
    permRank(campeonato.rank, campeonato.modo, guild)
  ].filter(Boolean);
  const criados = {};
  for (const fase of fases) {
    const idSalvo = campeonato.canais?.fases?.[fase.key];
    let canal = idSalvo ? await guild.channels.fetch(idSalvo).catch((error) => {
      if (error?.code === 10003) return null;
      throw error;
    }) : null;
    if (!canal) {
      canal = await guild.channels.create({
        name: `${fase.key === 'losers' ? '💀' : fase.key === 'final' ? '🝆' : '⚔️'}・${fase.nome}`.slice(0, 100),
        type: ChannelType.GuildText,
        ...(campeonato.categoriaId ? { parent: campeonato.categoriaId } : {}),
        permissionOverwrites: permissoes,
        topic: `Partidas da fase ${fase.nome} do campeonato ${campeonato.nome}.`,
        reason: `Criação da fase ${fase.nome} do campeonato ${campeonato.nome}`
      });
      await Campeonato.updateOne(
        { _id: campeonato._id },
        { $set: { [`canais.fases.${fase.key}`]: canal.id } }
      );
    }
    if (!canal?.isTextBased?.()) {
      throw new Error(`O canal da fase ${fase.nome} não é um canal de texto.`);
    }
    criados[fase.key] = canal;
    const idMensagem = campeonato.canais?.fasesMensagens?.[fase.key];
    let mensagem = idMensagem ? await canal.messages.fetch(idMensagem).catch((error) => {
      if (error?.code === 10008) return null;
      throw error;
    }) : null;
    if (!mensagem) {
      mensagem = await canal.send({
        embeds: [{
          title: `⚔️ ${{ quartas: 'Quartas de final', semis: 'Semifinais', final: 'Final', groups: 'Fase de grupos', winners: 'Winners', losers: 'Losers', 'round-robin': 'Round robin', classificatorias: 'Classificatórias' }[fase.key] || fase.nome}`,
          description: 'As partidas desta fase serão publicadas aqui. Use **Ver bracket** para consultar a árvore atualizada.',
          color: 0x5865F2
        }],
        components: toActionRows([[
          new ButtonBuilder()
            .setCustomId(`btn_camp_ver_bracket_${campeonato._id}`)
            .setLabel('Ver bracket')
            .setEmoji('📊')
            .setStyle(ButtonStyle.Secondary)
        ]])
      });
      await Campeonato.updateOne(
        { _id: campeonato._id },
        { $set: { [`canais.fasesMensagens.${fase.key}`]: mensagem.id } }
      );
    }
  }
  return criados;
}

function nomeTimeParaPartida(time) {
  return String(time?.nome || 'A definir').replace(/[*_`~|]/g, '\\$&').slice(0, 80);
}

function statusPartidaParaMensagem(partida) {
  const rotulos = {
    AGUARDANDO_CHECKIN: '❳ Aguardando check-in',
    AGUARDANDO_PLACAR: '🎮 Em andamento',
    AGUARDANDO_VALIDACAO: '🧾 Aguardando validação do placar',
    EM_DISPUTA_ORGANIZADOR: '⚖️ Em análise da organização',
    FINALIZADA: '🝆 Finalizada',
    CANCELADA: '❌ Cancelada',
    WO: '🚫 Finalizada por W.O.'
  };
  return rotulos[partida.status] || partida.status;
}

function placarPartidaParaMensagem(partida) {
  const texto = partida.placarEnviado?.timeA?.placar || partida.placarEnviado?.timeB?.placar;
  const placar = String(texto || '').match(/^(\d+)\s*[xX]\s*(\d+)$/);
  return placar ? `${placar[1]} x ${placar[2]}` : '0 x 0';
}

function construirMensagemPartida(partida, timeA, timeB) {
  const numero = Number(String(partida.bracketMeta?.matchKey || '').match(/\d+$/)?.[0]) || partida.rodada || 1;
  const horario = partida.estimatedStartAt
    ? `<t:${Math.floor(new Date(partida.estimatedStartAt).getTime() / 1000)}:t>`
    : 'horário a definir';
  const [golsA, golsB] = placarPartidaParaMensagem(partida).split(' x ');
  const checkA = partida.checkIns?.timeA?.fez ? '✅' : '❳';
  const checkB = partida.checkIns?.timeB?.fez ? '✅' : '❳';
  return `**Partida ${numero}** (${horario}) — **${nomeTimeParaPartida(timeA)} ${golsA}** vs **${golsB} ${nomeTimeParaPartida(timeB)}**\n` +
    `Status: **${statusPartidaParaMensagem(partida)}** | Check-in: ${checkA} ${nomeTimeParaPartida(timeA)} · ${checkB} ${nomeTimeParaPartida(timeB)}`;
}

async function publicarPartidaDiscord(partidaId, client = clientPainelOrganizador) {
  if (!client) throw new Error('Cliente do Discord não configurado para publicar partidas.');
  const partida = await Partida.findById(partidaId);
  if (!partida) throw new Error(`Partida não encontrada para publicação: ${partidaId}.`);
  const campeonato = await Campeonato.findById(partida.campeonatoId).lean();
  if (!campeonato) throw new Error(`Campeonato não encontrado para publicar partida ${partidaId}.`);
  const faseKey = partida.bracketMeta?.canalFase;
  const canalId = campeonato.canais?.fases?.[faseKey];
  if (!canalId) throw new Error(`Canal da fase ${faseKey || 'desconhecida'} não configurado.`);
  const canal = await client.channels.fetch(canalId);
  if (!canal?.isTextBased?.()) throw new Error(`Canal da fase ${faseKey} inválido.`);
  const idsTimes = [partida.timeA, partida.timeB].filter(Boolean);
  const times = await Time.find({ _id: { $in: idsTimes } }).lean();
  const porId = new Map(times.map((time) => [String(time._id), time]));
  const timeA = porId.get(String(partida.timeA));
  const timeB = porId.get(String(partida.timeB));
  const card = embedPainelPartida({ partida, timeA, timeB });
  const encerrada = ['FINALIZADA', 'CANCELADA', 'WO'].includes(partida.status);
  const controles = card.components[0].map((botao) => ({
    ...botao,
    disabled: (!partida.timeA || !partida.timeB || encerrada)
      && !['btn_camp_enviar_print_', 'btn_camp_ver_prints_', 'btn_camp_abrir_thread_']
        .some((prefixo) => botao.custom_id.startsWith(prefixo))
  }));
  const userIds = [...new Set([timeA, timeB]
    .flatMap((time) => (time?.jogadores || []).map((jogador) => jogador.userId))
    .filter((userId) => /^\d{17,20}$/.test(String(userId || ''))))];
  const payload = {
    embeds: card.embeds,
    components: toActionRows([controles]),
    allowedMentions: { parse: [], users: userIds }
  };

  if (partida.mensagemDiscordId && partida.canalDiscordId === canalId) {
    const mensagem = await canal.messages.fetch(partida.mensagemDiscordId).catch((error) => {
      if (error?.code === 10008) return null;
      throw error;
    });
    if (mensagem) {
      await mensagem.edit(payload);
      await atualizarBloqueioFase(partida, campeonato, canal, client);
      return mensagem;
    }
  }
  const mensagem = await canal.send(payload);
  partida.canalDiscordId = canal.id;
  partida.mensagemDiscordId = mensagem.id;
  await partida.save();
  await atualizarBloqueioFase(partida, campeonato, canal, client);
  return mensagem;
}

async function atualizarBloqueioFase(partida, campeonato, canal, client) {
  const faseKey = partida.bracketMeta?.canalFase;
  const { eixoDoModo, resolverCargoRank } = require('../ranks/cargos');
  const cargoRank = resolverCargoRank(canal.guild, campeonato.rank, eixoDoModo(campeonato.modo))?.id
    || (eixoDoModo(campeonato.modo) === 'x2' ? config.campeonato.cargosRanks[campeonato.rank] : null);
  if (!faseKey || !cargoRank || !canal.permissionOverwrites?.edit) return;
  const partidasFase = await Partida.find({
    campeonatoId: campeonato._id,
    'bracketMeta.canalFase': faseKey
  }).select('status threadDiscordId').lean();
  if (!partidasFase.length) return;
  const concluida = partidasFase.every((item) => ['FINALIZADA', 'CANCELADA', 'WO'].includes(item.status));
  await canal.permissionOverwrites.edit(
    cargoRank,
    { [PermissionFlagsBits.SendMessages]: !concluida },
    { reason: concluida ? `Fase ${faseKey} concluída` : `Fase ${faseKey} em andamento` }
  );
  if (concluida) {
    for (const partidaFase of partidasFase) {
      if (!partidaFase.threadDiscordId) continue;
      const thread = await client.channels.fetch(partidaFase.threadDiscordId).catch((error) => {
        if (error?.code === 10003) return null;
        throw error;
      });
      if (thread?.isThread?.() && !thread.archived) {
        await thread.setArchived(true, `Fase ${faseKey} concluída`);
      }
    }
  }
}

async function onBotaoAbrirThreadPartida(interaction) {
  const partidaId = interaction.customId.match(/^btn_camp_(?:abrir_thread|enviar_print|ver_prints)_([a-f0-9]{24})$/)?.[1];
  if (!partidaId) return interaction.reply({ content: 'Partida inválida.', flags: 64 });
  await interaction.deferReply({ flags: 64 });
  try {
    const partida = await Partida.findById(partidaId);
    if (!partida) return interaction.editReply({ content: 'Partida não encontrada.' });
    const [times, campeonato] = await Promise.all([
      Time.find({ _id: { $in: [partida.timeA, partida.timeB].filter(Boolean) } }).lean(),
      Campeonato.findById(partida.campeonatoId).lean()
    ]);
    if (!campeonato) return interaction.editReply({ content: 'Campeonato não encontrado.' });
    const jogadores = times.flatMap((time) => time.jogadores || []);
    const idsJogadores = [...new Set(jogadores
      .map((jogador) => jogador.userId)
      .filter((userId) => /^\d{17,20}$/.test(String(userId || ''))))];
    if (!idsJogadores.includes(interaction.user.id) && !temPermissaoOrganizador(interaction.member)) {
      return interaction.editReply({ content: 'Apenas os jogadores desta partida ou a organização podem abrir a thread.' });
    }

    let thread = partida.threadDiscordId
      ? await interaction.client.channels.fetch(partida.threadDiscordId).catch((error) => {
        if (error?.code === 10003) return null;
        throw error;
      })
      : null;
    if (!thread) {
      const canal = await interaction.client.channels.fetch(partida.canalDiscordId || interaction.channelId);
      if (!canal?.isTextBased?.() || !canal.threads?.create) {
        return interaction.editReply({ content: 'O canal da partida não permite criar uma thread privada.' });
      }
      const timeA = times.find((time) => String(time._id) === String(partida.timeA));
      const timeB = times.find((time) => String(time._id) === String(partida.timeB));
      thread = await canal.threads.create({
        name: `partida-${String(partida.bracketMeta?.matchKey || partidaId).replace(/[^a-zA-Z0-9-]/g, '').slice(-24)}`,
        autoArchiveDuration: 1440,
        type: ChannelType.PrivateThread,
        invitable: false,
        reason: `Thread privada para a partida ${partidaId}`
      });
      partida.threadDiscordId = thread.id;
      await partida.save();
      await thread.send({
        embeds: [{
          title: '💬 Conversa da partida',
          description: `**${timeA?.nome || 'Time A'}** vs **${timeB?.nome || 'Time B'}**\nUse este espaço para conversar e enviar os prints da partida.`,
          color: 0x5865F2
        }],
        allowedMentions: { parse: [] }
      });
    }

    if (thread.archived) await thread.setArchived(false, 'Thread reaberta para participantes');
    for (const userId of new Set([...idsJogadores, interaction.user.id])) {
      await thread.members.add(userId);
    }
    const isPrint = interaction.customId.startsWith('btn_camp_enviar_print_');
    const isView = interaction.customId.startsWith('btn_camp_ver_prints_');
    const instrucao = isPrint
      ? 'Thread privada aberta. Envie o print como imagem nesta conversa.'
      : isView
        ? 'Prints e conversa da partida ficam na thread privada.'
        : 'Thread privada da partida aberta.';
    return interaction.editReply({
      content: `${instrucao}\nhttps://discord.com/channels/${interaction.guildId}/${thread.id}`
    });
  } catch (error) {
    console.error(`[campeonato.thread] erro ao abrir thread da partida ${partidaId}:`, error);
    return interaction.editReply({ content: 'Não foi possível abrir a thread privada. Verifique as permissões do bot e tente novamente.' });
  }
}

function solicitarAtualizacaoPainelOrganizador(campeonatoId) {
  if (!campeonatoId || !clientPainelOrganizador) return;
  const id = String(campeonatoId);
  const timerAnterior = atualizacoesPainelPendentes.get(id);
  if (timerAnterior) clearTimeout(timerAnterior);
  const timer = setTimeout(() => {
    atualizacoesPainelPendentes.delete(id);
    atualizarPainelOrganizadorCampeonato(id).catch((error) => {
      console.error(`[campeonato.painel] erro ao atualizar painel ${id}:`, error);
    });
  }, 250);
  timer.unref?.();
  atualizacoesPainelPendentes.set(id, timer);
}

function setCampeonatoClient(client) {
  clientPainelOrganizador = client;
  if (listenersPainelOrganizadorRegistrados) return;
  const eventosQueAtualizamPainel = [
    EVENTOS.INSCRICAO_REALIZADA, EVENTOS.INSCRICOES_FECHADAS, EVENTOS.CORTE_REALIZADO,
    EVENTOS.FORMATO_ESCOLHIDO, EVENTOS.PARTIDA_CRIADA, EVENTOS.PARTIDA_ATUALIZADA, EVENTOS.CHECKIN_REALIZADO,
    EVENTOS.PLACAR_ENVIADO, EVENTOS.PLACAR_VALIDADO, EVENTOS.PLACAR_CONTESTADO,
    EVENTOS.PLACAR_DEFINIDO_ORG, EVENTOS.WO_REGISTRADO, EVENTOS.PARTIDA_FINALIZADA,
    EVENTOS.CAMPEONATO_CANCELADO, EVENTOS.CAMPEONATO_REABERTO, EVENTOS.TIME_DESCLASSIFICADO,
    EVENTOS.PLACAR_AJUSTADO, EVENTOS.TIME_ATUALIZADO, EVENTOS.CAMPEAO_DEFINIDO
  ];
  eventosQueAtualizamPainel.forEach((nomeEvento) => {
    eventosCampeonato.on(nomeEvento, async (payload = {}) => {
      let campeonatoId = payload.campeonatoId;
      try {
        if (!campeonatoId && payload.partidaId) {
          const partida = await Partida.findById(payload.partidaId).select('campeonatoId').lean();
          campeonatoId = partida?.campeonatoId;
        }
        if (!campeonatoId && payload.timeId) {
          const time = await Time.findById(payload.timeId).select('campeonatoId').lean();
          campeonatoId = time?.campeonatoId;
        }
        solicitarAtualizacaoPainelOrganizador(campeonatoId);
        if (campeonatoId) atualizarJornadasCampeonato(client, campeonatoId).catch(() => {});
      } catch (error) {
        console.error(`[campeonato.painel] falha ao localizar painel após ${nomeEvento}:`, error);
      }
      if (nomeEvento === EVENTOS.INSCRICAO_REALIZADA) {
        try {
          await anunciarInscricaoPublicamente(campeonatoId, payload.timeId);
        } catch (error) {
          console.error(`[campeonato.inscricao] falha ao publicar anúncio público para ${campeonatoId}:`, error);
        }
      }
      if (payload.partidaId) {
        try {
          const partida = await Partida.findById(payload.partidaId).select('bracketMeta').lean();
          if (partida?.bracketMeta?.canalFase) {
            if (nomeEvento === EVENTOS.PARTIDA_FINALIZADA) {
              await propagarResultadoPartida(payload.partidaId);
            }
            if (nomeEvento === EVENTOS.PARTIDA_ATUALIZADA
              || nomeEvento === EVENTOS.CHECKIN_REALIZADO
              || nomeEvento === EVENTOS.PLACAR_ENVIADO
              || nomeEvento === EVENTOS.PLACAR_VALIDADO
              || nomeEvento === EVENTOS.PLACAR_CONTESTADO
              || nomeEvento === EVENTOS.PLACAR_DEFINIDO_ORG
              || nomeEvento === EVENTOS.WO_REGISTRADO
              || nomeEvento === EVENTOS.PARTIDA_FINALIZADA
              || nomeEvento === EVENTOS.PLACAR_AJUSTADO) {
              await publicarPartidaDiscord(payload.partidaId, client);
            }
          }
        } catch (error) {
          console.error(`[campeonato.partida] falha ao propagar ou atualizar partida ${payload.partidaId}:`, error);
        }
      }
    });
  });
  listenersPainelOrganizadorRegistrados = true;
}

async function publicarPainelInscricao(canal, campeonato) {
  if (!canal?.isTextBased?.()) throw new Error('Canal de inscrições inválido ou não é um canal de texto.');
  const painel = embedPainelInscricao(campeonato, 0);
  const mensagem = await canal.send({
    embeds: painel.embeds,
    components: toActionRows(painel.components)
  });
  campeonato.painelInscricaoMessageId = mensagem.id;
  if (typeof campeonato.save === 'function') {
    await campeonato.save();
  } else {
    await Campeonato.updateOne(
      { _id: campeonato._id },
      { $set: { painelInscricaoMessageId: mensagem.id } }
    );
  }
  // Botões atuais levam modo + ID do campeonato no custom_id
  // (ex.: btn_camp_inscrever_time_dc_3v3_<id>); valida pelo prefixo.
  const temBotao = mensagem.components?.some((linha) =>
    linha.components?.some((componente) => String(componente.customId || '').startsWith('btn_camp_inscrever'))
  );
  if (!temBotao) throw new Error('O Discord criou o painel sem botão de inscrição (prefixo btn_camp_inscrever).');
  return mensagem;
}

async function publicarPaineisCampeonato(guild, campeonato) {
  const resultado = { inscricoes: false, organizador: false, avisos: false };
  const buscarCanal = async (chave) => {
    try {
      const canal = await guild.channels.fetch(campeonato.canais?.[chave]);
      if (canal?.isTextBased?.()) return canal;
      throw new Error(`Canal ${chave} ausente ou não é um canal de texto.`);
    } catch (error) {
      console.error(`[campeonato.criar] não foi possível obter o canal ${chave} do campeonato ${campeonato._id}:`, error);
      return null;
    }
  };

  const canalInscricoes = await buscarCanal('inscricoes');
  if (canalInscricoes) {
    try {
      await publicarPainelInscricao(canalInscricoes, campeonato);
      resultado.inscricoes = true;
    } catch (error) {
      campeonato.painelInscricaoErro = true;
      console.error(`[campeonato.criar] erro ao publicar painel de inscrição no canal ${canalInscricoes.id}:`, error);
    }
  } else {
    campeonato.painelInscricaoErro = true;
  }

  const canalOrganizador = await buscarCanal('organizador');
  if (canalOrganizador) {
    try {
      const mensagem = await canalOrganizador.send(buildPainelOrganizadorCampeonato({ campeonato }));
      const mensagemId = mensagem.id;
      campeonato.painelOrganizador = {
        fixaMessageId: mensagemId,
        dinamicaMessageId: mensagemId,
        mensagens: {
          inscritos: mensagemId,
          checkin: mensagemId,
          partidas: mensagemId,
          gestao: mensagemId
        }
      };
      await campeonato.save();
      resultado.organizador = true;
    } catch (error) {
      console.error(`[campeonato.criar] erro ao publicar painel do organizador no canal ${canalOrganizador.id}:`, error);
    }
  }

  const canalAvisos = await buscarCanal('avisos');
  if (canalAvisos) {
    try {
      await canalAvisos.send({
        embeds: [{
          title: `📣 Avisos — ${campeonato.nome}`,
          description: `Inscrições abertas para o campeonato **${campeonato.nome}**. Acompanhe este canal para comunicados oficiais.`,
          color: 0xFF6B00
        }]
      });
      resultado.avisos = true;
    } catch (error) {
      console.error(`[campeonato.criar] erro ao publicar avisos no canal ${canalAvisos.id}:`, error);
    }
  }

  return resultado;
}

function temPermissaoOrganizador(member) {
  if (!member) return false;
  if (member.permissions?.has?.('Administrator')) return true;
  const orgRoleId = config.campeonato.cargoOrganizacaoId;
  return member.roles?.cache?.has?.(orgRoleId) || false;
}

function usuarioPodeAgirNoTime(member, time) {
  if (!member || !time) return false;
  if (temPermissaoOrganizador(member)) return true;
  return ehMembroDoTime(member, time);
}

function parseDataBR(texto) {
  const match = String(texto || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return null;
  const [, dd, mm, yyyy] = match;
  const dia = Number(dd);
  const mes = Number(mm);
  const ano = Number(yyyy);
  const data = new Date(ano, mes - 1, dia, 23, 59, 59);
  if (data.getFullYear() !== ano || data.getMonth() !== mes - 1 || data.getDate() !== dia) return null;
  return data;
}

function parseDataHoraBR(texto) {
  const match = String(texto || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+([01]\d|2[0-3]):([0-5]\d))?$/);
  if (!match) return null;
  const [, dd, mm, yyyy, hh, min] = match;
  const dia = Number(dd); const mes = Number(mm); const ano = Number(yyyy);
  const data = hh === undefined
    ? new Date(ano, mes - 1, dia, 23, 59, 59)
    : new Date(ano, mes - 1, dia, Number(hh), Number(min), 0);
  if (data.getFullYear() !== ano || data.getMonth() !== mes - 1 || data.getDate() !== dia) return null;
  return data;
}

function limiteInscricoesPadrao(dataInicio, horarioInicio) {
  const { dataInicio: inicio } = construirPeriodoEvento(dataInicio, horarioInicio);
  return new Date(inicio.getTime() - 60 * 60 * 1000);
}

function construirPeriodoEvento(dataInicio, horarioInicio, duracaoMin = 180) {
  const horario = String(horarioInicio || '').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!horario) throw new Error('Horário inválido. Use o formato HH:MM.');

  const inicio = new Date(dataInicio);
  if (Number.isNaN(inicio.getTime())) throw new Error('Data de início inválida.');
  inicio.setHours(Number(horario[1]), Number(horario[2]), 0, 0);

  const fim = new Date(inicio.getTime() + duracaoMin * 60 * 1000);
  return { dataInicio: inicio, dataFim: fim };
}

async function safeReply(interaction, options) {
  try {
    if (interaction.deferred && !interaction.replied) {
      return await interaction.editReply(options);
    }
    if (interaction.replied) {
      return await interaction.followUp(options);
    }
    return await interaction.reply(options);
  } catch {
    if (interaction.channel?.isTextBased?.()) {
      const content = typeof options === 'string' ? options : options?.content || 'Erro ao responder interação.';
      return await interaction.channel.send(content).catch(() => {});
    }
  }
}

async function onAbrirPainelCriacao(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps pode criar eventos.', flags: 64 });
  }
  return interaction.showModal(buildConfigModal());
}

function buildConfigModal() {
  const modal = new ModalBuilder()
    .setCustomId('modal_dados_campeonato')
    .setTitle('Novo Campeonato — Dados');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('nome_campeonato')
        .setLabel('Nome do Campeonato')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('Ex: Ômega #42')
        .setMinLength(3)
        .setMaxLength(50)
        .setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('data_inicio')
        .setLabel('Data de Início')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('01/12/2026')
        .setMaxLength(10)
        .setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('data_limite')
        .setLabel('Inscrições até')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('Vazio = 1h antes do início · ou 30/11/2026 18:00')
        .setMaxLength(16)
        .setRequired(false)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('horario_base')
        .setLabel('Horário Base')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('19:00')
        .setMaxLength(5)
        .setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('descricao')
        .setLabel('Carta do Organizador')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('Regras extras, premiação, mensagem para os jogadores (opcional)')
        .setMaxLength(500)
        .setRequired(false)
    )
  );
  return modal;
}

async function onSubmitConfigDados(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Sem permissao.', flags: 64 });
  }
  const nome = interaction.fields.getTextInputValue('nome_campeonato');
  const dataInicioStr = interaction.fields.getTextInputValue('data_inicio') || '';
  const dataInicio = parseDataBR(dataInicioStr);
  const textoLimite = interaction.fields.getTextInputValue('data_limite')?.trim() || '';
  const horarioInicio = interaction.fields.getTextInputValue('horario_base')?.trim() || '19:00';
  const descricao = interaction.fields.getTextInputValue('descricao')?.trim() || '';

  if (!dataInicio) {
    return interaction.reply({ content: 'Data de início inválida. Use uma data real no formato DD/MM/AAAA.', flags: 64 });
  }
  if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(horarioInicio)) {
    return interaction.reply({ content: 'Horário inválido. Use o formato HH:MM, entre 00:00 e 23:59.', flags: 64 });
  }
  const dataLimite = textoLimite ? parseDataHoraBR(textoLimite) : limiteInscricoesPadrao(dataInicio, horarioInicio);
  const inicioEvento = construirPeriodoEvento(dataInicio, horarioInicio).dataInicio;
  if (!dataLimite || dataLimite > inicioEvento) {
    return interaction.reply({ content: 'Prazo de inscrições inválido. Use DD/MM/AAAA HH:MM, até o horário de início — ou deixe vazio para fechar 1h antes.', flags: 64 });
  }

  const userId = interaction.user.id;
  const cfgAnterior = obterSessaoConfig(userId) || {};
  salvarSessaoConfig(userId, {
    ...cfgAnterior,
    nome,
    dataInicio,
    dataLimiteInscricoes: dataLimite,
    horarioInicio,
    descricao,
    etapa: cfgAnterior.etapa || 'geral',
    simultaneo: cfgAnterior.simultaneo ?? true,
    fasesFinaisSequenciais: cfgAnterior.fasesFinaisSequenciais || 'semi-final',
    modo: cfgAnterior.modo || null,
    ranksSelecionados: cfgAnterior.ranksSelecionados || [],
    baseadoEmInscricoes: cfgAnterior.baseadoEmInscricoes ?? null,
    formato: cfgAnterior.formato || null,
  });

  return interaction.reply({
    ...buildConfigPanel(userId),
    flags: 64
  });
}

function estimativaConfig(cfg, numTimes) {
  return estimarDuracao({
    numTimes,
    formato: cfg.formato || 'single',
    modo: cfg.modo || '2v2',
    simultaneo: cfg.simultaneo !== false,
    fasesFinaisSequenciais: cfg.fasesFinaisSequenciais,
    intervaloMin: 20
  });
}

function rotuloPartidasConfig(cfg) {
  return cfg.simultaneo === false
    ? 'sequenciais (uma por vez, incluindo as fases finais)'
    : `simultâneas · ${rotuloFasesFinais(cfg.fasesFinaisSequenciais)}`;
}

// Resumo vivo da Etapa 1/2: sem limite/formato fechados, mostra cenários de
// referência por rank para o organizador enxergar o custo da escolha antes
// de confirmar (trava séria de duração, 20/12/2026).
function linhaDuracaoEtapaUm(cfg) {
  const cenarios = [8, 16, 32].map((numTimes) => estimativaConfig(cfg, numTimes));
  const partes = cenarios.map((est) => `${est.numTimes} times ~${formatarDuracao(est.duracaoMin)}`);
  let linha = `⏳ Duração estimada por rank (${cfg.formato ? 'formato escolhido' : 'eliminatória simples'}, intervalo de 20min entre rodadas): ${partes.join(' · ')}`;
  if (cenarios.some((est) => est.nivel === 'trava')) {
    linha += '\n🔴 Nesse ritmo passa do máximo de 4h — simultâneas ou limite de times encurtam muito.';
  } else if (cenarios.some((est) => est.nivel === 'aviso')) {
    linha += '\n🟡 Nesse ritmo passa do padrão de 3h com muitos times.';
  }
  if (cfg.baseadoEmInscricoes === true) {
    linha += '\nTimes ilimitados: ao fechar as inscrições, o Ômot confere a duração real e pede confirmação se passar de 4h.';
  } else if (cfg.baseadoEmInscricoes === false) {
    linha += '\nA estimativa exata do limite escolhido aparece na Etapa 2/2.';
  }
  return linha;
}

function chaveConfirmacaoDuracao(cfg) {
  return JSON.stringify([cfg.modo, cfg.formato, cfg.limiteInscricoes, cfg.simultaneo !== false, normalizarFasesFinais(cfg.fasesFinaisSequenciais)]);
}

async function estimativaCampeonato(campeonato, numTimes) {
  let { simultaneo, fasesFinaisSequenciais } = campeonato;
  if (simultaneo === undefined && campeonato.eventoId) {
    const evento = await Evento.findById(campeonato.eventoId).lean().catch(() => null);
    if (evento) {
      simultaneo = evento.simultaneo;
      fasesFinaisSequenciais = fasesFinaisSequenciais ?? evento.fasesFinaisSequenciais;
    }
  }
  return estimarDuracao({
    numTimes,
    formato: campeonato.modalidade || campeonato.formato || 'single',
    modo: campeonato.modo || '2v2',
    simultaneo: simultaneo !== false,
    fasesFinaisSequenciais,
    intervaloMin: campeonato.intervaloPartidasMin || 20
  });
}

function buildConfigPanel(userId, configOverride) {
  const cfg = configOverride || obterSessaoConfig(userId);
  if (!cfg || sessaoExpirada(cfg)) return payloadSessaoCriacaoExpirada();
  const avancado = cfg.etapa === 'avancado';
  const nomeRanks = (cfg.ranksSelecionados || [])
    .map((rank) => {
      const item = config.ranks.find((option) => option.key === rank);
      return item ? `${item.emoji} ${item.label}` : rank;
    });
  const dataInicio = new Date(cfg.dataInicio).toLocaleDateString('pt-BR');
  const dataLimite = new Date(cfg.dataLimiteInscricoes).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const campos = avancado
    ? [
      {
        name: '📋 Resumo do campeonato',
        value: `**${cfg.nome}**\n📅 ${dataInicio} às ${cfg.horarioInicio} · inscrições até ${dataLimite}\n⚔️ ${getModoLabel(cfg.modo)} · 🝅 ${nomeRanks.join(', ')} (${nomeRanks.length})`,
        inline: true
      },
      {
        name: '⚙️ Formato e limite',
        value: [
          cfg.baseadoEmInscricoes === false
            ? `👥 ${cfg.limiteInscricoes ? `${cfg.limiteInscricoes} times` : 'Defina o limite'}`
            : '👥 Inscrições ilimitadas',
          `🝆 ${cfg.formato ? (obterFormatosDisponiveis(cfg).find((formato) => formato.value === cfg.formato)?.label || cfg.formato) : 'Escolha o formato'}`,
          modoPermiteTipoDupla(cfg.modo) ? `🤝 ${cfg.tipoDupla || 'Escolha o tipo de equipe'}` : null,
          `⏱️ Partidas ${rotuloPartidasConfig(cfg)}`
        ].filter(Boolean).join('\n'),
        inline: true
      },
      {
        name: '⏳ Duração estimada',
        value: cfg.limiteInscricoes && cfg.formato
          ? textoEstimativa(estimativaConfig(cfg, cfg.limiteInscricoes))
          : 'Defina o limite de times e o formato para ver a estimativa (padrão até 3h; acima de 4h pede confirmação).',
        inline: false
      }
    ]
    : [];
  const faltandoEtapaUm = [
    cfg.modo ? null : 'modo de jogo',
    nomeRanks.length ? null : 'ranks',
    typeof cfg.baseadoEmInscricoes === 'boolean' ? null : 'limite de times'
  ].filter(Boolean);
  const descricaoEtapaUm = `**${cfg.nome}** • ${dataInicio} às ${cfg.horarioInicio}\n` +
    `Inscrições abertas até: ${dataLimite}\n\n` +
    `⚔️ Modo: ${cfg.modo ? getModoLabel(cfg.modo) : 'escolha abaixo'}\n` +
    `🏅 Ranks: ${nomeRanks.length ? nomeRanks.join(', ') : 'escolha abaixo (pode vários)'}\n` +
    `⏱️ Partidas: ${rotuloPartidasConfig(cfg)}\n` +
    `${linhaDuracaoEtapaUm(cfg)}\n` +
    `👥 Times: ${cfg.baseadoEmInscricoes === true ? 'ilimitados' : cfg.baseadoEmInscricoes === false ? 'com limite (número na próxima etapa)' : 'escolha abaixo'}\n\n` +
    (faltandoEtapaUm.length ? `Falta escolher: ${faltandoEtapaUm.join(', ')}.` : 'Tudo escolhido — pode continuar.');
  const embed = {
    title: avancado ? '⚙️ Configurar campeonato — Etapa 2/2' : '⚙️ Configurar Campeonato — Etapa 1/2',
    description: avancado
      ? `◝┝┝┝┝┝┝┝┝◝  **Etapa 2 de 2**\n**${cfg.nome}** · ${dataInicio} às ${cfg.horarioInicio} · inscrições até ${dataLimite}\nRevise o resumo e escolha formato e limite.${cfg.descricao ? `\n\n_${cfg.descricao}_` : ''}`
      : descricaoEtapaUm,
    color: 0xFF8C00,
    ...(avancado ? { fields: campos } : {})
  };

  const botoes = [];
  const componentes = [];
  if (!avancado) {
    const modos = [
      { value: 'duelos', modo: '1v1', label: 'Duelos (x1)', emoji: '⚔️', description: '1v1' },
      { value: 'duplas', modo: '2v2', label: 'Duplas (x2)', emoji: '👥', description: '2v2' },
      { value: '3v3', modo: '3v3', label: 'Triplas (x3)', emoji: '⚔️', description: '3v3' },
      { value: 'squad', modo: '4v4', label: 'Esquadrões (x4)', emoji: '🛡️', description: '4v4 · revezamento de duplas' },
      { value: '6v6', modo: '6v6', label: 'Sextetos (x6)', emoji: '👥', description: '6v6' },
      { value: '8v8', modo: '8v8', label: 'Octetos (x8)', emoji: '👥', description: '8v8' },
      { value: '10v10', modo: '10v10', label: '10 jogadores', emoji: '👥', description: '10v10' },
      { value: '12v12', modo: '12v12', label: '12 jogadores', emoji: '👥', description: '12v12' }
    ];
    const selectModo = new StringSelectMenuBuilder()
      .setCustomId('modo_jogo')
      .setPlaceholder('⚔️ Escolha o modo de jogo')
      .setMinValues(1)
      .setMaxValues(1)
      .addOptions(modos.map(({ value, modo, label, emoji, description }) => ({
        label,
        value,
        emoji,
        description,
        default: cfg.modo === modo
      })));
    const selectRanks = new StringSelectMenuBuilder()
      .setCustomId('ranks_selecao')
      .setPlaceholder(nomeRanks.length
        ? `${nomeRanks.length} rank${nomeRanks.length === 1 ? '' : 's'} selecionado${nomeRanks.length === 1 ? '' : 's'}`
        : '🏅 Ranks do campeonato (pode escolher vários)')
      .setMinValues(1)
      .setMaxValues(Math.min(8, config.ranks.length))
      .addOptions(config.ranks.map((rank) => ({
        label: rank.label,
        value: rank.key,
        emoji: rank.emoji,
        default: cfg.ranksSelecionados?.includes(rank.key) || false
      })));
    const fasesFinais = normalizarFasesFinais(cfg.fasesFinaisSequenciais);
    const selectSimultaneo = new StringSelectMenuBuilder()
      .setCustomId('simultaneidade')
      .setPlaceholder('⏱️ Como as partidas acontecem?')
      .setMinValues(1)
      .setMaxValues(1)
      .addOptions([
        { label: 'Simultâneas + semifinal/final sequenciais', value: 'simultaneas-semi-final', description: 'Padrão: rápido no início, uma por vez no fim para gravar', default: cfg.simultaneo !== false && fasesFinais === 'semi-final' },
        { label: 'Simultâneas + só a final sequencial', value: 'simultaneas-final', description: 'Semifinais ao mesmo tempo; final isolada', default: cfg.simultaneo !== false && fasesFinais === 'final' },
        { label: 'Simultâneas sempre', value: 'simultaneas-nenhuma', description: 'O mais curto: fases finais também ao mesmo tempo', default: cfg.simultaneo !== false && fasesFinais === 'nenhuma' },
        { label: 'Sequenciais (tudo uma por vez)', value: 'sequenciais', description: 'Para gravar/transmitir tudo; dura muito mais', default: cfg.simultaneo === false }
      ]);
    const selectEntrada = new StringSelectMenuBuilder()
      .setCustomId('modo_entrada')
      .setPlaceholder('👥 Quantos times podem entrar?')
      .setMinValues(1)
      .setMaxValues(1)
      .addOptions([
        { label: 'Times Ilimitados', value: 'ilimitados', description: 'Inscrições abertas; formato decidido depois', default: cfg.baseadoEmInscricoes === true },
        { label: 'Definir Limite', value: 'definir_limite', description: 'Fecha ao encher; chave já desenhada', default: cfg.baseadoEmInscricoes === false }
      ]);
    componentes.push(
      new ActionRowBuilder().addComponents(selectModo),
      new ActionRowBuilder().addComponents(selectRanks),
      new ActionRowBuilder().addComponents(selectSimultaneo),
      new ActionRowBuilder().addComponents(selectEntrada)
    );
    botoes.push(
      new ButtonBuilder()
        .setCustomId('continuar_etapa1')
        .setLabel('Continuar →')
        .setStyle(ButtonStyle.Primary)
        .setEmoji('➡️')
        .setDisabled(!cfg.modo || !cfg.ranksSelecionados?.length || typeof cfg.baseadoEmInscricoes !== 'boolean'),
      new ButtonBuilder()
        .setCustomId('cancelar_camp')
        .setLabel('Cancelar')
        .setStyle(ButtonStyle.Danger)
    );
  } else {
    if (modoPermiteTipoDupla(cfg.modo)) {
      const selectTipoDupla = new StringSelectMenuBuilder()
        .setCustomId('select_config_tipo_dupla')
        .setPlaceholder('Escolha se as equipes serão fixas ou sorteadas')
        .addOptions([
          { label: 'Fixa', value: 'FIXA', default: cfg.tipoDupla === 'FIXA' },
          { label: 'Sorteada', value: 'SORTEADA', default: cfg.tipoDupla === 'SORTEADA' }
        ]);
      componentes.push(new ActionRowBuilder().addComponents(selectTipoDupla));
    }
    if (cfg.baseadoEmInscricoes === false) {
      const botaoLimite = new ButtonBuilder()
        .setCustomId('btn_config_limite')
        .setLabel(cfg.limiteInscricoes ? `Limite: ${cfg.limiteInscricoes} times` : 'Definir limite de times')
        .setStyle(ButtonStyle.Secondary);
      componentes.push(new ActionRowBuilder().addComponents(botaoLimite));
    }
    const formatos = obterFormatosDisponiveis(cfg);
    if (cfg.formato && !formatos.some((formato) => formato.value === cfg.formato)) cfg.formato = null;
    const selectFormato = new StringSelectMenuBuilder()
      .setCustomId('select_config_formato')
      .setPlaceholder('Escolha o formato das partidas')
      .setDisabled(cfg.baseadoEmInscricoes === false && Number(cfg.limiteInscricoes) < 4)
      .addOptions(formatos.map((formato) => ({
        label: formato.label,
        value: formato.value,
        description: formato.description,
        default: cfg.formato === formato.value
      })));
    componentes.push(new ActionRowBuilder().addComponents(selectFormato));
    botoes.push(
      new ButtonBuilder()
        .setCustomId('btn_config_voltar')
        .setLabel('Voltar')
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId('btn_config_criar')
        .setLabel('Criar campeonato')
        .setStyle(ButtonStyle.Success)
        .setDisabled(!isConfigComplete(cfg))
    );
    if (botoes.length) componentes.push(new ActionRowBuilder().addComponents(botoes));
    componentes.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('btn_config_cancelar')
        .setLabel('Cancelar criação')
        .setStyle(ButtonStyle.Danger)
    ));
  }

  if (!avancado) componentes.push(new ActionRowBuilder().addComponents(botoes));
  return { embeds: [embed], components: componentes };
}

async function atualizarPainelConfig(interaction, userId, nome) {
  const inicio = diagInicio(nome, interaction);
  try {
    // Uma chamada só: deferUpdate + editReply são duas idas ao Discord e,
    // se a primeira pendura, o painel nunca atualiza e nada é registrado
    // (teste guiado de 20/12/2026: seleções recebidas, nenhum ack/erro).
    const inicioBuild = Date.now();
    const payload = buildConfigPanel(userId);
    const buildMs = Date.now() - inicioBuild;
    const resultado = await interaction.update(payload);
    console.log(`[Diag Campeonato] ${nome} build=${buildMs}ms total=${Date.now() - inicio}ms`);
    return resultado;
  } catch (error) {
    console.error(`[Diag Campeonato] ${nome} falhou total=${Date.now() - inicio}ms:`, {
      message: error?.message,
      code: error?.code
    });
    throw error;
  }
}

function isConfigComplete(cfg) {
  if (!cfg.modo) return false;
  if (modoPermiteTipoDupla(cfg.modo) && !['FIXA', 'SORTEADA'].includes(cfg.tipoDupla)) return false;
  if (!cfg.ranksSelecionados?.length) return false;
  if (typeof cfg.baseadoEmInscricoes !== 'boolean' || !cfg.formato) return false;
  if (cfg.baseadoEmInscricoes === false
    && (!Number.isInteger(cfg.limiteInscricoes) || cfg.limiteInscricoes < minimoTimesFormato(cfg.formato))) return false;
  return true;
}

function obterFormatosDisponiveis(cfg) {
  const formatos = [
    { value: 'single', label: 'Eliminatória simples', description: 'Chave única' },
    { value: 'double', label: 'Eliminatória dupla', description: 'Chave de vencedores e repescagem' },
    { value: 'round-robin', label: 'Round robin', description: 'Todos contra todos' },
    { value: 'grupos-mata-mata', label: 'Grupos + mata-mata', description: 'Fase de grupos e eliminatória' }
  ];
  const totalConhecido = Number(cfg.limiteInscricoes) || 0;
  return cfg.baseadoEmInscricoes === false && totalConhecido < minimoTimesFormato('grupos-mata-mata')
    ? formatos.filter((formato) => formato.value !== 'grupos-mata-mata')
    : formatos;
}

function getSectionPreview(cfg, key) {
  switch (key) {
    case 'dados': return `${new Date(cfg.dataInicio).toLocaleDateString('pt-BR')} | ${cfg.horarioInicio}`;
    case 'simultaneo': return cfg.simultaneo === false ? 'Escalonadas' : 'Simultâneas';
    case 'modo': return cfg.modo ? getModoLabel(cfg.modo) : '—';
    case 'tipoDupla': return modoPermiteTipoDupla(cfg.modo) ? (cfg.tipoDupla || 'Escolha fixa ou sorteada') : 'Não se aplica';
    case 'ranks': return cfg.ranksSelecionados?.length ? cfg.ranksSelecionados.map((r) => (config.ranks.find((cr) => cr.key === r)?.label || r)).join(', ') : '—';
    case 'entrada': return cfg.baseadoEmInscricoes === true ? 'Times ilimitados' : cfg.baseadoEmInscricoes === false ? 'Limitar número de times' : '—';
    case 'formato': return cfg.formato || '—';
    case 'criar': return isConfigComplete(cfg) ? 'Pronto para criar' : 'Complete as seções acima';
    default: return '—';
  }
}

function getModoLabel(modo) {
  const map = {
    '1v1': 'Duelos (x1)',
    '2v2': 'Duplas (x2)',
    '3v3': 'Triplas (x3)',
    '4v4': 'Quartetos (x4, duplas intercaladas)',
    '6v6': 'Sextetos (x6, duplas intercaladas)',
    '8v8': 'Octetos (x8, duplas intercaladas)'
  };
  return map[modo] || modo;
}

function modoPermiteTipoDupla(modo) {
  return Number.parseInt(String(modo || ''), 10) > 1;
}

// Legacy - será removido
async function onBotaoCriarEvento(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const modal = new ModalBuilder()
    .setCustomId('modal_criar_evento')
    .setTitle('Criar Evento de Campeonato');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('evento_nome')
        .setLabel('Nome do Evento (ex: Omega #42)')
        .setStyle(TextInputStyle.Short)
        .setMinLength(3)
        .setMaxLength(60)
        .setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('evento_data_inicio')
        .setLabel('Data de inicio (DD/MM/AAAA)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('01/12/2026')
        .setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('evento_data_limite')
        .setLabel('Data limite das inscrições (DD/MM/AAAA)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('30/11/2026')
        .setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('evento_horario_inicio')
        .setLabel('Horario de inicio (HH:MM)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('19:00')
        .setRequired(true)
    )
  );
  return interaction.showModal(modal);
}

async function onSubmitCriarEvento(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Sem permissao.', flags: 64 });
  }
  const nome = interaction.fields.getTextInputValue('evento_nome');
  const dataInicioStr = interaction.fields.getTextInputValue('evento_data_inicio') || '';
  const dataInicio = parseDataBR(dataInicioStr);
  const dataLimite = parseDataBR(interaction.fields.getTextInputValue('evento_data_limite') || '');
  const horarioInicio = interaction.fields.getTextInputValue('evento_horario_inicio')?.trim() || '19:00';

  if (!dataInicio) {
    return interaction.reply({ content: 'Data invalida. Use o formato DD/MM/AAAA.', flags: 64 });
  }
  if (!dataLimite || dataLimite > dataInicio) {
    return interaction.reply({ content: 'Data limite inválida. Ela deve ser igual ou anterior à data do evento.', flags: 64 });
  }

  selecaoRanks.set(`camp:selecao:${interaction.user.id}`, tocarSessao({ nome, dataInicio, dataFim: dataInicio, dataLimiteInscricoes: dataLimite, horarioInicio, modo: null, tipoDupla: null, baseadoEmInscricoes: null, limiteInscricoes: null, modalidade: null, ranksSelecionados: [] }));
  const select = new StringSelectMenuBuilder()
    .setCustomId('modal_config_modo')
    .setPlaceholder('Configure o evento')
    .addOptions([
      { label: '1v1', value: '1v1', description: 'Individual' },
      { label: '2v2', value: '2v2', description: 'Duplas fixas' },
      { label: '3v3', value: '3v3', description: 'Padrão' },
      { label: '4v4', value: '4v4', description: 'Duplas mescladas' },
      { label: '6v6', value: '6v6', description: 'Duplas mescladas' },
      { label: '8v8', value: '8v8', description: 'Duplas mescladas' },
      { label: '10v10', value: '10v10', description: 'Duplas mescladas' },
      { label: '12v12', value: '12v12', description: 'Duplas mescladas' }
    ]);
  await interaction.update({
    content: 'Escolha o **modo de jogo**:',
    embeds: [],
    components: [new ActionRowBuilder().addComponents(select)]
  });
}

async function onToggleRank(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const rank = interaction.customId.replace('btn_camp_rank_toggle_', '');
  const selecao = obterSelecaoCriacao(interaction.user.id);
  if (!selecao) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }
  const idx = selecao.ranksSelecionados.indexOf(rank);
  if (idx >= 0) selecao.ranksSelecionados.splice(idx, 1);
  else selecao.ranksSelecionados.push(rank);
  selecaoRanks.set(`camp:selecao:${interaction.user.id}`, selecao);
  const ranksEmbed = embedSelecionarRanks({
    nome: selecao.nome,
    dataInicio: selecao.dataInicio,
    dataFim: selecao.dataFim,
    ranksSelecionados: selecao.ranksSelecionados
  });
  return interaction.update({
    embeds: ranksEmbed.embeds,
    components: toActionRows(ranksEmbed.components)
  });
}

async function onConfirmarRanks(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const selecao = obterSelecaoCriacao(interaction.user.id);
  if (!selecao) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }
  if (selecao.ranksSelecionados.length === 0) {
    return interaction.update({ content: 'Selecione ao menos 1 rank antes de confirmar.', embeds: [], components: [] });
  }
  const select = new StringSelectMenuBuilder()
    .setCustomId('modal_config_baseado')
    .setPlaceholder('Baseado em inscrições?')
    .addOptions([
      { label: 'SIM', value: 'SIM', description: 'Formar times por inscrição' },
      { label: 'NÃO', value: 'NAO', description: 'Times pré-definidos' }
    ]);
  await interaction.update({
    content: 'Evento com ' + selecao.ranksSelecionados.length + ' rank(s). Evento **baseado em inscrições**?',
    embeds: [],
    components: [new ActionRowBuilder().addComponents(select)]
  });
}

async function onModalSimultaneo(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const valor = interaction.values[0];
  const simultaneo = valor === 'SIM';
  const selecao = obterSelecaoCriacao(interaction.user.id);
  if (!selecao) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }
  selecao.simultaneo = simultaneo;
  selecaoRanks.set(`camp:selecao:${interaction.user.id}`, selecao);
  const preview3h = gerarDescricaoEvento({
    dataInicio: selecao.dataInicio,
    duracaoMin: 180,
    numTimes: 0,
    modo: selecao.modo || 'simples',
    simultaneo,
    horarioInicio: selecao.horarioInicio
  });
  const preview4h = gerarDescricaoEvento({
    dataInicio: selecao.dataInicio,
    duracaoMin: 240,
    numTimes: 0,
    modo: selecao.modo || 'simples',
    simultaneo,
    horarioInicio: selecao.horarioInicio
  });
  const select = new StringSelectMenuBuilder()
    .setCustomId('modal_duracao')
    .setPlaceholder('Escolha a duração do campeonato')
    .addOptions([
      { label: '3h (padrão)', value: '180', description: 'Previsão: ' + preview3h.horaInicio + ' às ' + preview3h.horaFim },
      { label: '4h', value: '240', description: 'Previsão: ' + preview4h.horaInicio + ' às ' + preview4h.horaFim }
    ]);
  await interaction.update({
    content: 'Escolha a duração do campeonato:',
    embeds: [{
      title: '❱️ Prévia — 3h (padrão)',
      description: preview3h.descricao,
      color: 0xFF6B00
    }],
    components: [new ActionRowBuilder().addComponents(select)]
  });
}

async function onModalDuracao(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const duracaoMin = Number(interaction.values[0]) || 180;
  const selecao = obterSelecaoCriacao(interaction.user.id);
  if (!selecao) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }
  selecao.duracaoMin = duracaoMin;
  selecaoRanks.set(`camp:selecao:${interaction.user.id}`, selecao);
  const preview = gerarDescricaoEvento({
    dataInicio: selecao.dataInicio,
    duracaoMin: duracaoMin,
    numTimes: 0,
    modo: selecao.modo || 'simples',
    simultaneo: selecao.simultaneo,
    horarioInicio: selecao.horarioInicio
  });
  const embed = {
    title: '📋 Confira os dados do evento',
    description: '**Nome:** ' + selecao.nome + '\n' +
      '**Data de início:** ' + new Date(selecao.dataInicio).toLocaleDateString('pt-BR') + '\n' +
      '**Modo:** ' + selecao.modo + '\n' +
      '**Tipo Dupla:** ' + selecao.tipoDupla + '\n' +
      '**Baseado em Inscrições:** ' + (selecao.baseadoEmInscricoes ? 'SIM' : 'NÃO') + '\n' +
      '**Ranks:** ' + selecao.ranksSelecionados.map((r) => r.toUpperCase()).join(', ') + '\n' +
      '**Formato:** ' + (selecao.simultaneo ? 'SIMULTÂNEO' : 'ESCALONADO') + '\n' +
      '**Duração:** ' + duracaoMin + ' min\n' +
      '**3º Lugar:** SIM (padrão)\n\n' +
      '**Previsão:** ' + preview.horaInicio + ' às ' + preview.horaFim + '\n' +
      preview.descricao,
    color: 0xFF6B00
  };
  const components = [[
    { type: 2, style: 3, label: '✅ Confirmar e Criar Evento', custom_id: 'btn_camp_confirmar_criacao', emoji: { name: '✅' } },
    { type: 2, style: 4, label: '❌ Cancelar', custom_id: 'btn_camp_cancelar_criacao', emoji: { name: '❌' } }
  ]];
  return interaction.update({
    content: 'Confira os dados do evento antes de criar:',
    embeds: [embed],
    components: toActionRows(components)
  });
}

async function onConfirmarCriacao(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const selecao = obterSelecaoCriacao(interaction.user.id);
  if (!selecao) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }
  const [horaInicio, minutoInicio] = (selecao.horarioInicio || '19:00').split(':').map(Number);
  const dataInicio = new Date(selecao.dataInicio);
  dataInicio.setHours(horaInicio, minutoInicio, 0, 0);
  const dataFim = new Date(dataInicio);
  dataFim.setMinutes(dataFim.getMinutes() + (selecao.duracaoMin || 180));
  await interaction.deferUpdate();
  await interaction.editReply({ content: 'Criando categoria, canais e campeonatos...', embeds: [], components: [] });
  try {
    const resultado = await criarEvento(interaction.guild, {
      nome: selecao.nome,
      dataInicio,
      dataFim,
      ranksSelecionados: selecao.ranksSelecionados,
      organizadorId: interaction.user.id,
      modo: selecao.modo,
      tipoDupla: selecao.tipoDupla,
      baseadoEmInscricoes: selecao.baseadoEmInscricoes,
      limiteInscricoes: selecao.limiteInscricoes,
      modalidade: selecao.modalidade,
      dataLimiteInscricoes: selecao.dataLimiteInscricoes,
      simultaneo: selecao.simultaneo !== false,
      duracaoMin: selecao.duracaoMin || 180,
      temTerceiroLugar: true,
      horarioInicio: selecao.horarioInicio
    });
    selecaoRanks.delete(`camp:selecao:${interaction.user.id}`);
    const eventosCriados = [];
    for (const camp of resultado.campeonatos) {
      await publicarPaineisCampeonato(interaction.guild, camp);
      eventosCriados.push(camp);
    }
    return interaction.editReply(embedEventoCriado({
      evento: resultado.evento,
      categoria: resultado.categoria,
      campeonatos: eventosCriados
    }));
  } catch (error) {
    if (error instanceof EventoError) {
      return interaction.editReply({ content: error.message });
    }
    console.error('[campeonato.criarEvento] erro:', error);
    return interaction.editReply({ content: 'Erro ao criar evento. Verifique permissoes do bot e tente novamente.' });
  }
}

async function onCancelarCriacao(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  selecaoRanks.delete(`camp:selecao:${interaction.user.id}`);
  return interaction.update({ content: 'Criacao cancelada.', embeds: [], components: [] });
}

async function onBotaoInscrever(interaction) {
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) {
    return interaction.reply({ content: 'Este canal nao e de inscricao de campeonato.', flags: 64 });
  }
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.reply({ content: 'Inscricoes nao estao abertas.', flags: 64 });
  }
  if (Number(campeonato.maxJogadoresPorTime) <= 1) return registrarInscricaoIndividual(interaction, campeonato);

  return abrirFormularioInscricaoTime(interaction, campeonato);
}

async function registrarInscricaoIndividual(interaction, campeonato) {
  await interaction.deferReply({ flags: 64 });
  try {
    const { time, dadosCapitao } = await inscreverCapitao({ guild: interaction.guild, member: interaction.member, campeonato });
    return interaction.editReply(embedInscricaoConfirmada({ time, capitao: dadosCapitao }));
  } catch (error) {
    if (error instanceof InscricaoError || error instanceof ValidacaoInscricaoError) return interaction.editReply({ content: error.message });
    throw error;
  }
}

async function onAbrirModalInscricao2v2Time(interaction) {
  const campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId) || await Campeonato.findById(interaction.customId.split('_').pop());
  if (!campeonato) return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  if (campeonato.status !== 'INSCRICOES_ABERTAS') return interaction.reply({ content: 'Inscrições não estão abertas.', flags: 64 });
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_inscricao_2v2_time_${campeonato._id}`)
    .setTitle('Inscrever Time - 2v2');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('capitao').setLabel('Usuário capitão (nick/ID/menção)').setStyle(TextInputStyle.Short).setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('jogador2').setLabel('Segundo jogador (nick/ID/menção)').setStyle(TextInputStyle.Short).setRequired(true)
    )
  );
  return interaction.showModal(modal);
}

async function onAbrirModalInscricao2v2Externo(interaction) {
  const campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId) || await Campeonato.findById(interaction.customId.split('_').pop());
  if (!campeonato) return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  if (campeonato.status !== 'INSCRICOES_ABERTAS') return interaction.reply({ content: 'Inscrições não estão abertas.', flags: 64 });
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_inscricao_2v2_externo_${campeonato._id}`)
    .setTitle('Inscrever Time Externo - 2v2');
  modal.addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('nick_capitao').setLabel('Nick do capitão').setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('contato_capitao').setLabel('Nº ou nick Discord do capitão').setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('nick_jogador2').setLabel('Nick do segundo jogador').setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('contato_jogador2').setLabel('Nº ou nick Discord do segundo jogador').setStyle(TextInputStyle.Short).setRequired(true))
  );
  return interaction.showModal(modal);
}

async function onAbrirModalInscricaoIndividual(interaction) {
  const campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId) || await Campeonato.findById(interaction.customId.split('_').pop());
  if (!campeonato) return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  if (campeonato.status !== 'INSCRICOES_ABERTAS') return interaction.reply({ content: 'Inscrições não estão abertas.', flags: 64 });
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_inscricao_individual_${campeonato._id}`)
    .setTitle('Inscrição Individual');
  modal.addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('nick').setLabel('Nick').setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('contato').setLabel('Nº ou nick Discord').setStyle(TextInputStyle.Short).setRequired(true))
  );
  return interaction.showModal(modal);
}

async function onAbrirModalInscricao3v3TimeDiscord(interaction) {
  const campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId) || await Campeonato.findById(interaction.customId.split('_').pop());
  if (!campeonato) return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  if (campeonato.status !== 'INSCRICOES_ABERTAS') return interaction.reply({ content: 'Inscrições não estão abertas.', flags: 64 });
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_inscricao_3v3_time_dc_${campeonato._id}`)
    .setTitle('Inscrever Time - 3v3 (Discord)');
  modal.addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('nome_time').setLabel('Nome do time').setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('capitao').setLabel('Capitão (usuário Discord)').setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('jogador2').setLabel('Jogador 2 (usuário Discord)').setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('jogador3').setLabel('Jogador 3 (usuário Discord)').setStyle(TextInputStyle.Short).setRequired(true))
  );
  return interaction.showModal(modal);
}

async function onAbrirModalInscricao3v3ExternoEtapa1(interaction) {
  const campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId) || await Campeonato.findById(interaction.customId.split('_').pop());
  if (!campeonato) return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  if (campeonato.status !== 'INSCRICOES_ABERTAS') return interaction.reply({ content: 'Inscrições não estão abertas.', flags: 64 });
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_inscricao_3v3_externo_${campeonato._id}_1`)
    .setTitle('Inscrever Externo - 3v3 (Etapa 1)');
  modal.addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('nome_time').setLabel('Nome do time').setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('nick_capitao').setLabel('Nick do capitão').setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('contato_capitao').setLabel('Nº ou nick Discord do capitão').setStyle(TextInputStyle.Short).setRequired(true))
  );
  return interaction.showModal(modal);
}

async function onBotaoInscreverSe(interaction) {
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) return interaction.reply({ content: 'Este canal nao e de inscricao de campeonato.', flags: 64 });
  if (Number(campeonato.maxJogadoresPorTime) > 1) {
    return interaction.reply({ content: 'A inscrição individual está disponível apenas no modo duelos (1v1).', flags: 64 });
  }
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.reply({ content: 'Inscricoes nao estao abertas.', flags: 64 });
  }
  return registrarInscricaoIndividual(interaction, campeonato);
}

function chaveInscricaoTime(interaction, campeonatoId) {
  return `${interaction.guildId}:${interaction.channelId}:${interaction.user.id}:${campeonatoId}`;
}

function construirModalInscricaoTime(campeonato, etapa, indiceJogador) {
  const totalCompanheiros = Math.max(0, Number(campeonato.maxJogadoresPorTime || 1) - 1);
  const camposBase = etapa === 0 ? 2 : 0;
  const limiteNicks = 5 - camposBase;
  const quantidadeNicks = Math.min(limiteNicks, totalCompanheiros - indiceJogador);
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_inscricao_time_${campeonato._id}_${etapa}`)
    .setTitle(`Inscrever time — etapa ${etapa + 1}`);

  if (etapa === 0) {
    modal.addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('inscricao_time_nome')
          .setLabel('Nome do time')
          .setStyle(TextInputStyle.Short)
          .setMaxLength(40)
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId('inscricao_time_capitao')
          .setLabel('Nick do capitão')
          .setStyle(TextInputStyle.Short)
          .setMaxLength(20)
          .setRequired(true)
      )
    );
  }
  for (let indice = indiceJogador; indice < indiceJogador + quantidadeNicks; indice++) {
    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId(`inscricao_time_jogador_${indice}`)
        .setLabel(`Nick do jogador ${indice + 1}`)
        .setStyle(TextInputStyle.Short)
        .setMaxLength(20)
        .setRequired(true)
    ));
  }
  return modal;
}

async function abrirFormularioInscricaoTime(interaction, campeonato) {
  if (Number(campeonato.maxJogadoresPorTime) <= 1) {
    return interaction.reply({ content: 'No modo duelos, use o botão **Inscrever-se**.', flags: 64 });
  }
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.reply({ content: 'Inscricoes nao estao abertas.', flags: 64 });
  }
  return interaction.showModal(construirModalInscricaoTime(campeonato, 0, 0));
}

async function onBotaoInscreverTime(interaction) {
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) return interaction.reply({ content: 'Este canal nao e de inscricao de campeonato.', flags: 64 });
  return abrirFormularioInscricaoTime(interaction, campeonato);
}

async function estadoInscricaoTime(interaction, campeonatoId) {
  const key = chaveInscricaoTime(interaction, campeonatoId);
  const state = inscricoesTimePendentes.get(key);
  if (state && Date.now() - state.atualizadoEm > 30 * 60 * 1000) {
    inscricoesTimePendentes.delete(key);
    return null;
  }
  return state || null;
}

async function onContinuarInscricaoTime(interaction) {
  const match = interaction.customId.match(/^btn_camp_inscricao_time_continuar_([a-f0-9]{24})_(\d+)$/);
  if (!match) return interaction.reply({ content: 'Etapa inválida. Inicie a inscrição novamente.', flags: 64 });
  const [, campeonatoId, etapaTexto] = match;
  const etapa = Number(etapaTexto);
  const state = await estadoInscricaoTime(interaction, campeonatoId);
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!state || !campeonato || state.etapa !== etapa || campeonato.status !== 'INSCRICOES_ABERTAS') {
    inscricoesTimePendentes.delete(chaveInscricaoTime(interaction, campeonatoId));
    return interaction.reply({ content: 'A inscrição expirou ou foi encerrada. Inicie novamente pelo canal de inscrições.', flags: 64 });
  }
  state.atualizadoEm = Date.now();
  inscricoesTimePendentes.set(chaveInscricaoTime(interaction, campeonatoId), state);
  return interaction.showModal(construirModalInscricaoTime(campeonato, etapa, state.proximoIndiceNick));
}

function payloadSelecionarJogadorTime(state, campeonato) {
  const indice = state.jogadoresSelecionados.length;
  const nick = state.nicksJogadores[indice];
  const menu = new UserSelectMenuBuilder()
    .setCustomId(`select_camp_inscricao_time_jogador_${state.campeonatoId}`)
    .setPlaceholder(`Selecione a conta do jogador ${indice + 1}`)
    .setMinValues(1)
    .setMaxValues(1);
  return {
    content: `Inscrição de **${state.nomeTime}** — selecione a conta Discord correspondente ao nick **${nick}** (${indice + 1}/${campeonato.maxJogadoresPorTime - 1}).`,
    components: [new ActionRowBuilder().addComponents(menu)]
  };
}

async function onSubmitInscricaoTime(interaction) {
  const match = interaction.customId.match(/^modal_camp_inscricao_time_([a-f0-9]{24})_(\d+)$/);
  if (!match) return;
  const [, campeonatoId, etapaTexto] = match;
  const etapa = Number(etapaTexto);
  let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato || String(campeonato._id) !== campeonatoId) {
    return interaction.reply({ content: 'Campeonato nao encontrado neste canal.', flags: 64 });
  }
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.reply({ content: 'Inscricoes nao estao abertas.', flags: 64 });
  }

  const key = chaveInscricaoTime(interaction, campeonatoId);
  let state = await estadoInscricaoTime(interaction, campeonatoId);
  if (etapa === 0) {
    state = {
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      userId: interaction.user.id,
      campeonatoId,
      nomeTime: interaction.fields.getTextInputValue('inscricao_time_nome').trim(),
      nickCapitao: interaction.fields.getTextInputValue('inscricao_time_capitao').trim(),
      nicksJogadores: [],
      jogadoresSelecionados: [],
      proximoIndiceNick: 0,
      etapa: 0,
      atualizadoEm: Date.now()
    };
  } else if (!state || state.etapa !== etapa) {
    return interaction.reply({ content: 'A etapa anterior expirou. Inicie a inscrição novamente.', flags: 64 });
  }

  const totalCompanheiros = Math.max(0, Number(campeonato.maxJogadoresPorTime || 1) - 1);
  const quantidadeCampos = Math.min(etapa === 0 ? 3 : 5, totalCompanheiros - state.proximoIndiceNick);
  const inicio = state.proximoIndiceNick;
  for (let deslocamento = 0; deslocamento < quantidadeCampos; deslocamento++) {
    state.nicksJogadores[inicio + deslocamento] =
      interaction.fields.getTextInputValue(`inscricao_time_jogador_${inicio + deslocamento}`).trim();
  }
  state.proximoIndiceNick += quantidadeCampos;
  state.etapa = etapa + 1;
  state.atualizadoEm = Date.now();
  inscricoesTimePendentes.set(key, state);

  if (state.proximoIndiceNick < totalCompanheiros) {
    return interaction.reply({
      content: `Etapa ${etapa + 1} concluída. Continue para informar os próximos nicks.`,
      components: toActionRows([[
        { type: 2, style: 3, label: 'Continuar cadastrando', custom_id: `btn_camp_inscricao_time_continuar_${campeonatoId}_${state.etapa}` },
        { type: 2, style: 4, label: 'Cancelar', custom_id: `btn_camp_inscricao_time_cancelar_${campeonatoId}` }
      ]]),
      flags: 64
    });
  }

  return interaction.reply({ ...payloadSelecionarJogadorTime(state, campeonato), flags: 64 });
}

async function onSelecionarJogadorInscricaoTime(interaction) {
  const match = interaction.customId.match(/^select_camp_inscricao_time_jogador_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'Inscrição inválida. Inicie novamente pelo canal de inscrições.', flags: 64 });
  const campeonatoId = match[1];
  const key = chaveInscricaoTime(interaction, campeonatoId);
  const state = inscricoesTimePendentes.get(key);
  if (!state || Date.now() - state.atualizadoEm > 30 * 60 * 1000) {
    if (key) inscricoesTimePendentes.delete(key);
    return interaction.reply({ content: 'A inscrição expirou. Inicie novamente no canal de inscrições.', flags: 64 });
  }
  const userId = interaction.values[0];
  if (userId === interaction.user.id || state.jogadoresSelecionados.some((jogador) => jogador.userId === userId)) {
    return interaction.reply({ content: 'O capitão e cada jogador precisam ser contas Discord diferentes.', flags: 64 });
  }
  const member = await interaction.guild.members.fetch(userId).catch(() => null);
  if (!member) return interaction.reply({ content: 'Não foi possível localizar esse membro no servidor. Selecione novamente.', flags: 64 });
  const indice = state.jogadoresSelecionados.length;
  state.jogadoresSelecionados.push({ member, nick: state.nicksJogadores[indice] });
  state.atualizadoEm = Date.now();

  if (state.jogadoresSelecionados.length < state.nicksJogadores.length) {
    inscricoesTimePendentes.set(key, state);
    return interaction.update(payloadSelecionarJogadorTime(state, {
      maxJogadoresPorTime: state.nicksJogadores.length + 1
    }));
  }

  await interaction.deferUpdate();
  try {
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})$/)?.[1];
  let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId);
  if (!campeonato && campeonatoId) {
    const Campeonato = require('../../db/models/campeonato');
    campeonato = await Campeonato.findById(campeonatoId);
  }
    if (!campeonato || String(campeonato._id) !== state.campeonatoId) {
      throw new InscricaoError('Campeonato nao encontrado neste canal.', 'INSCRICAO_CAMP_NAO_ENCONTRADO');
    }
    const capitao = await interaction.guild.members.fetch(state.userId);
    const resultado = await inscreverTimeCompleto({
      guild: interaction.guild,
      campeonato,
      capitao,
      nickCapitao: state.nickCapitao,
      nomeTime: state.nomeTime,
      jogadores: state.jogadoresSelecionados
    });
    inscricoesTimePendentes.delete(key);
    return interaction.editReply({
      content: `✅ **${resultado.time.nome}** inscrito com ${resultado.time.jogadores.length} jogador(es).`,
      components: []
    });
  } catch (error) {
    inscricoesTimePendentes.delete(key);
    if (error instanceof InscricaoError || error instanceof ValidacaoInscricaoError) {
      return interaction.editReply({ content: error.message, components: [] });
    }
    console.error('[campeonato.inscricao.time] erro:', error);
    return interaction.editReply({ content: 'Erro ao processar inscrição do time.', components: [] });
  }
}

async function onCancelarInscricaoTime(interaction) {
  const campeonatoId = interaction.customId.replace('btn_camp_inscricao_time_cancelar_', '');
  inscricoesTimePendentes.delete(chaveInscricaoTime(interaction, campeonatoId));
  return interaction.update({ content: 'Inscrição cancelada.', components: [] });
}

async function onBotaoInscreverTimeUsuario(interaction) {
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) {
    return interaction.reply({ content: 'Este canal nao e de inscricao de campeonato.', flags: 64 });
  }
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.reply({ content: 'Inscricoes nao estao abertas.', flags: 64 });
  }
  const ehOrganizador = temPermissaoOrganizador(interaction.member);
  const todos = await Time.find({ campeonatoId: campeonato._id }).lean();
  const jaInscrito = todos.some((t) => (t.jogadores || []).some((j) => String(j.userId) === String(interaction.user.id)));
  if (jaInscrito && !ehOrganizador) {
    return interaction.reply({ content: 'Voce ja esta inscrito neste campeonato.', flags: 64 });
  }
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_inscricao_time_usuario_${campeonato._id}`)
    .setTitle('Inscrever Time (até 3 jogadores)');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('inscricao_time_usuario_nome')
        .setLabel('Nome do time')
        .setStyle(TextInputStyle.Short)
        .setMaxLength(40)
        .setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('inscricao_time_usuario_nick_capitao')
        .setLabel('Nick do capitão')
        .setStyle(TextInputStyle.Short)
        .setMaxLength(20)
        .setRequired(true)
    )
  );
  return interaction.showModal(modal);
}

async function onSubmitInscricaoTimeUsuario(interaction) {
  const match = interaction.customId.match(/^modal_camp_inscricao_time_usuario_([a-f0-9]{24})$/);
  if (!match) return;
  const campeonatoId = match[1];
  let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato || String(campeonato._id) !== campeonatoId) {
    return interaction.reply({ content: 'Campeonato nao encontrado neste canal.', flags: 64 });
  }
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.reply({ content: 'Inscricoes nao estao abertas.', flags: 64 });
  }
  const ehOrganizador = temPermissaoOrganizador(interaction.member);
  const todos = await Time.find({ campeonatoId }).lean();
  const jaInscrito = todos.some((t) => (t.jogadores || []).some((j) => String(j.userId) === String(interaction.user.id)));
  if (jaInscrito && !ehOrganizador) {
    return interaction.reply({ content: 'Voce ja esta inscrito neste campeonato.', flags: 64 });
  }
  const nomeTime = interaction.fields.getTextInputValue('inscricao_time_usuario_nome').trim();
  const nickCapitao = interaction.fields.getTextInputValue('inscricao_time_usuario_nick_capitao').trim();
  if (!nomeTime || nomeTime.length > 40) {
    return interaction.reply({ content: 'Nome do time invalido (maximo 40 caracteres).', flags: 64 });
  }
  if (!nickCapitao || nickCapitao.length > 20) {
    return interaction.reply({ content: 'Nick do capitão invalido (maximo 20 caracteres).', flags: 64 });
  }
  const key = `${interaction.guildId}:${interaction.channelId}:${interaction.user.id}:${campeonatoId}`;
  inscricoesTimeUsuarioPendentes.set(key, {
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    userId: interaction.user.id,
    campeonatoId,
    nomeTime,
    nickCapitao,
    capitaoId: null,
    jogadores: [],
    etapa: 'capitao',
    atualizadoEm: Date.now()
  });
  const membro = interaction.guild?.members?.cache?.get(interaction.user.id);
  const select = new UserSelectMenuBuilder()
    .setCustomId(`select_camp_time_usuario_capitao_${campeonatoId}`)
    .setPlaceholder('Selecione o capitão do time')
    .setMinValues(1)
    .setMaxValues(1);
  return interaction.reply({
    content: `Time **${nomeTime}**. Selecione o **capitão**:`,
    components: [new ActionRowBuilder().addComponents(select)],
    flags: 64
  });
}

async function onSelectCapitaoTimeUsuario(interaction) {
  const match = interaction.customId.match(/^select_camp_time_usuario_capitao_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'Etapa invalida.', flags: 64 });
  const campeonatoId = match[1];
  const key = `${interaction.guildId}:${interaction.channelId}:${interaction.user.id}:${campeonatoId}`;
  const state = inscricoesTimeUsuarioPendentes.get(key);
  if (!state || state.etapa !== 'capitao') {
    return interaction.reply({ content: 'Sessao expirou. Inicie a inscricao novamente.', flags: 64 });
  }
  const capitaoId = interaction.values[0];
  if (String(capitaoId) === String(interaction.user.id) && !temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Selecione um jogador diferente ou use o organizador.', flags: 64 });
  }
  state.capitaoId = capitaoId;
  state.etapa = 'jogador2';
  inscricoesTimeUsuarioPendentes.set(key, state);
  const select = new UserSelectMenuBuilder()
    .setCustomId(`select_camp_time_usuario_jogador2_${campeonatoId}`)
    .setPlaceholder('Selecione o segundo jogador (opcional)')
    .setMinValues(0)
    .setMaxValues(1);
  return interaction.update({
    content: `Capitao selecionado. Agora selecione o **segundo jogador** (opcional, maximo 3 no total):`,
    components: [new ActionRowBuilder().addComponents(select)],
    flags: 64
  });
}

async function onSelectJogador2TimeUsuario(interaction) {
  const match = interaction.customId.match(/^select_camp_time_usuario_jogador2_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'Etapa invalida.', flags: 64 });
  const campeonatoId = match[1];
  const key = `${interaction.guildId}:${interaction.channelId}:${interaction.user.id}:${campeonatoId}`;
  const state = inscricoesTimeUsuarioPendentes.get(key);
  if (!state || state.etapa !== 'jogador2') {
    return interaction.reply({ content: 'Sessao expirou. Inicie a inscricao novamente.', flags: 64 });
  }
  if (interaction.values[0]) {
    const id = interaction.values[0];
    if (String(id) === String(state.capitaoId)) {
      return interaction.reply({ content: 'O segundo jogador deve ser diferente do capitão.', flags: 64 });
    }
    state.jogadores.push({ userId: id, nick: '', isCapitao: false });
  }
  state.etapa = 'jogador3';
  inscricoesTimeUsuarioPendentes.set(key, state);
  const select = new UserSelectMenuBuilder()
    .setCustomId(`select_camp_time_usuario_jogador3_${campeonatoId}`)
    .setPlaceholder('Selecione o terceiro jogador (opcional)')
    .setMinValues(0)
    .setMaxValues(1);
  return interaction.update({
    content: 'Segundo jogador selecionado. Agora selecione o **terceiro jogador** (opcional, limite 3):',
    components: [new ActionRowBuilder().addComponents(select)],
    flags: 64
  });
}

async function onSelectJogador3TimeUsuario(interaction) {
  const match = interaction.customId.match(/^select_camp_time_usuario_jogador3_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'Etapa invalida.', flags: 64 });
  const campeonatoId = match[1];
  const key = `${interaction.guildId}:${interaction.channelId}:${interaction.user.id}:${campeonatoId}`;
  const state = inscricoesTimeUsuarioPendentes.get(key);
  if (!state || state.etapa !== 'jogador3') {
    return interaction.reply({ content: 'Sessao expirou. Inicie a inscricao novamente.', flags: 64 });
  }
  if (interaction.values[0]) {
    const id = interaction.values[0];
    if (String(id) === String(state.capitaoId) || state.jogadores.some((j) => String(j.userId) === String(id))) {
      return interaction.reply({ content: 'O terceiro jogador deve ser diferente dos ja selecionados.', flags: 64 });
    }
    state.jogadores.push({ userId: id, nick: '', isCapitao: false });
  }
  inscricoesTimeUsuarioPendentes.delete(key);
  try {
    const campeonato = await Campeonato.findById(campeonatoId).lean();
    if (!campeonato) {
      return interaction.update({ content: 'Campeonato nao encontrado.', components: [] });
    }
    if (campeonato.status !== 'INSCRICOES_ABERTAS') {
      return interaction.update({ content: 'Inscricoes nao estao abertas.', components: [] });
    }
    const ehOrganizador = temPermissaoOrganizador(interaction.member);
    const capitaoMember = await interaction.guild.members.fetch(state.capitaoId).catch(() => null);
    if (!capitaoMember && !ehOrganizador) {
      return interaction.update({ content: 'Capitao nao encontrado no servidor.', components: [] });
    }
    const integrantes = [{ member: capitaoMember, nick: state.nickCapitao }];
    for (const j of state.jogadores) {
      const membro = await interaction.guild.members.fetch(j.userId).catch(() => null);
      if (!membro) continue;
      integrantes.push({ member: membro, nick: j.nick });
    }
    if (integrantes.length < 2) {
      return interaction.update({ content: 'O time precisa de pelo menos 2 jogadores.', components: [] });
    }
    const resultado = await inscreverTimeCompleto({
      guild: interaction.guild,
      campeonato,
      capitao: integrantes[0].member,
      nickCapitao: integrantes[0].nick,
      nomeTime: state.nomeTime,
      jogadores: integrantes.slice(1)
    });
    return interaction.update({
      content: `✅ Time **${resultado.time.nome}** inscrito com ${resultado.time.jogadores.length} jogador(es).`,
      components: []
    });
  } catch (error) {
    if (error instanceof InscricaoError) {
      return interaction.update({ content: error.message, components: [] });
    }
    console.error('[campeonato.inscricao.time_usuario] erro:', error);
    return interaction.update({ content: 'Erro ao inscrever o time.', components: [] });
  }
}

async function onBotaoInscricaoWhatsApp(interaction) {
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) {
    return interaction.reply({ content: 'Este canal nao e de inscricao de campeonato.', flags: 64 });
  }
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.reply({ content: 'Inscricoes nao estao abertas.', flags: 64 });
  }
  const modal = new ModalBuilder()
    .setCustomId('modal_camp_inscricao_whatsapp')
    .setTitle('Inscrição por WhatsApp');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('inscricao_whatsapp_nome')
        .setLabel('Nome completo')
        .setStyle(TextInputStyle.Short)
        .setMaxLength(80)
        .setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('inscricao_whatsapp_nick')
        .setLabel('Nick do jogador')
        .setStyle(TextInputStyle.Short)
        .setMaxLength(20)
        .setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('inscricao_whatsapp_telefone')
        .setLabel('Nº celular / WhatsApp')
        .setStyle(TextInputStyle.Short)
        .setMaxLength(20)
        .setRequired(true)
    )
  );
  return interaction.showModal(modal);
}

async function onSubmitInscricaoWhatsApp(interaction) {
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) return interaction.editReply({ content: 'Campeonato nao encontrado neste canal.' });
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.editReply({ content: 'Inscricoes nao estao abertas.' });
  }
  await interaction.deferReply({ flags: 64 });
  try {
    const ehOrganizador = temPermissaoOrganizador(interaction.member);
    const resultado = await inscreverJogadorManual({
      guild: interaction.guild,
      campeonato,
      nomeJogador: interaction.fields.getTextInputValue('inscricao_whatsapp_nome'),
      nick: interaction.fields.getTextInputValue('inscricao_whatsapp_nick'),
      telefone: interaction.fields.getTextInputValue('inscricao_whatsapp_telefone'),
      rank: campeonato.rank,
      nomeTime: ''
    });
    return interaction.editReply({
      content: resultado.pendenteRevisao ? `📝 Inscrição de **${resultado.jogador.nickSnapshot}** recebida e pendente de revisão da organização (possível duplicidade).` : `✅ Jogador **${resultado.jogador.nickSnapshot}** inscrito via WhatsApp no time **${resultado.time.nome}**${resultado.formacaoCompleta ? '' : ' (time ainda incompleto)'}.`,
      components: []
    });
  } catch (error) {
    if (error instanceof InscricaoError) return interaction.editReply({ content: error.message, components: [] });
    console.error('[campeonato.inscricao_whatsapp] erro:', error);
    return interaction.editReply({ content: 'Erro ao processar inscricao via WhatsApp.', components: [] });
  }
}

async function onBotaoInscreverIndividual(interaction) {
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) {
    return interaction.reply({ content: 'Este canal nao e de inscricao de campeonato.', flags: 64 });
  }
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.reply({ content: 'Inscricoes nao estao abertas.', flags: 64 });
  }
  const ehOrganizador = temPermissaoOrganizador(interaction.member);
  const todos = await Time.find({ campeonatoId: campeonato._id }).lean();
  const jaInscrito = todos.some((t) => (t.jogadores || []).some((j) => String(j.userId) === String(interaction.user.id)));
  if (jaInscrito && !ehOrganizador) {
    return interaction.reply({ content: 'Voce ja esta inscrito neste campeonato.', flags: 64 });
  }
  return registrarInscricaoIndividual(interaction, campeonato);
}

async function onSubmitInscricaoIndividual(interaction) {
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) return interaction.editReply({ content: 'Campeonato nao encontrado neste canal.' });
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.editReply({ content: 'Inscricoes nao estao abertas.' });
  }
  await interaction.deferReply({ flags: 64 });
  try {
    const ehOrganizador = temPermissaoOrganizador(interaction.member);
    const resultado = await inscreverCapitao({
      guild: interaction.guild,
      member: interaction.member,
      campeonato,
      nomeTime: ''
    });
    return interaction.editReply(embedInscricaoConfirmada({ time: resultado.time, capitao: resultado.dadosCapitao }));
  } catch (error) {
    if (error instanceof InscricaoError || error instanceof ValidacaoInscricaoError) return interaction.editReply({ content: error.message });
    throw error;
  }
}

async function onBotaoInscricaoManual(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps pode fazer inscrições manuais.', flags: 64 });
  }
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) {
    return interaction.reply({ content: 'Este canal nao e de inscricao de campeonato.', flags: 64 });
  }
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.reply({ content: 'Inscricoes nao estao abertas.', flags: 64 });
  }
  const modal = new ModalBuilder()
    .setCustomId('modal_camp_inscricao_manual')
    .setTitle('Inscrição manual');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('inscricao_manual_jogador')
        .setLabel('Nome')
        .setStyle(TextInputStyle.Short)
        .setMaxLength(80)
        .setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('inscricao_manual_nick').setLabel('Nick do jogador').setStyle(TextInputStyle.Short).setMaxLength(20).setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('inscricao_manual_telefone').setLabel('Nº celular / WhatsApp').setStyle(TextInputStyle.Short).setMaxLength(20).setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('inscricao_manual_time')
        .setLabel('Nome do time (opcional)')
        .setStyle(TextInputStyle.Short)
        .setMaxLength(40)
        .setRequired(false)
    )
  );
  return interaction.showModal(modal);
}

async function onSubmitInscricaoManual(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps pode fazer inscrições manuais.', flags: 64 });
  }
  await interaction.deferReply({ flags: 64 });
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) return interaction.editReply({ content: 'Campeonato nao encontrado neste canal.' });

  try {
    const resultado = await inscreverJogadorManual({
      guild: interaction.guild,
      campeonato,
      nomeJogador: interaction.fields.getTextInputValue('inscricao_manual_jogador'),
      nick: interaction.fields.getTextInputValue('inscricao_manual_nick'),
      telefone: interaction.fields.getTextInputValue('inscricao_manual_telefone'),
      nomeTime: interaction.fields.getTextInputValue('inscricao_manual_time')
    });
    return interaction.editReply({ content: resultado.pendenteRevisao ? `📝 Inscrição manual de **${resultado.jogador.nickSnapshot}** pendente de revisão (nick parecido com inscrição existente). Aprove/recuse na torre de controle.` : `Inscrição manual confirmada para **${resultado.jogador.nickSnapshot}**${resultado.formacaoCompleta ? '' : ' (time ainda incompleto)'}.` });
  } catch (error) {
    if (InscricaoError && error instanceof InscricaoError) return safeReply(interaction, { content: error.message });
    console.error('[campeonato.inscricao_manual] erro:', error);
    return safeReply(interaction, { content: 'Erro ao processar inscricao manual.' });
  }
}

function ehAdministrador(member) {
  return Boolean(member?.permissions?.has?.('Administrator'));
}

async function listarCampeonatosDoOrganizador(interaction, { arquivado }) {
  const eventos = await Evento.find({ guildId: interaction.guildId, organizadorId: interaction.user.id }).select('_id nome').lean();
  const campeonatos = await Campeonato.find({
    eventoId: { $in: eventos.map((evento) => evento._id) },
    arquivado: arquivado ? true : { $ne: true }
  }).sort({ criadoEm: -1 }).lean();
  return { eventos, campeonatos };
}

async function onMenuArquivarOuRestaurar(interaction, arquivado) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps ou administradores.', flags: 64 });
  }
  const { eventos, campeonatos } = await listarCampeonatosDoOrganizador(interaction, { arquivado });
  if (!campeonatos.length) {
    return interaction.reply({
      content: arquivado
        ? 'Você não tem campeonatos arquivados para restaurar.'
        : 'Você não tem campeonatos ativos para arquivar.',
      flags: 64
    });
  }
  const eventosMap = new Map(eventos.map((evento) => [String(evento._id), evento]));
  const menu = new StringSelectMenuBuilder()
    .setCustomId(arquivado ? 'select_restaurar_campeonato' : 'select_arquivar_campeonato')
    .setPlaceholder(arquivado ? 'Selecione o campeonato para restaurar' : 'Selecione o campeonato para arquivar')
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(campeonatos.slice(0, 25).map((campeonato) => ({
      label: String(campeonato.nome).slice(0, 100),
      value: String(campeonato._id),
      description: `${eventosMap.get(String(campeonato.eventoId))?.nome || 'Evento'} · ${campeonato.status}`.slice(0, 100)
    })));
  return interaction.reply({
    content: arquivado
      ? '♻️ Selecione o campeonato arquivado para restaurar. Ele volta a operar com o histórico intacto.'
      : '📦 Selecione o campeonato para arquivar. O histórico é preservado e dá para restaurar depois — nada é excluído.',
    components: [new ActionRowBuilder().addComponents(menu)],
    flags: 64
  });
}

async function onSelectArquivarOuRestaurar(interaction, arquivado) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps ou administradores.', flags: 64 });
  }
  const campeonatoId = interaction.values[0];
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato) return interaction.update({ content: 'Campeonato não encontrado.', components: [] });
  return interaction.update({
    content: arquivado
      ? `♻️ Restaurar **${campeonato.nome}**? Ele volta a operar com inscrições, partidas e canais como estavam.`
      : `📦 Arquivar **${campeonato.nome}**? Histórico, canais e partidas são preservados e você pode restaurar depois.`,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${arquivado ? 'btn_confirmar_restaurar' : 'btn_confirmar_arquivar'}_${campeonatoId}`)
        .setLabel(arquivado ? 'Restaurar' : 'Arquivar')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('btn_cancelar_arquivar_restaurar').setLabel('Cancelar').setStyle(ButtonStyle.Secondary)
    )]
  });
}

async function onConfirmarArquivarOuRestaurar(interaction, arquivado) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps ou administradores.', flags: 64 });
  }
  const prefixo = arquivado ? 'btn_confirmar_restaurar_' : 'btn_confirmar_arquivar_';
  const campeonatoId = interaction.customId.replace(prefixo, '');
  if (!/^[a-f0-9]{24}$/.test(campeonatoId)) {
    return interaction.update({ content: 'ID inválido.', components: [] });
  }
  try {
    if (arquivado) await desarquivarCampeonato({ campeonatoId, executadoPor: interaction.user.id });
    else await arquivarCampeonato({ campeonatoId, executadoPor: interaction.user.id });
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
      acao: arquivado ? 'restaurar_campeonato' : 'arquivar_campeonato',
      alvoTipo: 'campeonato', alvoId: campeonatoId
    });
  } catch (error) {
    if (error instanceof AdminError) return interaction.update({ content: error.message, components: [] });
    console.error('[campeonato.arquivar] erro:', error);
    return interaction.update({ content: 'Não foi possível concluir. Tente de novo.', components: [] });
  }
  solicitarAtualizacaoPainelOrganizador(campeonatoId);
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  return interaction.update({
    content: arquivado
      ? `♻️ **${campeonato?.nome || 'Campeonato'}** restaurado.`
      : `📦 **${campeonato?.nome || 'Campeonato'}** arquivado. Para desfazer: Central → Restaurar arquivado.`,
    components: []
  });
}

async function onBotaoArquivarPainel(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const campeonatoId = interaction.customId.match(/^btn_camp_arquivar_campeonato_([a-f0-9]{24})$/)?.[1];
  if (!campeonatoId) return interaction.reply({ content: 'ID inválido.', flags: 64 });
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato) return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  return interaction.reply({
    content: `📦 Arquivar **${campeonato.nome}**? Histórico, canais e partidas são preservados e você pode restaurar depois pela Central.`,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`btn_confirmar_arquivar_${campeonatoId}`).setLabel('Arquivar').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('btn_cancelar_arquivar_restaurar').setLabel('Cancelar').setStyle(ButtonStyle.Secondary)
    )],
    flags: 64
  });
}

async function onBotaoRestaurarPainel(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const campeonatoId = interaction.customId.match(/^btn_camp_restaurar_campeonato_([a-f0-9]{24})$/)?.[1];
  if (!campeonatoId) return interaction.reply({ content: 'ID inválido.', flags: 64 });
  try {
    await desarquivarCampeonato({ campeonatoId, executadoPor: interaction.user.id });
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
      acao: 'restaurar_campeonato', alvoTipo: 'campeonato', alvoId: campeonatoId
    });
  } catch (error) {
    if (error instanceof AdminError) return interaction.reply({ content: error.message, flags: 64 });
    console.error('[campeonato.restaurar] erro:', error);
    return interaction.reply({ content: 'Não foi possível restaurar.', flags: 64 });
  }
  solicitarAtualizacaoPainelOrganizador(campeonatoId);
  return interaction.reply({ content: '♻️ Campeonato restaurado.', flags: 64 });
}

async function onSelectExcluirCampeonato(interaction) {
  if (!ehAdministrador(interaction.member)) {
    return interaction.reply({ content: 'Exclusão definitiva é ferramenta de administrador. Para encerrar um campeonato, use Arquivar na Central — é reversível e preserva o histórico.', flags: 64 });
  }
  const campeonatosSelecionados = interaction.values;
  const chave = `${interaction.user.id}:${Date.now()}`;
  selecoesExclusao.set(chave, campeonatosSelecionados);
  return interaction.update({
    content: `⚠️ ${campeonatosSelecionados.length} campeonato(s) selecionado(s). Esta ação é definitiva e remove canais, partidas e inscrições. Confirma?`,
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`btn_confirmar_exclusao_${chave}`).setLabel('Excluir definitivamente').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`btn_cancelar_exclusao_${chave}`).setLabel('Cancelar').setStyle(ButtonStyle.Secondary)
    )]
  });
}

async function onConfirmarExclusao(interaction) {
  if (!ehAdministrador(interaction.member)) {
    return interaction.reply({ content: 'Exclusão definitiva é ferramenta de administrador.', flags: 64 });
  }
  await interaction.deferUpdate();
  const chave = interaction.customId.replace('btn_confirmar_exclusao_', '');
  const campeonatoIds = selecoesExclusao.get(chave) || [];
  try {
    await excluirCampeonatos({ campeonatoIds, guild: interaction.guild, executadoPor: interaction.user.id });
    selecoesExclusao.delete(chave);
    return safeReply(interaction, { content: `✅ ${campeonatoIds.length} campeonato(s), partidas, times e canais excluídos.`, components: [] });
  } catch (error) {
    if (error instanceof AdminError) return safeReply(interaction, { content: error.message, components: [] });
    console.error('[excluir-campeonato] erro:', error);
    return safeReply(interaction, { content: 'Erro ao excluir o campeonato.', components: [] });
  }
}

async function onCancelarExclusao(interaction) {
  const chave = interaction.customId.replace('btn_cancelar_exclusao_', '');
  selecoesExclusao.delete(chave);
  return interaction.update({ content: 'Exclusão cancelada.', components: [] });
}

async function onSelectJogadoresTime(interaction) {
  await interaction.deferReply({ flags: 64 });
  const timeId = interaction.customId.replace('select_camp_jogadores_', '');
  const time = await Time.findById(timeId);
  if (!time) return interaction.editReply({ content: 'Time nao encontrado.' });
  if (time.capitaoId !== interaction.user.id) {
    return interaction.editReply({ content: 'Apenas o capitão pode selecionar os jogadores.' });
  }

  const campeonato = await Campeonato.findById(time.campeonatoId);
  if (!campeonato || campeonato.status !== 'INSCRICOES_ABERTAS') {
    return interaction.editReply({ content: 'As inscrições não estão abertas.' });
  }
  const capitaoAtual = time.jogadores.find((jogador) => jogador.userId === interaction.user.id) || time.jogadores[0];
  const jogadores = [{
    userId: interaction.user.id,
    rankSnapshot: capitaoAtual.rankSnapshot,
    nickSnapshot: capitaoAtual.nickSnapshot,
    isSubstituto: false,
    isCapitao: true,
    partidasJogadas: 0
  }];
  for (const userId of interaction.values) {
    if (userId === interaction.user.id) continue;
    const member = await interaction.guild.members.fetch(userId).catch(() => null);
    if (!member) continue;
    const perfil = await require('../../db/models/perfilMembro').findOne({ guildId: interaction.guild.id, userId });
    const dados = validarInscricao({ member, perfil, ranksDisponiveis: [campeonato.rank], modo: campeonato.modo });
    jogadores.push({
      userId,
      rankSnapshot: dados.capitaoRankSnapshot,
      nickSnapshot: dados.capitaoNick,
      isSubstituto: false,
      isCapitao: false,
      partidasJogadas: 0
    });
  }
  time.jogadores = jogadores;
  await time.save();
  solicitarAtualizacaoPainelOrganizador(campeonato._id);
  for (const canalId of [time.canais?.texto, time.canais?.voz].filter(Boolean)) {
    const canal = await interaction.guild.channels.fetch(canalId).catch(() => null);
    for (const jogador of jogadores.filter((item) => !item.userId.startsWith('MANUAL_WHATSAPP_'))) {
      await canal?.permissionOverwrites.edit(jogador.userId, {
        ViewChannel: true,
        Connect: true,
        SendMessages: true,
        ReadMessageHistory: true
      }).catch(() => {});
    }
  }
  return interaction.editReply({ content: `✅ Time **${time.nome}** atualizado com ${jogadores.length} jogador(es).` });
}

async function onBotaoTorre(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const match = interaction.customId.match(/^btn_camp_torre_([a-z_]+)_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'Ação inválida.', flags: 64 });
  const [, acao, alvoId] = match;

  if (acao === 'aprovar_inscricao' || acao === 'recusar_inscricao') {
    const time = await Time.findByIdAndUpdate(alvoId, {
      $set: {
        statusInscricao: acao === 'aprovar_inscricao' ? 'CONFIRMADA' : 'RECUSADA',
        revisadoPor: interaction.user.id,
        revisaoMotivo: null
      }
    }, { new: true });
    if (!time) return interaction.reply({ content: 'Inscrição não encontrada.', flags: 64 });
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId: time.campeonatoId, atorId: interaction.user.id,
      acao: acao === 'aprovar_inscricao' ? 'aprovar_inscricao' : 'recusar_inscricao',
      alvoTipo: 'time', alvoId: time._id, detalhes: time.nome || null
    });
    solicitarAtualizacaoPainelOrganizador(time.campeonatoId);
    return interaction.reply({
      content: acao === 'aprovar_inscricao'
        ? `✅ Inscrição de **${time.nome || 'time'}** aprovada e ocupando vaga.`
        : `🚫 Inscrição de **${time.nome || 'time'}** recusada (histórico preservado).`,
      flags: 64
    });
  }

  if (acao === 'abrir_ajuda' || acao === 'resolver_ajuda') {
    const ajuda = await AjudaCampeonato.findById(alvoId).lean();
    if (!ajuda) return interaction.reply({ content: 'Pedido de ajuda não encontrado.', flags: 64 });
    if (acao === 'resolver_ajuda') {
      await AjudaCampeonato.updateOne({ _id: ajuda._id }, {
        $set: { status: 'RESOLVIDA', resolvidoPor: interaction.user.id, resolvidoEm: new Date() }
      });
      solicitarAtualizacaoPainelOrganizador(ajuda.campeonatoId);
      return interaction.reply({ content: '✅ Ajuda marcada como resolvida.', flags: 64 });
    }
    return interaction.reply({
      content: ajuda.threadDiscordId ? `Thread de ajuda: <#${ajuda.threadDiscordId}>` : `Ajuda de <@${ajuda.solicitanteId}>: ${ajuda.resumo}`,
      flags: 64
    });
  }

  const partida = await Partida.findById(alvoId).lean();
  if (!partida) return interaction.reply({ content: 'Partida não encontrada.', flags: 64 });
  const [campeonato, timeA, timeB] = await Promise.all([
    Campeonato.findById(partida.campeonatoId).lean(),
    Time.findById(partida.timeA).lean(),
    Time.findById(partida.timeB).lean()
  ]);
  const confronto = `${timeA?.nome || 'Time A'} x ${timeB?.nome || 'Time B'}`;

  if (acao === 'abrir_partida' || acao === 'ver_prints' || acao === 'ajustar_placar') {
    const destino = partida.threadDiscordId || partida.canalDiscordId;
    return interaction.reply({
      content: destino ? `Partida **${confronto}**: <#${destino}>` : `Partida **${confronto}** ainda sem canal/thread publicado.`,
      flags: 64
    });
  }
  if (acao === 'chamar_capitaes') {
    const mencoes = [timeA, timeB].map((time) => {
      const capitao = capitaoDoTime(time);
      return capitao && origemLado(time) === 'DISCORD' ? `<@${capitao.userId}>` : null;
    }).filter(Boolean).join(' ');
    const textosWhats = [timeA, timeB].filter((time) => time && origemLado(time) === 'WHATSAPP')
      .map((time) => `\n📱 WhatsApp (${time.nome}): ${textoWhatsApp({ campeonato, partida, time, adversario: time === timeA ? timeB : timeA })}`).join('');
    const canalId = partida.canalDiscordId || campeonato?.canais?.organizador;
    const canal = canalId ? await interaction.client.channels.fetch(canalId).catch(() => null) : null;
    if (canal?.isTextBased?.()) {
      await canal.send({ content: `📣 **Organização chamando** — ${confronto}. ${mencoes} respondam por aqui, por favor.` }).catch(() => {});
    }
    return interaction.reply({ content: `Capitães chamados para **${confronto}**.${textosWhats}`, flags: 64 });
  }
  if (acao === 'estender_prazo') {
    const novoFim = new Date(Math.max(Date.now(), new Date(partida.janelaCheckIn.fim).getTime()) + 5 * 60 * 1000);
    await Partida.updateOne({ _id: partida._id }, {
      $set: { 'janelaCheckIn.fim': novoFim, 'lembretesCheckIn.cincoMin': false, 'lembretesCheckIn.vencimento': false }
    });
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId: partida.campeonatoId, atorId: interaction.user.id,
      acao: 'estender_checkin', alvoTipo: 'partida', alvoId: partida._id, detalhes: confronto
    });
    solicitarAtualizacaoPainelOrganizador(partida.campeonatoId);
    return interaction.reply({ content: `⏳ Check-in de **${confronto}** estendido até <t:${Math.floor(novoFim / 1000)}:t>.`, flags: 64 });
  }
  if (acao === 'checkin_manual') {
    const opcoes = [
      { label: `Confirmar ${timeA?.nome || 'Time A'}`, value: `${partida._id}:A`, description: origemLado(timeA) === 'WHATSAPP' ? 'Por procuração registrada' : 'Capitão/time presente' },
      { label: `Confirmar ${timeB?.nome || 'Time B'}`, value: `${partida._id}:B`, description: origemLado(timeB) === 'WHATSAPP' ? 'Por procuração registrada' : 'Capitão/time presente' }
    ];
    return interaction.reply({
      content: `Check-in manual de **${confronto}** — escolha explicitamente o lado:`,
      components: [new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder().setCustomId('select_camp_checkin_manual').setPlaceholder('Qual lado confirmou?').addOptions(opcoes)
      )],
      flags: 64
    });
  }
  if (acao === 'registrar_wo' || acao === 'revisar_wo') {
    const decisao = decidirCheckInVencido({ campeonato, partida, timeA, timeB });
    if (acao === 'registrar_wo' && decisao.acao !== 'wo_automatico') {
      return interaction.reply({ content: `Este caso não é W.O. automático: ${decisao.motivo}`, flags: 64 });
    }
    const vencedor = decisao.vencedorLado === 'B' ? timeB : timeA;
    return interaction.reply({
      content: `⚠️ **${confronto}**\n${decisao.motivo}\nRegistrar W.O. com vitória de **${vencedor?.nome || 'time presente'}**?`,
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`btn_camp_torre_wo_confirmar_${partida._id}`).setLabel('Confirmar W.O.').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`btn_camp_torre_estender_prazo_${partida._id}`).setLabel('Estender 5 min').setStyle(ButtonStyle.Secondary)
      )],
      flags: 64
    });
  }
  if (acao === 'wo_confirmar') {
    const decisao = decidirCheckInVencido({ campeonato, partida, timeA, timeB });
    const vencedor = decisao.vencedorLado === 'B' ? timeB : timeA;
    if (!vencedor) return interaction.reply({ content: 'Não foi possível determinar o vencedor.', flags: 64 });
    await registrarWO({
      partidaId: partida._id, timeVencedorId: vencedor._id,
      motivo: decisao.motivo, declaranteId: interaction.user.id, juiz: true
    });
    await Partida.updateOne({ _id: partida._id }, {
      $set: { 'woRevisao.decididoPor': interaction.user.id, 'woRevisao.decisao': 'WO' }
    });
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId: partida.campeonatoId, atorId: interaction.user.id,
      acao: 'registrar_wo', alvoTipo: 'partida', alvoId: partida._id,
      detalhes: `${confronto}; vitória de ${vencedor.nome || 'time presente'}`
    });
    solicitarAtualizacaoPainelOrganizador(partida.campeonatoId);
    return interaction.update({ content: `✅ W.O. registrado em **${confronto}**, vitória de **${vencedor.nome}**.`, components: [] });
  }
  if (acao === 'gerenciar_times') {
    return interaction.reply({ content: 'Use **Gerenciar Times** no painel para completar a formação.', flags: 64 });
  }
  return interaction.reply({ content: 'Ação ainda não disponível.', flags: 64 });
}


const cooldownChamarTime = new Map();
async function onBotaoChamarTime(interaction) {
  const timeId = interaction.customId.replace('btn_camp_chamar_time_', '');
  const time = await Time.findById(timeId).lean();
  if (!time) return interaction.reply({ content: 'Time não encontrado.', flags: 64 });
  const souDoTime = (time.jogadores || []).some((j) => String(j.userId) === String(interaction.user.id));
  if (!souDoTime && !temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Só quem é do time pode chamar o time.', flags: 64 });
  }
  const ultimo = cooldownChamarTime.get(timeId) || 0;
  if (Date.now() - ultimo < 5 * 60 * 1000) {
    return interaction.reply({ content: 'Calma: o time já foi chamado há pouco. Cooldown de 5 minutos.', flags: 64 });
  }
  cooldownChamarTime.set(timeId, Date.now());
  const mencoes = (time.jogadores || [])
    .filter((j) => origemLado({ jogadores: [j], capitaoId: j.userId }) === 'DISCORD')
    .map((j) => `<@${j.userId}>`).join(' ');
  const whats = (time.jogadores || []).filter((j) => origemLado({ jogadores: [j], capitaoId: j.userId }) === 'WHATSAPP')
    .map((j) => j.nickSnapshot).join(', ');
  await interaction.channel.send({
    content: `📣 ${mencoes} — reunião do time **${time.nome || ''}**!${whats ? `\n📱 Avisar no WhatsApp: ${whats}` : ''}`
  }).catch(() => {});
  return interaction.reply({ content: 'Time chamado.', flags: 64 });
}

async function onBotaoAjudaCampeonato(interaction) {
  const campeonatoId = interaction.customId.replace('btn_camp_ajuda_', '');
  const modal = new ModalBuilder().setCustomId(`modal_camp_ajuda_${campeonatoId}`).setTitle('Preciso de ajuda');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('ajuda_categoria').setLabel('Categoria (adversário, placar, acesso, rank, WhatsApp, outro)').setStyle(TextInputStyle.Short).setMaxLength(40).setRequired(true)
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('ajuda_resumo').setLabel('O que aconteceu?').setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(true)
    )
  );
  return interaction.showModal(modal);
}

async function onSubmitAjudaCampeonato(interaction) {
  const campeonatoId = interaction.customId.replace('modal_camp_ajuda_', '');
  await interaction.deferReply({ flags: 64 });
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato) return interaction.editReply({ content: 'Campeonato não encontrado.' });
  const categoria = interaction.fields.getTextInputValue('ajuda_categoria').trim().slice(0, 40);
  const resumo = interaction.fields.getTextInputValue('ajuda_resumo').trim().slice(0, 500);
  const ajuda = await AjudaCampeonato.create({
    guildId: interaction.guildId,
    campeonatoId,
    solicitanteId: interaction.user.id,
    categoria,
    resumo
  });
  let threadId = null;
  try {
    const canalOrg = campeonato.canais?.organizador
      ? await interaction.client.channels.fetch(campeonato.canais.organizador).catch(() => null)
      : null;
    if (canalOrg?.threads?.create) {
      const thread = await canalOrg.threads.create({
        name: `ajuda-${categoria}`.slice(0, 90),
        type: ChannelType.PrivateThread,
        invitable: false,
        reason: 'Ajuda de campeonato'
      }).catch(() => canalOrg.threads.create({ name: `ajuda-${categoria}`.slice(0, 90), reason: 'Ajuda de campeonato' }));
      threadId = thread.id;
      await thread.members.add(interaction.user.id).catch(() => {});
      await thread.send({
        content: `🆘 **Ajuda — ${campeonato.nome}**\nSolicitante: <@${interaction.user.id}>\nCategoria: ${categoria}\n${resumo}\nOrganização: responda por aqui e resolva na torre de controle.`
      }).catch(() => {});
      await AjudaCampeonato.updateOne({ _id: ajuda._id }, { $set: { threadDiscordId: threadId } });
    }
  } catch (error) {
    console.error('[campeonato.ajuda]', error.message);
  }
  solicitarAtualizacaoPainelOrganizador(campeonatoId);
  return interaction.editReply({
    content: threadId
      ? `🆘 Pedido registrado. A organização foi chamada na thread <#${threadId}>.`
      : '🆘 Pedido registrado na fila do organizador.'
  });
}

const MODELOS_BROADCAST = {
  inscricoes_fechando: '⏳ Inscrições fechando! Garanta sua vaga no painel de inscrições.',
  chave_gerada: '🏆 Chave gerada! Veja seu confronto no canal do seu time (Minha jornada).',
  checkin_aberto: '✅ Check-in aberto! Capitães, confirmem presença no card da partida.',
  atraso_fase: '⚠️ A fase atrasou um pouco. Aguardem o novo horário aqui nos avisos.',
  semifinal_final: '🔥 Semifinal/final chegando! Confiram horário e check-in.',
  campeao: '🏆 Temos campeão! Obrigado a todos que jogaram.'
};

async function onSelectPublicoBroadcast(interaction) {
  const publico = interaction.values[0];
  const modal = new ModalBuilder().setCustomId(`modal_camp_broadcast_${publico}`).setTitle('Enviar broadcast');
  modal.addComponents(new ActionRowBuilder().addComponents(
    new TextInputBuilder().setCustomId('broadcast_mensagem').setLabel('Mensagem (ou nome do modelo)').setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(true)
  ));
  return interaction.showModal(modal);
}

async function onBotaoBroadcast(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  return interaction.reply({
    content: 'Broadcast para quem? Modelos prontos: ' + Object.keys(MODELOS_BROADCAST).join(', ') + ' — digite o nome do modelo ou a mensagem livre no próximo passo.',
    components: [new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId('select_camp_broadcast_publico').setPlaceholder('Escolha o público').addOptions([
        { label: 'Todos os inscritos', value: 'todos' },
        { label: 'Só capitães', value: 'capitaes' },
        { label: 'Só quem não fez check-in', value: 'sem_checkin' },
        { label: 'Só manuais/WhatsApp (texto p/ copiar)', value: 'manuais' }
      ])
    )],
    flags: 64
  });
}

async function onSelectCheckInOrganizador(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  const [partidaId, lado] = interaction.values[0].split(':');
  try {
    const partidaSel = await Partida.findById(partidaId).lean();
    const timeSel = partidaSel ? await Time.findById(lado === 'A' ? partidaSel.timeA : partidaSel.timeB).lean() : null;
    const resultado = await registrarCheckInOrganizador(partidaId, lado, interaction.user.id, { procuracao: origemLado(timeSel) === 'WHATSAPP' });
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId: partidaSel?.campeonatoId, atorId: interaction.user.id,
      acao: 'checkin_manual', alvoTipo: 'partida', alvoId: partidaId,
      detalhes: `lado ${lado}${timeSel?.nome ? ` (${timeSel.nome})` : ''}${origemLado(timeSel) === 'WHATSAPP' ? '; por procuração' : ''}`
    });
    return interaction.reply({ content: resultado.partidaIniciada ? '✅ Check-in registrado. Partida liberada para placar.' : '✅ Check-in manual registrado.', flags: 64 });
  } catch (error) {
    if (error instanceof CheckinError) return interaction.reply({ content: error.message, flags: 64 });
    throw error;
  }
}

async function onSubmitBroadcast(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  await interaction.deferReply({ flags: 64 });
  const campeonato = await findCampeonatoPorCanal(interaction.channelId);
  if (!campeonato) return interaction.editReply({ content: 'Campeonato nao encontrado neste canal.' });
  const publico = interaction.customId.replace('modal_camp_broadcast_', '') || 'todos';
  const textoDigitado = interaction.fields.getTextInputValue('broadcast_mensagem').trim();
  const mensagem = MODELOS_BROADCAST[textoDigitado] || textoDigitado;
  const canalAvisosId = campeonato.canais?.avisos;
  if (!canalAvisosId) {
    return interaction.editReply({ content: 'Este campeonato não tem canal de avisos configurado.' });
  }
  const [times, partidas] = await Promise.all([
    Time.find({ campeonatoId: campeonato._id }).lean(),
    Partida.find({ campeonatoId: campeonato._id, status: 'AGUARDANDO_CHECKIN' }).lean()
  ]);
  const previa = montarBroadcast({ campeonato, times, partidas, publico, mensagem });
  broadcastsPendentes.set(`${interaction.user.id}:${campeonato._id}`, {
    campeonatoId: String(campeonato._id),
    canalAvisosId,
    publico,
    conteudo: previa.conteudo,
    textosWhatsApp: previa.textosWhatsApp,
    quantidade: previa.quantidade,
    expiraEm: new Date(Date.now() + BROADCAST_PREVIA_TTL_MS)
  });
  const mencoesResumo = previa.mencoesIds.length
    ? previa.mencoesIds.slice(0, 10).map((id) => `<@${id}>`).join(' ')
      + (previa.mencoesIds.length > 10 ? ` … e mais ${previa.mencoesIds.length - 10}` : '')
    : 'nenhuma menção no Discord';
  const manuaisResumo = previa.manuais.length
    ? previa.manuais.slice(0, 10).map((manual) => manual.nick).join(', ')
      + (previa.manuais.length > 10 ? ` … e mais ${previa.manuais.length - 10}` : '')
    : 'nenhum manual neste público';
  return interaction.editReply({
    embeds: [{
      title: '📣 Prévia do broadcast — confira antes de enviar',
      description: [
        `**Público:** ${previa.rotuloPublico}`,
        `**Quantidade:** ${previa.quantidade} destinatário(s) · ${previa.mencoesIds.length} menção(ões) no Discord`,
        `**Mencionados:** ${mencoesResumo}`,
        `**Manuais/WhatsApp:** ${manuaisResumo}`,
        `**Destino:** <#${canalAvisosId}>`,
        '',
        '**Texto exato que será enviado:**',
        '>>> ' + previa.conteudo
      ].join('\n').slice(0, 4000),
      color: 0xFF8C00,
      footer: { text: 'Nada foi enviado ainda. A prévia expira em 10 minutos.' }
    }],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`btn_camp_broadcast_confirmar_${campeonato._id}`).setLabel('✅ Confirmar envio').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`btn_camp_broadcast_cancelar_${campeonato._id}`).setLabel('Cancelar').setStyle(ButtonStyle.Secondary)
    )]
  });
}

async function onConfirmarBroadcast(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const campeonatoId = interaction.customId.replace('btn_camp_broadcast_confirmar_', '');
  const chave = `${interaction.user.id}:${campeonatoId}`;
  const pendente = broadcastsPendentes.get(chave);
  if (!pendente || sessaoExpirada(pendente)) {
    broadcastsPendentes.delete(chave);
    return interaction.update({ content: '⏰ Esta prévia de broadcast expirou. Monte o broadcast de novo para conferir e enviar.', embeds: [], components: [] });
  }
  await interaction.deferUpdate();
  try {
    const canalAvisos = await interaction.client.channels.fetch(pendente.canalAvisosId);
    if (!canalAvisos?.isTextBased?.()) {
      return interaction.editReply({ content: 'O canal de avisos não está disponível para envio.', embeds: [], components: [] });
    }
    await canalAvisos.send({ content: pendente.conteudo });
    broadcastsPendentes.delete(chave);
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
      acao: 'broadcast_enviado', alvoTipo: 'canal', alvoId: pendente.canalAvisosId,
      detalhes: `público ${pendente.publico}; ${pendente.quantidade} destinatário(s)`
    });
    return interaction.editReply({
      content: `✅ Broadcast (${pendente.publico}) enviado para <#${pendente.canalAvisosId}> — ${pendente.quantidade} destinatário(s).${pendente.textosWhatsApp ? `\n\nTextos para WhatsApp:\n${pendente.textosWhatsApp}` : ''}`.slice(0, 4000),
      embeds: [],
      components: []
    });
  } catch (error) {
    console.error(`[campeonato.broadcast] falha ao enviar no canal de avisos ${pendente.canalAvisosId}:`, error);
    return interaction.editReply({ content: 'Não foi possível enviar o broadcast no canal de avisos deste rank. A prévia continua válida por alguns minutos.', embeds: [], components: [] });
  }
}

async function onCancelarBroadcast(interaction) {
  const campeonatoId = interaction.customId.replace('btn_camp_broadcast_cancelar_', '');
  broadcastsPendentes.delete(`${interaction.user.id}:${campeonatoId}`);
  return interaction.update({ content: 'Broadcast cancelado — nada foi enviado.', embeds: [], components: [] });
}

async function onBotaoFecharInscricoes(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Apenas @OrganizadorCamps pode fechar inscricoes.', flags: 64 });
  }
  // Fix: use regex to extract campeonatoId properly
  const match = interaction.customId.match(/^btn_encerrar_inscricoes_([a-f0-9]{24})$/) || 
                interaction.customId.match(/^btn_camp_fechar_inscricoes_([a-f0-9]{24})$/);
  if (!match) {
    return safeReply(interaction, { content: 'ID do campeonato inválido.', flags: 64 });
  }
  const campeonatoId = match[1];
  const campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) {
    console.error('[Encerrar] Campeonato não encontrado, ID:', campeonatoId);
    return safeReply(interaction, { content: `❌ Campeonato não encontrado.`, flags: 64 });
  }
  
  // Trava séria de duração ao fechar (principalmente inscrições ilimitadas,
  // em que o nº de times só é conhecido agora): acima de 4h, confirmação
  // explícita do organizador antes de fechar.
  let avisoDuracao = '';
  if (campeonato.status !== 'INSCRICOES_FECHADAS') {
    const totalTimes = await Time.countDocuments({ campeonatoId });
    const estimativa = await estimativaCampeonato(campeonato, totalTimes);
    if (estimativa.valido && estimativa.nivel === 'trava') {
      return safeReply(interaction, {
        content: `🔴 **${campeonato.nome}** com ${totalTimes} time(s) passa do máximo de 4h.\n\n${textoEstimativa(estimativa)}\n\nFechar as inscrições assim mesmo? Você ainda pode reabrir, cortar times ou trocar o formato depois.`,
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`btn_confirmar_fechar_inscricoes_${campeonatoId}`).setLabel('Confirmar e fechar mesmo assim').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(`btn_cancelar_fechar_inscricoes_${campeonatoId}`).setLabel('Não fechar agora').setStyle(ButtonStyle.Secondary)
        )],
        flags: 64
      });
    }
    if (estimativa.valido && estimativa.nivel === 'aviso') {
      avisoDuracao = `\n${textoEstimativa(estimativa)}`;
    }
  }

  let novoStatus;
  try {
    if (campeonato.status === 'INSCRICOES_FECHADAS') {
      novoStatus = 'INSCRICOES_ABERTAS';
      await Campeonato.updateOne({ _id: campeonatoId }, { $set: { status: novoStatus } });
    } else {
      await fecharInscricoes(campeonatoId);
      await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
      acao: 'fechar_inscricoes', alvoTipo: 'campeonato', alvoId: campeonatoId
    });
      novoStatus = 'INSCRICOES_FECHADAS';
    }
  } catch (error) {
    if (error instanceof InscricaoError) {
      return safeReply(interaction, { content: error.message, flags: 64 });
    }
    console.error('[campeonato.inscricoes] falha ao alterar inscrições:', error);
    return safeReply(interaction, { content: 'Não foi possível alterar o status das inscrições.', flags: 64 });
  }
  solicitarAtualizacaoPainelOrganizador(campeonatoId);
  
  const inscricoes = await listarInscricoes(campeonatoId);
  
  const label = novoStatus === 'INSCRICOES_FECHADAS' ? 'encerradas' : 'reabertas';
  return safeReply(interaction, {
    content: `Inscrições ${label}. ${inscricoes.length} time(s) inscrito(s).${avisoDuracao}`,
    flags: 64
  });
}

async function onConfirmarFecharInscricoes(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Apenas @OrganizadorCamps pode fechar inscricoes.', flags: 64 });
  }
  const campeonatoId = interaction.customId.match(/^btn_confirmar_fechar_inscricoes_([a-f0-9]{24})$/)?.[1];
  if (!campeonatoId) return safeReply(interaction, { content: 'ID do campeonato inválido.', flags: 64 });
  try {
    await fecharInscricoes(campeonatoId);
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
      acao: 'fechar_inscricoes', alvoTipo: 'campeonato', alvoId: campeonatoId,
      detalhes: 'confirmado acima de 4h'
    });
  } catch (error) {
    if (error instanceof InscricaoError) return safeReply(interaction, { content: error.message, flags: 64 });
    console.error('[campeonato.inscricoes] falha ao confirmar fechamento:', error);
    return safeReply(interaction, { content: 'Não foi possível fechar as inscrições.', flags: 64 });
  }
  solicitarAtualizacaoPainelOrganizador(campeonatoId);
  const inscricoes = await listarInscricoes(campeonatoId);
  return interaction.update({
    content: `🔒 Inscrições encerradas com confirmação de duração acima de 4h. ${inscricoes.length} time(s) inscrito(s).`,
    components: []
  });
}

async function onCancelarFecharInscricoes(interaction) {
  return interaction.update({
    content: 'Fechamento cancelado — as inscrições continuam abertas. Ajuste formato, corte times ou divida em dois dias antes de fechar.',
    components: []
  });
}

async function onBotaoCortar(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps pode cortar.', flags: 64 });
  }
  const campeonatoId = interaction.customId.match(/([a-f0-9]{24})\$/)?.[1]; let campeonato = await findCampeonatoPorCanalInscricao(interaction.channelId); if (!campeonato && campeonatoId) campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) {
    return interaction.reply({ content: 'Campeonato nao encontrado.', flags: 64 });
  }
  await interaction.deferReply({ flags: 64 });
  try {
    const resultado = await executarCorte({
      campeonatoId: campeonato._id,
      tipoDupla: campeonato.tipoDupla || 'SORTEADA'
    });
    const resumo = embedResumoCorte(resultado);
    await interaction.editReply({
      embeds: resumo.embeds,
      components: toActionRows(resumo.components)
    });
    if (resultado.precisaEscolherFormato) {
      const menu = embedMenuFormato(campeonato._id, resultado.totalTimes, resultado.alternativas);
      await interaction.followUp({
        embeds: menu.embeds,
        components: toActionRows(menu.components),
        flags: 64
      });
    }
  } catch (error) {
    if (error instanceof CorteError) {
      return interaction.editReply({ content: error.message });
    }
    console.error('[campeonato.corte] erro:', error);
    return interaction.editReply({ content: 'Erro ao processar corte.' });
  }
}

// ---------- Ferramentas do organizador ----------
// Listas paginadas com busca, janela de check-in, vínculo manual→Discord e
// auditoria. Tudo efêmero: só o organizador vê, nada vaza para membros.

function estadoLista(interaction, campeonatoId, tipo) {
  const chave = `${interaction.user.id}:${campeonatoId}:${tipo}`;
  let estado = listasOrganizador.get(chave);
  if (!estado || sessaoExpirada(estado)) {
    estado = { pagina: 1, termo: '' };
    listasOrganizador.set(chave, estado);
  }
  tocarSessao(estado);
  return estado;
}

function botoesPaginacao(tipo, campeonatoId, paginaInfo, termo) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_camp_lista_${tipo}_${campeonatoId}_anterior`)
      .setLabel('◀ Anterior').setStyle(ButtonStyle.Secondary).setDisabled(!paginaInfo.temAnterior),
    new ButtonBuilder()
      .setCustomId(`btn_camp_lista_${tipo}_${campeonatoId}_proxima`)
      .setLabel('Próxima ▶').setStyle(ButtonStyle.Secondary).setDisabled(!paginaInfo.temProxima),
    new ButtonBuilder()
      .setCustomId(`btn_camp_lista_${tipo}_${campeonatoId}_buscar`)
      .setLabel(termo ? `🔎 Busca: ${termo.slice(0, 30)}` : '🔎 Buscar').setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`btn_camp_lista_${tipo}_${campeonatoId}_limpar`)
      .setLabel('Limpar busca').setStyle(ButtonStyle.Secondary).setDisabled(!termo)
  );
}

function rodapeLista(paginaInfo, totalGeral, termo) {
  const filtro = termo ? ` · filtro "${termo}": ${paginaInfo.total} de ${totalGeral}` : '';
  return `Página ${paginaInfo.pagina}/${paginaInfo.totalPaginas} · mostrando ${paginaInfo.inicio}–${paginaInfo.fim} de ${paginaInfo.total}${filtro}`;
}

async function onBotaoFerramentas(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const campeonatoId = interaction.customId.replace('btn_camp_ferramentas_', '');
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato) return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  const antes = campeonato.checkinConfig?.antesMin ?? 30;
  const tolerancia = campeonato.checkinConfig?.toleranciaMin ?? 5;
  return interaction.reply({
    embeds: [{
      title: `🧰 Ferramentas — ${campeonato.nome}`,
      description: [
        `⏱️ **Check-in:** abre ${antes} min antes, tolerância de ${tolerancia} min.`,
        '👥 **Gerenciar Times** no painel lista todos os times com busca e páginas.',
        '🔗 **Vincular manual:** jogador de WhatsApp passa a operar pelo Discord, histórico preservado.',
        '🧾 **Auditoria:** quem fez o quê neste campeonato, com data e hora.'
      ].join('\n'),
      color: 0xFF8C00
    }],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`btn_camp_lista_alertas_${campeonatoId}_abrir`).setLabel('⚠️ Fila completa').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`btn_camp_lista_partidas_${campeonatoId}_abrir`).setLabel('🎮 Partidas').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`btn_camp_checkin_config_${campeonatoId}`).setLabel('⏱️ Janela de check-in').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`btn_camp_vincular_manual_${campeonatoId}`).setLabel('🔗 Vincular manual').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`btn_camp_lista_auditoria_${campeonatoId}_abrir`).setLabel('🧾 Auditoria').setStyle(ButtonStyle.Secondary)
    )],
    flags: 64
  });
}

async function renderizarListaOrganizador(interaction, campeonatoId, tipo, { atualizar = true } = {}) {
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato) {
    const payload = { content: 'Campeonato não encontrado.', embeds: [], components: [] };
    return atualizar ? interaction.update(payload) : interaction.reply({ ...payload, flags: 64 });
  }
  const estado = estadoLista(interaction, campeonatoId, tipo);
  let titulo;
  let linhas;
  let totalGeral;
  let paginaInfo;
  let selectRow = null;

  if (tipo === 'times') {
    const times = await Time.find({ campeonatoId }).sort({ criadoEm: 1 }).lean();
    totalGeral = times.length;
    const filtrados = filtrarPorTermo(times, estado.termo, (time) => [
      time.nome,
      ...(time.jogadores || []).flatMap((j) => [j.nickSnapshot, j.nome])
    ].filter(Boolean).join(' '));
    paginaInfo = paginarLista(filtrados, estado.pagina, 10);
    estado.pagina = paginaInfo.pagina;
    titulo = `👥 Times — ${campeonato.nome}`;
    linhas = paginaInfo.itens.map((time, i) => {
      const jogadores = (time.jogadores || []).map((j) => rotuloJogadorPainel(j)).join(', ') || 'Sem jogadores';
      const status = time.statusInscricao === 'PENDENTE_REVISAO' ? ' · 📝 pendente de revisão'
        : time.statusInscricao === 'RECUSADA' ? ' · 🚫 recusada' : '';
      return `${paginaInfo.inicio + i}. **${time.nome || 'Sem nome'}**${status} — ${jogadores}`;
    });
    if (paginaInfo.itens.length) {
      selectRow = new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`select_camp_time_acao_${campeonatoId}`)
          .setPlaceholder('Selecione um time desta página para gerenciar')
          .addOptions(paginaInfo.itens.map((time) => ({
            label: String(time.nome || 'Sem nome').slice(0, 100),
            value: String(time._id),
            description: `${time.jogadores?.length || 0} jogador(es)`.slice(0, 100)
          })))
      );
    }
  } else if (tipo === 'partidas') {
    const [partidas, times] = await Promise.all([
      Partida.find({ campeonatoId }).sort({ rodada: 1, criadoEm: 1 }).lean(),
      Time.find({ campeonatoId }).lean()
    ]);
    const timesPorId = new Map(times.map((time) => [String(time._id), time]));
    const decoradas = partidas.map((partida) => ({
      partida,
      nomeA: timesPorId.get(String(partida.timeA))?.nome || 'A definir',
      nomeB: timesPorId.get(String(partida.timeB))?.nome || 'A definir'
    }));
    totalGeral = decoradas.length;
    const filtradas = filtrarPorTermo(decoradas, estado.termo, (item) =>
      `${item.nomeA} ${item.nomeB} ${item.partida.fase} ${item.partida.status}`);
    paginaInfo = paginarLista(filtradas, estado.pagina, 10);
    estado.pagina = paginaInfo.pagina;
    titulo = `🎮 Partidas — ${campeonato.nome}`;
    linhas = paginaInfo.itens.map((item, i) => {
      const status = String(item.partida.status || '').replace(/_/g, ' ').toLowerCase();
      const checkA = item.partida.checkIns?.timeA?.fez ? '✅' : '❳';
      const checkB = item.partida.checkIns?.timeB?.fez ? '✅' : '❳';
      return `${paginaInfo.inicio + i}. **${rotuloFasePainel(item.partida, campeonato, times.length)}** — ${item.nomeA} ${checkA} x ${checkB} ${item.nomeB} · ${status}`;
    });
  } else if (tipo === 'alertas') {
    const [times, partidas, ajudas] = await Promise.all([
      Time.find({ campeonatoId }).lean(),
      Partida.find({ campeonatoId }).lean(),
      AjudaCampeonato.find({ campeonatoId, status: 'ABERTA' }).lean().catch(() => [])
    ]);
    const { alertas } = resumoTorre({ campeonato, times, partidas, ajudas });
    totalGeral = alertas.length;
    const filtrados = filtrarPorTermo(alertas, estado.termo, (alerta) => `${alerta.titulo} ${alerta.detalhe}`);
    paginaInfo = paginarLista(filtrados, estado.pagina, 5);
    estado.pagina = paginaInfo.pagina;
    titulo = `⚠️ Fila completa — ${campeonato.nome}`;
    linhas = paginaInfo.itens.map((alerta, i) =>
      `${paginaInfo.inicio + i}. ${alerta.titulo}\n   ${alerta.detalhe}`);
    if (!alertas.length) linhas = ['✅ Nada travado agora.'];
  } else if (tipo === 'auditoria') {
    const registros = await AuditoriaOrganizador.find({ campeonatoId })
      .sort({ criadoEm: -1 }).limit(500).lean();
    totalGeral = registros.length;
    const filtrados = filtrarPorTermo(registros, estado.termo, (registro) =>
      `${registro.acao} ${registro.atorId} ${registro.detalhes || ''}`);
    paginaInfo = paginarLista(filtrados, estado.pagina, 10);
    estado.pagina = paginaInfo.pagina;
    titulo = `🧾 Auditoria — ${campeonato.nome}`;
    linhas = paginaInfo.itens.map((registro) => formatarLinhaAuditoria(registro));
    if (!registros.length) linhas = ['Nenhuma ação registrada ainda neste campeonato.'];
  } else {
    const payload = { content: 'Lista desconhecida.', embeds: [], components: [] };
    return atualizar ? interaction.update(payload) : interaction.reply({ ...payload, flags: 64 });
  }

  const payload = {
    content: null,
    embeds: [{
      title: titulo,
      description: limitarTextoPainel(linhas.length ? linhas : ['Nada encontrado com esse filtro.'], 3800),
      color: 0x00C2FF,
      footer: { text: rodapeLista(paginaInfo, totalGeral, estado.termo) }
    }],
    components: [
      ...(selectRow ? [selectRow] : []),
      botoesPaginacao(tipo, campeonatoId, paginaInfo, estado.termo)
    ]
  };
  return atualizar ? interaction.update(payload) : interaction.reply({ ...payload, flags: 64 });
}

async function onBotaoListaOrganizador(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const match = interaction.customId.match(/^btn_camp_lista_(times|partidas|alertas|auditoria|vincular)_([a-f0-9]{24})_(abrir|anterior|proxima|buscar|limpar)$/);
  if (!match) return interaction.reply({ content: 'Lista inválida.', flags: 64 });
  const [, tipo, campeonatoId, acao] = match;
  const estado = estadoLista(interaction, campeonatoId, tipo);
  if (acao === 'buscar') {
    const modal = new ModalBuilder()
      .setCustomId(`modal_camp_lista_busca_${tipo}_${campeonatoId}`)
      .setTitle('Buscar na lista');
    const campo = new TextInputBuilder()
      .setCustomId('termo_busca')
      .setLabel('Nome, nick ou palavra (vazio limpa)')
      .setStyle(TextInputStyle.Short)
      .setMaxLength(60)
      .setRequired(false);
    if (estado.termo) campo.setValue(estado.termo);
    modal.addComponents(new ActionRowBuilder().addComponents(campo));
    return interaction.showModal(modal);
  }
  if (acao === 'anterior') estado.pagina = Math.max(1, estado.pagina - 1);
  if (acao === 'proxima') estado.pagina += 1;
  if (acao === 'limpar') { estado.termo = ''; estado.pagina = 1; }
  if (acao === 'abrir') estado.pagina = 1;
  if (tipo === 'vincular') return renderizarVincularManual(interaction, campeonatoId, true);
  return renderizarListaOrganizador(interaction, campeonatoId, tipo);
}

async function onSubmitBuscaLista(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const match = interaction.customId.match(/^modal_camp_lista_busca_(times|partidas|alertas|auditoria|vincular)_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'Busca inválida.', flags: 64 });
  const [, tipo, campeonatoId] = match;
  const estado = estadoLista(interaction, campeonatoId, tipo);
  estado.termo = interaction.fields.getTextInputValue('termo_busca').trim().slice(0, 60);
  estado.pagina = 1;
  if (tipo === 'vincular') return renderizarVincularManual(interaction, campeonatoId, true);
  return renderizarListaOrganizador(interaction, campeonatoId, tipo);
}

// ---------- janela de check-in ----------

async function onBotaoCheckinConfig(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const campeonatoId = interaction.customId.replace('btn_camp_checkin_config_', '');
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato) return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_checkin_config_${campeonatoId}`)
    .setTitle('Janela de check-in');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('checkin_antes')
        .setLabel('Abre quantos min antes? (0–120)')
        .setStyle(TextInputStyle.Short).setMaxLength(3).setRequired(true)
        .setValue(String(campeonato.checkinConfig?.antesMin ?? 30))
    ),
    new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId('checkin_tolerancia')
        .setLabel('Tolerância após o horário (1–60 min)')
        .setStyle(TextInputStyle.Short).setMaxLength(2).setRequired(true)
        .setValue(String(campeonato.checkinConfig?.toleranciaMin ?? 5))
    )
  );
  return interaction.showModal(modal);
}

async function onSubmitCheckinConfig(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const campeonatoId = interaction.customId.replace('modal_camp_checkin_config_', '');
  const validacao = validarCheckinConfig(
    interaction.fields.getTextInputValue('checkin_antes'),
    interaction.fields.getTextInputValue('checkin_tolerancia')
  );
  if (!validacao.ok) return interaction.reply({ content: `⚠️ ${validacao.erro}`, flags: 64 });
  const campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato) return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  const anterior = `${campeonato.checkinConfig?.antesMin ?? 30}+${campeonato.checkinConfig?.toleranciaMin ?? 5}`;
  campeonato.checkinConfig = { antesMin: validacao.antesMin, toleranciaMin: validacao.toleranciaMin };
  await campeonato.save();
  // Janelas que ainda não abriram acompanham a nova configuração; janela
  // aberta não muda no meio do check-in de ninguém.
  const partidas = await Partida.find({ campeonatoId, status: 'AGUARDANDO_CHECKIN' });
  let recalculadas = 0;
  for (const partida of partidas) {
    if (!deveRecalcularJanela(partida)) continue;
    partida.janelaCheckIn = janelaCheckInDe(partida.estimatedStartAt, validacao);
    partida.lembretesCheckIn = { abertura: false, cincoMin: false, vencimento: false };
    await partida.save();
    recalculadas += 1;
  }
  await registrarAuditoria({
    guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
    acao: 'configurar_checkin', alvoTipo: 'campeonato', alvoId: campeonatoId,
    detalhes: `de ${anterior} para ${validacao.antesMin}+${validacao.toleranciaMin} min; ${recalculadas} janela(s) futura(s) recalculada(s)`
  });
  solicitarAtualizacaoPainelOrganizador(campeonatoId);
  return interaction.reply({
    content: `⏱️ Check-in configurado: abre **${validacao.antesMin} min antes**, tolerância de **${validacao.toleranciaMin} min**. ${recalculadas} partida(s) com janela futura recalculada(s); janela já aberta não muda.`,
    flags: 64
  });
}

// ---------- vínculo manual/WhatsApp → Discord ----------

function jogadoresManuais(times) {
  return times.flatMap((time) => (time.jogadores || [])
    .map((jogador, indice) => ({ time, jogador, indice }))
    .filter(({ jogador }) => (jogador.origem === 'WHATSAPP'
      || String(jogador.userId || '').startsWith('MANUAL_WHATSAPP_'))
      && !jogador.discordVinculadoId));
}

async function onBotaoVincularManual(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const campeonatoId = interaction.customId.replace('btn_camp_vincular_manual_', '');
  return renderizarVincularManual(interaction, campeonatoId, false);
}

async function renderizarVincularManual(interaction, campeonatoId, atualizar) {
  const times = await Time.find({ campeonatoId }).sort({ criadoEm: 1 }).lean();
  const manuais = jogadoresManuais(times);
  if (!manuais.length) {
    const payload = { content: 'Nenhum jogador manual/WhatsApp sem vínculo neste campeonato. ✅', components: [] };
    return atualizar ? interaction.update(payload) : interaction.reply({ ...payload, flags: 64 });
  }
  const estado = estadoLista(interaction, campeonatoId, 'vincular');
  const filtrados = filtrarPorTermo(manuais, estado.termo, ({ time, jogador }) =>
    `${time.nome || ''} ${jogador.nickSnapshot || ''} ${jogador.nome || ''}`);
  const paginaInfo = paginarLista(filtrados, estado.pagina, 25);
  estado.pagina = paginaInfo.pagina;
  const payload = {
    content: `🔗 **Vincular jogador manual ao Discord** — ${manuais.length} sem vínculo. Escolha o jogador (telefone nunca é exibido):`,
    components: [
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`select_camp_vincular_jogador_${campeonatoId}`)
          .setPlaceholder('Jogador manual/WhatsApp')
          .addOptions(paginaInfo.itens.map(({ time, jogador, indice }) => ({
            label: String(jogador.nickSnapshot || jogador.nome || 'Jogador').slice(0, 100),
            value: `${time._id}:${indice}`,
            description: `Time ${time.nome || 'sem nome'}`.slice(0, 100)
          })))
      ),
      botoesPaginacao('vincular', campeonatoId, paginaInfo, estado.termo)
    ]
  };
  return atualizar ? interaction.update(payload) : interaction.reply({ ...payload, flags: 64 });
}

async function onSelectVincularJogador(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const campeonatoId = interaction.customId.replace('select_camp_vincular_jogador_', '');
  const [timeId, indiceBruto] = String(interaction.values[0]).split(':');
  const time = await Time.findById(timeId).lean();
  const jogador = time?.jogadores?.[Number(indiceBruto)];
  if (!time || !jogador || String(time.campeonatoId) !== String(campeonatoId)) {
    return interaction.update({ content: 'Jogador não encontrado — abra o vínculo de novo.', components: [] });
  }
  vinculosPendentes.set(`${interaction.user.id}:${campeonatoId}`, tocarSessao({
    campeonatoId, timeId, indice: Number(indiceBruto),
    nick: jogador.nickSnapshot || jogador.nome || 'Jogador',
    nomeTime: time.nome || 'Time',
    telefone: jogador.telefone || String(jogador.userId || '').replace('MANUAL_WHATSAPP_', '')
  }));
  return interaction.update({
    content: `🔗 Vincular **${jogador.nickSnapshot || jogador.nome}** (time ${time.nome || 'sem nome'}) a qual conta do Discord?`,
    components: [new ActionRowBuilder().addComponents(
      new UserSelectMenuBuilder()
        .setCustomId(`select_camp_vincular_usuario_${campeonatoId}`)
        .setPlaceholder('Conta do Discord do jogador')
        .setMinValues(1).setMaxValues(1)
    )]
  });
}

async function onSelectVincularUsuario(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const campeonatoId = interaction.customId.replace('select_camp_vincular_usuario_', '');
  const pendente = vinculosPendentes.get(`${interaction.user.id}:${campeonatoId}`);
  if (!pendente || sessaoExpirada(pendente)) {
    vinculosPendentes.delete(`${interaction.user.id}:${campeonatoId}`);
    return interaction.update({ content: '⏰ Este vínculo expirou. Abra **Ferramentas → Vincular manual** de novo.', components: [] });
  }
  pendente.discordUserId = interaction.values[0];
  tocarSessao(pendente);
  return interaction.update({
    content: [
      `🔗 Confirmar vínculo?`,
      `**${pendente.nick}** (time ${pendente.nomeTime}, hoje manual/WhatsApp) passa a ser <@${pendente.discordUserId}> neste campeonato.`,
      'Histórico, time e telefone de contato são preservados. Se a conta já estiver inscrita, o vínculo é recusado.'
    ].join('\n'),
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`btn_camp_vincular_confirmar_${campeonatoId}`).setLabel('✅ Confirmar vínculo').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`btn_camp_vincular_cancelar_${campeonatoId}`).setLabel('Cancelar').setStyle(ButtonStyle.Secondary)
    )]
  });
}

async function onConfirmarVincularManual(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const campeonatoId = interaction.customId.replace('btn_camp_vincular_confirmar_', '');
  const chave = `${interaction.user.id}:${campeonatoId}`;
  const pendente = vinculosPendentes.get(chave);
  if (!pendente || sessaoExpirada(pendente) || !pendente.discordUserId) {
    vinculosPendentes.delete(chave);
    return interaction.update({ content: '⏰ Este vínculo expirou. Abra **Ferramentas → Vincular manual** de novo.', components: [] });
  }
  try {
    const { jaVinculado } = await vincularManualAoDiscord({
      timeId: pendente.timeId,
      telefone: pendente.telefone,
      discordUserId: pendente.discordUserId,
      organizadorId: interaction.user.id
    });
    vinculosPendentes.delete(chave);
    if (!jaVinculado) {
      await registrarAuditoria({
        guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
        acao: 'vincular_manual', alvoTipo: 'time', alvoId: pendente.timeId,
        detalhes: `${pendente.nick} (${pendente.nomeTime}) vinculado ao Discord`
      });
    }
    solicitarAtualizacaoPainelOrganizador(campeonatoId);
    return interaction.update({
      content: jaVinculado
        ? `ℹ️ **${pendente.nick}** já estava vinculado a <@${pendente.discordUserId}>. Nada mudou.`
        : `✅ **${pendente.nick}** vinculado a <@${pendente.discordUserId}>. Agora ele confirma check-in e aparece como Discord; histórico preservado.`,
      components: []
    });
  } catch (error) {
    if (error instanceof InscricaoError) {
      return interaction.update({ content: `⚠️ ${error.message}`, components: [] });
    }
    throw error;
  }
}

async function onCancelarVincularManual(interaction) {
  const campeonatoId = interaction.customId.replace('btn_camp_vincular_cancelar_', '');
  vinculosPendentes.delete(`${interaction.user.id}:${campeonatoId}`);
  return interaction.update({ content: 'Vínculo cancelado — nada mudou.', components: [] });
}


async function onGerenciarParticipantes(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const match = interaction.customId.match(/^btn_(?:camp_)?gerenciar_(?:participantes|times)_([a-f0-9]{24})$/);
  if (!match) return safeReply(interaction, { content: 'ID inválido.', flags: 64 });
  const estado = estadoLista(interaction, match[1], 'times');
  estado.pagina = 1;
  estado.termo = '';
  return renderizarListaOrganizador(interaction, match[1], 'times', { atualizar: false });
}

// Legacy alias
async function onGerenciarTimes(interaction) {
  return onGerenciarParticipantes(interaction);
}

function montarPainelEdicaoEvento(evento, campeonatos) {
  const ranks = evento.ranksSelecionados || [];
  const principal = campeonatos[0];
  const selectRanks = new StringSelectMenuBuilder()
    .setCustomId(`select_camp_editar_ranks_${evento._id}`)
    .setPlaceholder('Ranks ativos no evento')
    .setMinValues(1)
    .setMaxValues(config.ranks.length)
    .addOptions(config.ranks.map((rank) => ({
      label: rank.label,
      value: rank.key,
      default: ranks.includes(rank.key)
    })));
  const selectEntrada = new StringSelectMenuBuilder()
    .setCustomId(`select_camp_editar_entrada_${evento._id}`)
    .setPlaceholder('Modo de entrada')
    .addOptions([
      { label: 'Times ilimitados', value: 'true', default: principal.baseadoEmInscricoes === true },
      { label: 'Definir limite de times', value: 'false', default: principal.baseadoEmInscricoes === false }
    ]);
  const selectDupla = new StringSelectMenuBuilder()
    .setCustomId(`select_camp_editar_dupla_${evento._id}`)
    .setPlaceholder('Tipo de dupla')
    .addOptions([
      { label: 'Fixa', value: 'FIXA', default: principal.tipoDupla === 'FIXA' },
      { label: 'Sorteada', value: 'SORTEADA', default: principal.tipoDupla !== 'FIXA' }
    ]);
  const formatos = [
    { value: 'single-elimination', label: 'Eliminatória simples' },
    { value: 'double-elimination', label: 'Eliminatória dupla' },
    { value: 'round-robin', label: 'Round robin' },
    { value: 'grupos-mata-mata', label: 'Grupos + mata-mata' }
  ].filter((formato) => principal.baseadoEmInscricoes !== false
    || Number(principal.limiteInscricoes) >= minimoTimesFormato(formato.value));
  const selectFormato = new StringSelectMenuBuilder()
    .setCustomId(`select_camp_editar_formato_${evento._id}`)
    .setPlaceholder('Formato das partidas')
    .setDisabled(principal.baseadoEmInscricoes === false && Number(principal.limiteInscricoes) < 4)
    .addOptions(formatos.map((formato) => ({
      ...formato,
      default: principal.formato === formato.value
    })));
  const botoes = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_camp_editar_dados_${evento._id}`)
      .setLabel('Editar nome e datas')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`btn_camp_editar_avancado_${evento._id}`)
      .setLabel('Definir limite de times')
      .setStyle(ButtonStyle.Secondary)
  );
  return {
    content: `**Edição do evento:** ${evento.nome}\nO modo de jogo não pode ser alterado. Alterações são bloqueadas após a geração de partidas.`,
    components: [
      botoes,
      new ActionRowBuilder().addComponents(selectRanks),
      new ActionRowBuilder().addComponents(selectEntrada),
      new ActionRowBuilder().addComponents(selectDupla),
      new ActionRowBuilder().addComponents(selectFormato)
    ]
  };
}

async function obterEventoEditavel(campeonatoId) {
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato) throw new Error('Campeonato não encontrado.');
  if (campeonato.arquivado) throw new Error('Este rank está arquivado e não pode ser editado.');
  return obterEventoEditavelPorEvento(campeonato.eventoId);
}

async function obterEventoEditavelPorEvento(eventoId) {
  const evento = await Evento.findById(eventoId).lean();
  if (!evento) throw new Error('Evento não encontrado.');
  const campeonatos = await Campeonato.find({
    eventoId: evento._id,
    rank: { $in: evento.ranksSelecionados },
    arquivado: { $ne: true }
  }).sort({ criadoEm: 1 }).lean();
  const ids = campeonatos.map((item) => item._id);
  if (ids.length && await Partida.exists({ campeonatoId: { $in: ids } })) {
    throw new Error('As configurações não podem ser alteradas depois que as partidas forem geradas.');
  }
  if (!campeonatos.length) throw new Error('Nenhum campeonato ativo foi encontrado para este evento.');
  return { evento, campeonatos };
}

async function onAbrirEdicaoCampeonato(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas organizadores podem editar o campeonato.', flags: 64 });
  }
  const match = interaction.customId.match(/^btn_camp_editar_config_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID do campeonato inválido.', flags: 64 });
  try {
    const { evento, campeonatos } = await obterEventoEditavel(match[1]);
    return interaction.reply({ ...montarPainelEdicaoEvento(evento, campeonatos), flags: 64 });
  } catch (error) {
    return interaction.reply({ content: error.message, flags: 64 });
  }
}

function criarModalDadosEvento(evento) {
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_editar_dados_${evento._id}`)
    .setTitle('Editar dados do evento');
  const campos = [
    ['edit_evento_nome', 'Nome do evento', evento.nome, true],
    ['edit_evento_inicio', 'Data de início (DD/MM/AAAA)', new Date(evento.dataInicio).toLocaleDateString('pt-BR'), true],
    ['edit_evento_fim', 'Data de término (DD/MM/AAAA)', new Date(evento.dataFim).toLocaleDateString('pt-BR'), true],
    ['edit_evento_limite', 'Data limite de inscrição (DD/MM/AAAA)', evento.dataLimiteInscricoes ? new Date(evento.dataLimiteInscricoes).toLocaleDateString('pt-BR') : '', false]
  ];
  for (const [id, label, value, required] of campos) {
    const input = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(label)
      .setStyle(TextInputStyle.Short)
      .setRequired(required);
    if (value) input.setValue(String(value).slice(0, 100));
    modal.addComponents(new ActionRowBuilder().addComponents(input));
  }
  return modal;
}

function criarModalConfiguracoesEvento(evento, campeonatos) {
  const principal = campeonatos[0];
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_editar_avancado_${evento._id}`)
    .setTitle('Editar limite de times');
  const input = new TextInputBuilder()
    .setCustomId('edit_limite_times')
    .setLabel(principal.baseadoEmInscricoes === false
      ? `Limite de times (mínimo ${minimoTimesFormato(principal.modalidade || principal.formato)})`
      : 'Limite de times (em branco para sem limite)')
    .setStyle(TextInputStyle.Short)
    .setRequired(principal.baseadoEmInscricoes === false);
  if (principal.limiteInscricoes != null) input.setValue(String(principal.limiteInscricoes));
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

async function onAbrirModalEdicao(interaction, tipo) {
  if (!temPermissaoOrganizador(interaction.member)) return interaction.reply({ content: 'Sem permissão.', flags: 64 });
  const match = interaction.customId.match(/^btn_camp_editar_(?:dados|avancado)_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID do evento inválido.', flags: 64 });
  try {
    const { evento, campeonatos } = await obterEventoEditavelPorEvento(match[1]);
    return interaction.showModal(tipo === 'dados'
      ? criarModalDadosEvento(evento)
      : criarModalConfiguracoesEvento(evento, campeonatos));
  } catch (error) {
    return interaction.reply({ content: error.message, flags: 64 });
  }
}

function textoCampo(interaction, id) {
  return interaction.fields.getTextInputValue(id).trim();
}

async function onSubmitDadosEvento(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) return interaction.reply({ content: 'Sem permissão.', flags: 64 });
  const match = interaction.customId.match(/^modal_camp_editar_dados_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID do evento inválido.', flags: 64 });
  try {
    const { evento, campeonatos } = await obterEventoEditavelPorEvento(match[1]);
    const nome = textoCampo(interaction, 'edit_evento_nome');
    const dataInicio = parseDataBR(textoCampo(interaction, 'edit_evento_inicio'));
    const dataFim = parseDataBR(textoCampo(interaction, 'edit_evento_fim'));
    const textoLimite = textoCampo(interaction, 'edit_evento_limite');
    const dataLimite = textoLimite ? parseDataBR(textoLimite) : null;
    if (nome.length < 3) throw new Error('O nome do evento precisa ter pelo menos 3 caracteres.');
    if (!dataInicio || !dataFim || dataFim <= dataInicio) throw new Error('Informe datas válidas; o término deve ser posterior ao início.');
    if (textoLimite && !dataLimite) throw new Error('A data limite de inscrição é inválida.');
    if (dataLimite && dataLimite > dataInicio) throw new Error('A data limite de inscrição deve ser igual ou anterior ao início.');
    const totalTimes = await Time.countDocuments({ campeonatoId: { $in: campeonatos.map((item) => item._id) } });
    const horarioInicio = String(evento.descricao || '').match(/às\s*(\d{2}:\d{2})/)?.[1];
    const descricao = gerarDescricaoEvento({
      dataInicio,
      duracaoMin: evento.duracaoMin,
      numTimes: totalTimes,
      modo: campeonatos[0].modo,
      simultaneo: evento.simultaneo,
      horarioInicio
    }).descricao;
    const eventoAtualizado = await Evento.findByIdAndUpdate(evento._id, {
      $set: { nome, dataInicio, dataFim, dataLimiteInscricoes: dataLimite, descricao }
    }, { new: true, runValidators: true }).lean();
    const rankConfigs = new Map(config.ranks.map((rank) => [rank.key, rank]));
    await Campeonato.updateMany(
      { _id: { $in: campeonatos.map((item) => item._id) } },
      { $set: {
        dataEvento: dataInicio,
        startAt: dataInicio,
        dataLimiteInscricoes: dataLimite
      } }
    );
    for (const campeonato of campeonatos) {
      const rank = rankConfigs.get(campeonato.rank);
      if (rank) {
        await Campeonato.updateOne({ _id: campeonato._id }, {
          $set: { nome: `${nome} - ${rank.label.toUpperCase()}` }
        });
        for (const [chave, titulo] of Object.entries({
          avisos: 'Avisos oficiais',
          inscricoes: 'Inscrições',
          partidas: 'Partidas',
          prints: 'Prints',
          organizador: 'Painel do organizador'
        })) {
          const canalId = campeonato.canais?.[chave];
          if (!canalId) continue;
          const canal = await interaction.guild.channels.fetch(canalId);
          if (canal?.isTextBased?.() && canal.setTopic) {
            await canal.setTopic(`${titulo} do campeonato ${rank.label} - ${nome}`);
          }
        }
        solicitarAtualizacaoPainelOrganizador(campeonato._id);
      }
    }
    const categoria = evento.categoriaId ? await interaction.guild.channels.fetch(evento.categoriaId) : null;
    if (categoria?.setName) await categoria.setName(`🝆 ${nome.toUpperCase()}`);
    return interaction.reply({ content: `Dados do evento **${eventoAtualizado.nome}** atualizados.`, flags: 64 });
  } catch (error) {
    return interaction.reply({ content: error.message, flags: 64 });
  }
}

async function onSubmitConfiguracoesEvento(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) return interaction.reply({ content: 'Sem permissão.', flags: 64 });
  const match = interaction.customId.match(/^modal_camp_editar_avancado_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID do evento inválido.', flags: 64 });
  try {
    const { campeonatos } = await obterEventoEditavelPorEvento(match[1]);
    const textoLimite = textoCampo(interaction, 'edit_limite_times');
    const limite = textoLimite ? Number(textoLimite) : null;
    const minimoLimite = Math.max(4, ...campeonatos.map((camp) => minimoTimesFormato(camp.modalidade || camp.formato)));
    if (textoLimite && (!Number.isSafeInteger(limite) || limite < minimoLimite)) {
      throw new Error(`O limite deve ser um número inteiro de times igual ou maior que ${minimoLimite}.`);
    }
    if (campeonatos.some((camp) => camp.baseadoEmInscricoes === false && limite === null)) {
      throw new Error('🔴 Um limite de times é obrigatório enquanto as inscrições forem limitadas.');
    }
    if (limite !== null && campeonatos.some((camp) =>
      camp.baseadoEmInscricoes === false && limite < minimoTimesFormato(camp.modalidade || camp.formato))) {
      throw new Error('🔴 O limite é menor que a quantidade mínima exigida pelo formato selecionado.');
    }
    if (limite !== null) {
      const inscritos = await Promise.all(campeonatos.map((camp) => Time.countDocuments({ campeonatoId: camp._id })));
      if (inscritos.some((total) => total > limite)) throw new Error('O limite não pode ser menor que a quantidade de times já inscritos.');
    }
    await Campeonato.updateMany(
      { _id: { $in: campeonatos.map((item) => item._id) } },
      { $set: { limiteInscricoes: limite } }
    );
    return interaction.reply({ content: 'Limite de times atualizado para os ranks ativos do evento.', flags: 64 });
  } catch (error) {
    return interaction.reply({ content: error.message, flags: 64 });
  }
}

async function onSelecionarConfiguracaoEvento(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) return interaction.reply({ content: 'Sem permissão.', flags: 64 });
  const match = interaction.customId.match(/^select_camp_editar_(entrada|dupla|formato)_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'Seleção inválida.', flags: 64 });
  try {
    const { campeonatos } = await obterEventoEditavelPorEvento(match[2]);
    const [campo, valor] = match[1] === 'formato'
      ? ['formato', interaction.values[0]]
      : [match[1] === 'entrada' ? 'baseadoEmInscricoes' : 'tipoDupla',
        match[1] === 'entrada' ? interaction.values[0] === 'true' : interaction.values[0]];
    const atualizacao = { [campo]: valor };
    if (campo === 'formato') {
      if (campeonatos.some((camp) => camp.baseadoEmInscricoes === false
        && Number(camp.limiteInscricoes) < minimoTimesFormato(valor))) {
        throw new Error(`🔴 O formato selecionado exige um limite de pelo menos ${minimoTimesFormato(valor)} times.`);
      }
      atualizacao.modalidade = {
        'single-elimination': 'single',
        'double-elimination': 'double',
        'round-robin': 'round-robin',
        'grupos-mata-mata': 'grupos-mata-mata'
      }[valor];
    } else if (campo === 'baseadoEmInscricoes') {
      if (valor === false && campeonatos.some((camp) =>
        !Number.isInteger(camp.limiteInscricoes) || camp.limiteInscricoes < minimoTimesFormato(camp.modalidade || camp.formato))) {
        throw new Error('🔴 Defina primeiro um limite de times compatível no botão "Definir limite de times".');
      }
      if (valor === true) atualizacao.limiteInscricoes = null;
    }
    await Campeonato.updateMany({ _id: { $in: campeonatos.map((item) => item._id) } }, { $set: atualizacao });
    const { evento, campeonatos: campeonatosAtualizados } = await obterEventoEditavelPorEvento(match[2]);
    return interaction.update(montarPainelEdicaoEvento(evento, campeonatosAtualizados));
  } catch (error) {
    return interaction.reply({ content: error.message, flags: 64 });
  }
}

async function aplicarSelecaoRanksEvento(interaction, eventoId, ranks, aviso) {
  const evento = await Evento.findById(eventoId);
  if (!evento) throw new Error('Evento não encontrado.');
  const ranksAnteriores = evento.ranksSelecionados || [];
  if (!Array.isArray(ranks) || !ranks.length || ranks.some((rank) => !config.ranks.some((item) => item.key === rank))) {
    throw new Error('Selecione pelo menos um rank válido.');
  }
  const removidos = ranksAnteriores.filter((rank) => !ranks.includes(rank));
  const adicionados = ranks.filter((rank) => !ranksAnteriores.includes(rank));
  if ((removidos.length || adicionados.length) && !String(aviso || '').trim()) {
    throw new Error('O aviso obrigatório para a alteração de ranks não foi informado.');
  }
  const campeonatosAtivos = await Campeonato.find({
    eventoId,
    rank: { $in: ranksAnteriores },
    arquivado: { $ne: true }
  });
  const modelo = campeonatosAtivos[0];
  const sufixoNumero = CampeonatoFactory.sufixoDoEvento(evento);
  const botUserId = interaction.guild.members.me?.id || interaction.client.user?.id;
  if (!botUserId) throw new Error('Não foi possível identificar o usuário do bot.');

  for (const rank of adicionados) {
    let campeonato = await Campeonato.findOne({ eventoId, rank });
    if (campeonato) {
      const canais = await recriarCanaisInscricoesPartidas(
        interaction.guild,
        evento.categoriaId,
        rank,
        { nome: evento.nome, sufixoNumero },
        botUserId,
        campeonato.modo
      );
      campeonato.canais.inscricoes = canais.inscricoes.id;
      campeonato.canais.partidas = null;
      campeonato.canais.prints = null;
      campeonato.arquivado = false;
      await campeonato.save();
      await publicarPainelInscricao(canais.inscricoes, campeonato);
      solicitarAtualizacaoPainelOrganizador(campeonato._id);
    } else {
      if (!modelo) throw new Error('Não foi possível determinar o modo original deste evento.');
      campeonato = await CampeonatoFactory.criar({
        eventoId,
        guildId: evento.guildId,
        rank,
        sufixoNumero,
        modo: modelo.modo,
        tipoDupla: modelo.tipoDupla,
        baseadoEmInscricoes: modelo.baseadoEmInscricoes,
        limiteInscricoes: modelo.limiteInscricoes,
        formato: modelo.formato,
        modalidade: modelo.modalidade,
        temTerceiroLugar: evento.temTerceiroLugar,
        dataEvento: evento.dataInicio,
        dataLimiteInscricoes: evento.dataLimiteInscricoes,
        intervaloPartidasMin: modelo.intervaloPartidasMin
      });
      const categoria = await interaction.guild.channels.fetch(evento.categoriaId);
      if (!categoria) throw new Error('Categoria do evento não encontrada no servidor.');
      campeonato.canais = Object.fromEntries(Object.entries(
        await criarCanaisRank(interaction.guild, categoria, rank, { nome: evento.nome, sufixoNumero }, botUserId, modelo.modo)
      ).map(([chave, canal]) => [chave, canal.id]));
      await campeonato.save();
      const publicado = await publicarPaineisCampeonato(interaction.guild, campeonato);
      if (!publicado.inscricoes || !publicado.organizador) {
        throw new Error(`O rank ${rank} foi criado, mas não foi possível publicar todos os painéis.`);
      }
    }
    if (aviso) {
      const campeonatoAtualizado = await Campeonato.findOne({ eventoId, rank });
      const canalAvisos = campeonatoAtualizado?.canais?.avisos
        ? await interaction.guild.channels.fetch(campeonatoAtualizado.canais.avisos)
        : null;
      if (!canalAvisos?.isTextBased?.()) throw new Error(`Canal de avisos não encontrado para o rank ${rank}.`);
      await canalAvisos.send({
        content: `⚠️ **Atualização de ranks do evento ${evento.nome}**\n${String(aviso).trim()}`
      });
    }
  }

  for (const rank of removidos) {
    const campeonato = await Campeonato.findOne({ eventoId, rank });
    if (!campeonato) continue;
    const canalAvisos = campeonato.canais?.avisos
      ? await interaction.guild.channels.fetch(campeonato.canais.avisos)
      : null;
    if (!canalAvisos?.isTextBased?.()) throw new Error(`Canal de avisos não encontrado para o rank ${rank}.`);
    await canalAvisos.send({
      content: `⚠️ **Atualização de ranks do evento ${evento.nome}**\n${String(aviso).trim()}`
    });
    const canaisDoCampeonato = [
      ...['inscricoes', 'partidas', 'prints', 'organizador', 'avisos']
        .map((chave) => campeonato.canais?.[chave]),
      ...Object.values(campeonato.canais?.fases || {})
    ].filter((canalId, indice, todos) => canalId && todos.indexOf(canalId) === indice);
    for (const canalId of canaisDoCampeonato) {
      try {
        const canal = await interaction.guild.channels.fetch(canalId);
        if (canal) await canal.delete(`Rank ${rank} removido da seleção do evento ${evento.nome}`);
      } catch (error) {
        if (error?.code !== 10003) throw error;
      }
    }
    campeonato.canais.inscricoes = null;
    campeonato.canais.partidas = null;
    campeonato.canais.prints = null;
    campeonato.canais.organizador = null;
    campeonato.canais.avisos = null;
    campeonato.canais.fases = {};
    campeonato.canais.fasesMensagens = {};
    campeonato.markModified('canais');
    campeonato.arquivado = true;
    await campeonato.save();
    solicitarAtualizacaoPainelOrganizador(campeonato._id);
  }

  evento.ranksSelecionados = ranks;
  await evento.save();

  const canalGeralId = campeonatosAtivos[0]?.canais?.geral;
  if (canalGeralId) {
    const canalGeral = await interaction.guild.channels.fetch(canalGeralId);
    if (canalGeral?.permissionOverwrites?.set) {
      await canalGeral.permissionOverwrites.set([
        { id: interaction.guild.roles.everyone.id, deny: PERMISSOES_LEITURA },
        permOrgao(),
        permBot(botUserId),
        ...ranks.map((r) => permRank(r, campeonatosAtivos[0]?.modo, interaction.guild)).filter(Boolean)
      ], `Ranks atualizados no evento ${evento.nome}`);
    }
  }
}

async function onSelecionarRanksEvento(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) return interaction.reply({ content: 'Sem permissão.', flags: 64 });
  const match = interaction.customId.match(/^select_camp_editar_ranks_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID do evento inválido.', flags: 64 });
  try {
    const { evento } = await obterEventoEditavelPorEvento(match[1]);
    const ranks = interaction.values;
    const alteracao = evento.ranksSelecionados.length !== ranks.length
      || evento.ranksSelecionados.some((rank) => !ranks.includes(rank));
    if (alteracao) {
      edicoesRanksPendentes.set(`${interaction.user.id}:${evento._id}`, ranks);
      const modal = new ModalBuilder()
        .setCustomId(`modal_camp_aviso_ranks_${evento._id}`)
        .setTitle('Aviso obrigatório aos ranks removidos');
      const input = new TextInputBuilder()
        .setCustomId('aviso_ranks')
        .setLabel('Explique a mudança e a exclusão')
        .setStyle(TextInputStyle.Paragraph)
        .setMinLength(10)
        .setMaxLength(1000)
        .setRequired(true);
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      return interaction.showModal(modal);
    }
    await interaction.deferUpdate();
    await aplicarSelecaoRanksEvento(interaction, evento._id, ranks, null);
    return interaction.editReply({ content: 'Ranks do evento atualizados. Os registros dos ranks removidos foram preservados.', components: [] });
  } catch (error) {
    if (!interaction.deferred && !interaction.replied) return interaction.reply({ content: error.message, flags: 64 });
    return interaction.editReply({ content: error.message, components: [] });
  }
}

async function onSubmitAvisoRanks(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) return interaction.reply({ content: 'Sem permissão.', flags: 64 });
  const match = interaction.customId.match(/^modal_camp_aviso_ranks_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID do evento inválido.', flags: 64 });
  const key = `${interaction.user.id}:${match[1]}`;
  const ranks = edicoesRanksPendentes.get(key);
  edicoesRanksPendentes.delete(key);
  if (!ranks) return interaction.reply({ content: 'A seleção de ranks expirou. Abra a edição novamente.', flags: 64 });
  try {
    const aviso = textoCampo(interaction, 'aviso_ranks');
    if (aviso.length < 10) throw new Error('O aviso precisa ter pelo menos 10 caracteres.');
    const campeonato = await Campeonato.findOne({ eventoId: match[1], arquivado: { $ne: true } }).lean();
    if (!campeonato) throw new Error('Nenhum campeonato ativo foi encontrado para este evento.');
    await obterEventoEditavel(campeonato._id);
    await aplicarSelecaoRanksEvento(interaction, match[1], ranks, aviso);
    return interaction.reply({ content: 'Ranks atualizados. O aviso foi enviado aos canais de avisos; os canais de inscrição e partidas dos ranks removidos foram excluídos e os dados históricos foram preservados.', flags: 64 });
  } catch (error) {
    console.error('[campeonato.edicao] falha ao atualizar ranks:', error);
    return interaction.reply({ content: `Não foi possível concluir a edição dos ranks: ${error.message}`, flags: 64 });
  }
}

async function onEscolherFormato(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const match = interaction.customId.match(/^btn_camp_formato_([\w-]+)_([a-f0-9]{24})$/);
  if (!match) return;
  const [, formato, campeonatoId] = match;
  await definirFormato(campeonatoId, formato);
  return interaction.update({
    content: 'Formato definido como ' + formato + '.',
    embeds: [],
    components: []
  });
}

async function onDefinirFormato(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const match = interaction.customId.match(/^btn_(?:camp_)?definir_formato_([a-f0-9]{24})$/);
  if (!match) return interaction.update({ content: 'ID inválido.', embeds: [], components: [] });
  const campeonatoId = match[1];
  
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato) {
    return interaction.update({ content: 'Campeonato não encontrado.', embeds: [], components: [] });
  }
  
  const times = await Time.find({ campeonatoId }).lean();
  const numTimes = times.length;
  
  const modo = campeonato.modo || '3v3';
  const intervalo = campeonato.intervaloPartidasMin || 20;

  const formatos = [
    { value: 'single', label: 'Eliminatória Simples', emoji: '🏆' },
    { value: 'double', label: 'Eliminatória Dupla', emoji: '🔁' },
    { value: 'grupos-mata-mata', label: 'Grupos + Mata-mata', emoji: '👥' },
    { value: 'round-robin', label: 'Round Robin (Todos vs Todos)', emoji: '🔄' }
  ];

  const previewLines = [];
  for (const f of formatos) {
    const estimativa = await estimativaCampeonato({ ...campeonato, modalidade: f.value }, numTimes);
    const desc = estimativa.valido
      ? `${estimativa.totalPartidas} partidas • ~${formatarDuracao(estimativa.duracaoMin)}${estimativa.nivel === 'trava' ? ' 🔴 acima de 4h' : estimativa.nivel === 'aviso' ? ' 🟡 acima de 3h' : ''}`
      : `exige no mínimo ${estimativa.minimoTimes} times`;
    previewLines.push(`${f.emoji} **${f.label}**: ${desc}`);
  }
  
  const select = new StringSelectMenuBuilder()
    .setCustomId('select_definir_formato_' + campeonatoId)
    .setPlaceholder('Escolha o formato — veja preview abaixo')
    .addOptions(formatos.map(f => ({
      label: f.label,
      value: f.value,
      description: previewLines.find(l => l.includes(f.label))?.split('• ')[1] || ''
    })));
  
  const embed = {
    title: '📋 Definir Formato do Campeonato',
    description: `**${campeonato.nome}** — ${numTimes} time(s) • Modo: ${modo} • Intervalo: ${intervalo}min\n\n**Preview de duração:**\n${previewLines.join('\n')}`,
    color: 0xFF6B00,
    footer: { text: 'Estimativa com intervalo entre rodadas e margem de 15min • padrão até 3h, máximo 4h com confirmação' }
  };
  
  return interaction.update({
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(select)]
  });
}

async function onDefinirFormatoSelect(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const match = interaction.customId.match(/^select_definir_formato_([a-f0-9]{24})$/);
  if (!match) return;
  const [, campeonatoId] = match;
  const formato = interaction.values[0];
  
  await definirFormato(campeonatoId, formato);
  
  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato) {
    return interaction.update({ content: 'Campeonato não encontrado.', embeds: [], components: [] });
  }
  
  // Rebuild gestão buttons with updated state
  const rowFormato = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
     .setCustomId(`select_definir_formato_${campeonato._id}`)
     .setPlaceholder(`Formato atual: ${formato}`)
     .addOptions([
        { label: 'Eliminatória Simples', value: 'single', default: formato==='single' },
        { label: 'Eliminatória Dupla', value: 'double', default: formato==='double' },
        { label: 'Round Robin', value: 'round-robin', default: formato==='round-robin' },
        { label: 'Grupos + Mata-mata', value: 'grupos-mata-mata', default: formato==='grupos-mata-mata' }
      ])
  );
  
  // Check if bracket exists and no matches decided
  const partidas = await Partida.find({ campeonatoId, status: { $in: ['FINALIZADA', 'WO'] } }).lean();
  const bracketExiste = await Partida.findOne({ campeonatoId }).lean();
  const podeMudarFormato = !partidas.length && bracketExiste;
  
  const rowAcoes = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_camp_gerar_bracket_${campeonato._id}`)
      .setLabel('🎯 Gerar Bracket')
      .setStyle(ButtonStyle.Success)
      .setDisabled(campeonato.status !== 'INSCRICOES_FECHADAS' || !campeonato.modalidade),
    new ButtonBuilder()
      .setCustomId(`btn_encerrar_inscricoes_${campeonato._id}`)
      .setLabel(campeonato.status === 'INSCRICOES_FECHADAS' ? '🔓 Reabrir Inscrições' : '🔒 Encerrar Inscrições')
      .setStyle(campeonato.status === 'INSCRICOES_FECHADAS' ? ButtonStyle.Primary : ButtonStyle.Danger)
      .setDisabled(campeonato.baseadoEmInscricoes !== true),
    new ButtonBuilder()
      .setCustomId(`btn_gerenciar_participantes_${campeonato._id}`)
      .setLabel('👥 Gerenciar Participantes')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(campeonato.status === 'CANCELADO')
  );
  
  // Add warning if format change would require bracket regeneration
  let content = `✅ Formato definido: **${formato.toUpperCase()}** para **${campeonato.nome}**.`;
  if (bracketExiste && podeMudarFormato) {
    content += '\n⚠️ Formato alterado — gere o bracket novamente para aplicar.';
  } else if (partidas.length > 0) {
    content += '\n🔒 Partidas já decididas — formato travado até reset.';
  }
  
  return interaction.update({
    content,
    embeds: [],
    components: [rowFormato, rowAcoes]
  });
}

async function onBotaoGerarBracket(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps pode gerar bracket.', flags: 64 });
  }
  // Support both old and new customId patterns
  let match = interaction.customId.match(/^btn_camp_gerar_bracket_([a-f0-9]{24})$/);
  if (!match) match = interaction.customId.match(/^btn_gerar_bracket_([a-f0-9]{24})$/);
  if (!match) {
    const canalCamp = await findCampeonatoPorCanal(interaction.channelId);
    if (canalCamp) match = [null, canalCamp._id];
  }
  if (!match) {
    return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  }
  const campeonatoId = match[1];

  const campeonato = await Campeonato.findById(campeonatoId).lean();
  if (!campeonato) {
    return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  }

  const existing = await Partida.findOne({ campeonatoId }).lean();
  if (existing) {
    if (existing.bracketMeta?.canalFase) {
      return interaction.reply({
        content: '⚠️ A chave já foi gerada. Você pode tentar novamente para concluir ou atualizar a publicação das partidas.',
        components: toActionRows([{
          type: 2,
          style: 3,
          label: 'Continuar publicação',
          custom_id: `btn_confirmar_gerar_bracket_${campeonatoId}`
        }]),
        flags: 64
      });
    }
    return interaction.reply({ 
      content: '⚠️ Já existem partidas neste campeonato. Use o painel de gestão para limpar antes de gerar outra chave.',
      flags: 64 
    });
  }

  // Generate preview
  await interaction.deferReply({ flags: 64 });
  try {
    const { previewBracket } = require('./services/bracket');
    const preview = await previewBracket(campeonatoId);

    // Build preview embed with match list
    const lines = preview.partidas.map(p => {
      const horario = `<t:${Math.floor(p.estimatedStartAt.getTime() / 1000)}:t>`;
      return `${p.index}. ${p.fase} — **${p.timeA}** vs **${p.timeB}** — ${horario}`;
    }).join('\n');

    const embed = {
      title: `🎯 Preview do Bracket — ${campeonato.nome}`,
      description: `**Formato:** ${preview.formato} | **Modo:** ${preview.modo} | **Intervalo:** ${preview.intervalo}min\n` +
        `**${preview.totalPartidas} partidas previstas**${preview.partidasExibidas < preview.totalPartidas ? ` — exibindo ${preview.partidasExibidas} nesta prévia` : ''}\n\n${lines}` +
        (preview.formato === 'grupos-mata-mata' ? '\n\nA fase mata-mata será criada automaticamente após a classificação dos grupos.'
          : preview.formato === 'double' ? '\n\nPode haver uma partida extra de reset se o campeão dos losers vencer a grande final.' : ''),
      color: 0xFF6B00,
      ...(preview.canvas ? { image: { attachment: `bracket-${campeonato.rank}.png` } } : {}),
      footer: { text: 'Confira os pareamentos e horários antes de confirmar.' }
    };

    const buttons = [
      { type: 2, style: 3, label: '✅ Confirmar e Criar Fases', emoji: { name: '✅' }, custom_id: `btn_confirmar_gerar_bracket_${campeonatoId}` },
      { type: 2, style: 4, label: '❌ Cancelar', emoji: { name: '❌' }, custom_id: `btn_cancelar_gerar_bracket_${campeonatoId}` }
    ];

    return interaction.editReply({
      embeds: [embed],
      components: toActionRows([buttons])
    });
  } catch (error) {
    if (error instanceof BracketError) {
      return safeReply(interaction, { content: error.message });
    }
    console.error('[previewBracket] erro:', error);
    return safeReply(interaction, { content: 'Erro ao gerar preview do bracket.' });
  }
}

async function onConfirmarGerarBracket(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Sem permissao.', flags: 64 });
  }
  const match = interaction.customId.match(/^btn_confirmar_gerar_bracket_([a-f0-9]{24})$/);
  if (!match) return safeReply(interaction, { content: 'ID inválido.', flags: 64 });
  const campeonatoId = match[1];

  await interaction.deferUpdate();
  try {
    let campeonato = await Campeonato.findById(campeonatoId).lean();
    if (!campeonato) {
      return interaction.editReply({ content: 'Campeonato não encontrado.', embeds: [], components: [] });
    }
    const formato = obterFormatoCampeonato(campeonato);
    let partidasExistentes = await Partida.find({ campeonatoId }).lean();
    const totalTimes = await Time.countDocuments({ campeonatoId });
    await criarCanaisFases(interaction.guild, campeonato, formato, totalTimes, partidasExistentes);
    campeonato = await Campeonato.findById(campeonatoId).lean();
    if (!partidasExistentes.length) {
      await gerarBracket(campeonatoId);
      partidasExistentes = await Partida.find({ campeonatoId }).lean();
    } else if (partidasExistentes.some((partida) => !partida.bracketMeta?.canalFase)) {
      throw new BracketError('Já existem partidas antigas neste campeonato. Limpe-as antes de criar canais de fase.', 'BRACKET_JA_EXISTE');
    }

    for (const partida of partidasExistentes) {
      await publicarPartidaDiscord(partida._id, interaction.client);
    }

    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
      acao: 'gerar_partidas', alvoTipo: 'campeonato', alvoId: campeonatoId,
      detalhes: `${partidasExistentes.length} partida(s), ${totalTimes} time(s)`
    });
    const canaisFases = fasesDoFormato(formato, totalTimes, partidasExistentes)
      .map((fase) => `<#${campeonato.canais?.fases?.[fase.key]}>`)
      .join(', ');
    return interaction.editReply({
      content: `✅ Chave criada e partidas publicadas em ${canaisFases}. ${partidasExistentes.length} partidas criadas.`,
      embeds: [],
      components: [],
      files: []
    });
  } catch (error) {
    if (error instanceof BracketError) {
      return interaction.editReply({ content: error.message, embeds: [], components: [] });
    }
    console.error('[confirmarGerarBracket] erro:', error);
    return interaction.editReply({
      content: `Não foi possível criar ou publicar as fases: ${error.message || 'erro desconhecido'}.`,
      embeds: [],
      components: []
    });
  }
}

async function onCancelarGerarBracket(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Sem permissao.', flags: 64 });
  }
  return interaction.update({ content: 'Geração de bracket cancelada.', embeds: [], components: [] });
}

async function onBotaoCheckIn(interaction) {
  const partidaId = interaction.customId.replace('btn_camp_checkin_', '');
  const partida = await Partida.findById(partidaId);
  if (!partida) {
    return interaction.reply({ content: 'Partida nao encontrada.', flags: 64 });
  }
  await interaction.deferReply({ flags: 64 });
  try {
    const membro = interaction.guild?.members?.cache?.get(interaction.user.id);
    const ehOrganizador = temPermissaoOrganizador(membro);
    const timesPartida = await Time.find({ _id: { $in: [partida.timeA, partida.timeB] } });
    const meuTime = timesPartida.find((time) => (time.jogadores || []).some((j) => String(j.userId) === String(interaction.user.id)));
    if (!meuTime) {
      return interaction.editReply({
        content: ehOrganizador
          ? 'Organizador confirma por lado no painel (torre de controle → Check-in manual), sem assumir time A.'
          : 'Você não é membro de nenhum time nesta partida.',
        embeds: [], components: []
      });
    }
    const campeonato = await Campeonato.findById(partida.campeonatoId).lean();
    const jogadoresPorTime = Number(campeonato?.maxJogadoresPorTime) || 1;
    if (jogadoresPorTime > 1 && String(meuTime.capitaoId) !== String(interaction.user.id)) {
      return interaction.editReply({ content: 'Em 2x2+, só o capitão confirma o check-in pelo time inteiro.', embeds: [], components: [] });
    }
    await registrarCheckIn(partidaId, meuTime._id, interaction.user.id, false, { modo: 'CAPITAO' });
    const partidaAtualizada = await Partida.findById(partidaId);
    const timeA = await Time.findById(partidaAtualizada.timeA);
    const timeB = await Time.findById(partidaAtualizada.timeB);
    const painel = embedPainelPartida({ partida: partidaAtualizada, timeA, timeB });
    return interaction.editReply({ embeds: painel.embeds, components: toActionRows(painel.components) });
  } catch (error) {
    if (error instanceof CheckinError) {
      return interaction.editReply({ content: error.message, embeds: [], components: [] });
    }
    console.error('[campeonato.checkin] erro:', error);
    return interaction.editReply({ content: 'Erro no check-in.', embeds: [], components: [] });
  }
}

async function onBotaoAdversarioFaltou(interaction) {
  const partidaId = interaction.customId.replace('btn_camp_adversario_faltou_', '');
  const partida = await Partida.findById(partidaId);
  const membro = interaction.guild?.members?.cache?.get(interaction.user.id);
  if (!partida) {
    return interaction.reply({ content: 'Apenas o capitão de um time desta partida pode solicitar W.O.', flags: 64 });
  }
  const time = partida && await Time.findOne({ campeonatoId: partida.campeonatoId, $or: [{ capitaoId: interaction.user.id }, { 'jogadores.userId': interaction.user.id }] });
  if (!partida || !time || (String(partida.timeA) !== String(time._id) && String(partida.timeB) !== String(time._id))) {
    if (!temPermissaoOrganizador(membro)) {
      return interaction.reply({ content: 'Apenas o capitão de um time desta partida pode solicitar W.O.', flags: 64 });
    }
  }
  const chave = `${interaction.user.id}:${partidaId}`;
  wosPendentes.set(chave, { partidaId, timeId: time ? time._id : null });
  return interaction.reply({
    content: '⚠️ Confirme que o adversário não compareceu. O W.O. será registrado para o seu time.',
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`btn_confirmar_wo_${partidaId}`).setLabel('Confirmar W.O.').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`btn_negar_wo_${partidaId}`).setLabel('Negar').setStyle(ButtonStyle.Secondary)
    )],
    flags: 64
  });
}

async function onConfirmarWO(interaction) {
  const partidaId = interaction.customId.replace('btn_confirmar_wo_', '');
  const chave = `${interaction.user.id}:${partidaId}`;
  const pendente = wosPendentes.get(chave);
  if (!pendente) return interaction.reply({ content: 'Solicitação de W.O. expirada.', flags: 64 });
  try {
    const membro = interaction.guild?.members?.cache?.get(interaction.user.id);
    const ehOrganizador = temPermissaoOrganizador(membro);
    let timeVencedorId = pendente.timeId;
    if (ehOrganizador && !timeVencedorId) {
      const partida = await Partida.findById(partidaId);
      timeVencedorId = partida?.timeA || null;
    }
    if (!timeVencedorId) {
      return interaction.update({ content: ehOrganizador
        ? 'Organizador decide o lado no painel (torre de controle → Revisar W.O.), sem assumir time A.'
        : 'Não foi possível determinar o time vencedor.', components: [] });
    }
    const partidaWO = await Partida.findById(partidaId).lean();
    const [campWO, timeAWO, timeBWO] = await Promise.all([
      Campeonato.findById(partidaWO.campeonatoId).lean(),
      Time.findById(partidaWO.timeA).lean(),
      Time.findById(partidaWO.timeB).lean()
    ]);
    const decisaoWO = decidirCheckInVencido({ campeonato: campWO, partida: partidaWO, timeA: timeAWO, timeB: timeBWO });
    if (decisaoWO.acao === 'aguardando') {
      return interaction.update({ content: 'A janela de check-in ainda está aberta; W.O. só após a tolerância.', components: [] });
    }
    if (decisaoWO.acao !== 'wo_automatico' && !ehOrganizador) {
      return interaction.update({ content: `Este caso vai para revisão do organizador: ${decisaoWO.motivo}`, components: [] });
    }
    await registrarWO({ partidaId, timeVencedorId, motivo: decisaoWO.motivo || 'Adversário não compareceu', declaranteId: interaction.user.id, juiz: ehOrganizador });
    if (ehOrganizador) {
      await registrarAuditoria({
        guildId: interaction.guildId, campeonatoId: partidaWO.campeonatoId, atorId: interaction.user.id,
        acao: 'registrar_wo', alvoTipo: 'partida', alvoId: partidaId,
        detalhes: `${timeAWO?.nome || 'Time A'} x ${timeBWO?.nome || 'Time B'}`
      });
    }
    wosPendentes.delete(chave);
    return interaction.update({ content: '✅ W.O. registrado para o seu time.', components: [] });
  } catch (error) {
    if (error instanceof CheckinError) return interaction.update({ content: error.message, components: [] });
    throw error;
  }
}

async function onNegarWO(interaction) {
  const partidaId = interaction.customId.replace('btn_negar_wo_', '');
  wosPendentes.delete(`${interaction.user.id}:${partidaId}`);
  return interaction.update({ content: 'Solicitação de W.O. cancelada.', components: [] });
}

async function onBotaoEnviarPlacar(interaction) {
  const partidaId = interaction.customId.replace('btn_camp_enviar_placar_', '');
  const partida = await Partida.findById(partidaId);
  if (!partida) {
    return interaction.reply({ content: 'Partida nao encontrada.', flags: 64 });
  }
  const membro = interaction.guild?.members?.cache?.get(interaction.user.id);
  const ehOrganizador = temPermissaoOrganizador(membro);
  const todos = await Time.find({});
  const meuTime = todos.find((t) => (t.jogadores || []).some((j) => String(j.userId) === String(interaction.user.id)));
  if (!meuTime && !ehOrganizador) {
    return interaction.reply({ content: 'Voce nao e membro de nenhum time.', flags: 64 });
  }
  if (!ehOrganizador) {
    const ehTimeA = String(partida.timeA) === String(meuTime._id);
    const ehTimeB = String(partida.timeB) === String(meuTime._id);
    if (!ehTimeA && !ehTimeB) {
      return interaction.reply({ content: 'Seu time nao esta nesta partida.', flags: 64 });
    }
  }
  const duelos = partida.duelos || [];
  if (duelos.length > 0) {
    const opcoes = duelos.map((d, idx) => {
      const idsA = (d.duplaA || []).join(', ');
      const idsB = (d.duplaB || []).join(', ');
      return {
        label: 'Dupla ' + (idx + 1),
        value: String(idx),
        description: 'A: ' + idsA + ' | B: ' + idsB
      };
    });
    const select = new StringSelectMenuBuilder()
      .setCustomId('modal_camp_placar_dupla_' + partidaId)
      .setPlaceholder('Selecione a dupla para enviar placar')
      .addOptions(opcoes);
    return interaction.update({
      content: 'Selecione qual dupla voce quer enviar placar:',
      embeds: [],
      components: [new ActionRowBuilder().addComponents(select)]
    });
  }
  const modal = new ModalBuilder()
    .setCustomId('modal_camp_placar_' + partidaId)
    .setTitle('Enviar Placar');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('placar_texto')
        .setLabel('Placar (ex: 2x1)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('2x1')
        .setRequired(true)
    )
  );
  return interaction.showModal(modal);
}

async function onSelectDueloPlacar(interaction) {
  const match = interaction.customId.match(/^modal_camp_placar_dupla_([a-f0-9]{24})$/);
  if (!match) return;
  const partidaId = match[1];
  const dueloIndex = Number(interaction.values[0]);
  const modal = new ModalBuilder()
    .setCustomId('modal_camp_placar_dupla_submit_' + partidaId + '_' + dueloIndex)
    .setTitle('Enviar Placar - Dupla ' + (dueloIndex + 1));
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('placar_texto')
        .setLabel('Placar (ex: 2x1)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('2x1')
        .setRequired(true)
    )
  );
  return interaction.showModal(modal);
}

async function onSubmitEnviarPlacar(interaction) {
  const match = interaction.customId.match(/^modal_camp_placar_(?:dupla_submit_)?([a-f0-9]{24})(?:_(\d+))?$/);
  if (!match) return;
  const partidaId = match[1];
  const dueloIndex = match[2] ? Number(match[2]) : null;
  const placar = interaction.fields.getTextInputValue('placar_texto');
  if (!placarEhValido(placar)) {
    return interaction.reply({ content: 'Formato de placar invalido. Use "2x1", "3x0" etc.', flags: 64 });
  }
  await interaction.deferReply({ flags: 64 });
  try {
    const partida = await Partida.findById(partidaId);
    if (!partida) return interaction.editReply({ content: 'Partida não encontrada.' });
    const membro = interaction.guild?.members?.cache?.get(interaction.user.id);
    const ehOrganizador = temPermissaoOrganizador(membro);
    const todos = await Time.find({});
    const meuTime = todos.find((t) => (t.jogadores || []).some((j) => String(j.userId) === String(interaction.user.id)));
    if (!meuTime && !ehOrganizador) {
      return interaction.editReply({ content: 'Voce nao e membro de nenhum time.' });
    }
    const timeId = meuTime ? meuTime._id : (ehOrganizador ? partida.timeA : null);
    if (!timeId) {
      return interaction.editReply({ content: 'Não foi possível determinar o time.' });
    }
    const resultado = await enviarPlacar({
      partidaId,
      timeId,
      userId: interaction.user.id,
      placar,
      dueloIndex,
      ehOrganizador
    });
    const partidaAtualizada = await Partida.findById(partidaId);
    const timeA = await Time.findById(partidaAtualizada.timeA);
    const timeB = await Time.findById(partidaAtualizada.timeB);
    const placarEmbed = embedPlacarEnviado({ partida: partidaAtualizada, lado: resultado.lado, placar: resultado.placar, dueloIndex: resultado.dueloIndex });
    return interaction.editReply({ embeds: placarEmbed.embeds, components: toActionRows(placarEmbed.components) });
  } catch (error) {
    if (error instanceof PlacarError) {
      return interaction.editReply({ content: error.message });
    }
    console.error('[campeonato.placar] erro:', error);
    return interaction.editReply({ content: 'Erro ao enviar placar.' });
  }
}

async function onBotaoValidarPlacar(interaction) {
  const partidaId = interaction.customId.replace('btn_camp_validar_placar_', '');
  await interaction.deferReply({ flags: 64 });
  try {
    const partida = await Partida.findById(partidaId);
    if (!partida) return interaction.editReply({ content: 'Partida não encontrada.' });
    const membro = interaction.guild?.members?.cache?.get(interaction.user.id);
    const ehOrganizador = temPermissaoOrganizador(membro);
    const todos = await Time.find({});
    const meuTime = todos.find((t) => (t.jogadores || []).some((j) => String(j.userId) === String(interaction.user.id)));
    if (!meuTime && !ehOrganizador) {
      return interaction.editReply({ content: 'Voce nao e capitão.' });
    }
    const timeId = meuTime ? meuTime._id : (ehOrganizador ? partida.timeA : null);
    if (!timeId) {
      return interaction.editReply({ content: 'Não foi possível determinar o time.' });
    }
    const r = await validarPlacar({ partidaId, userId: interaction.user.id, timeId, aceito: true, ehOrganizador });
    return interaction.editReply({ content: 'Validacao registrada. Status: ' + r.status, embeds: [], components: [] });
  } catch (error) {
    if (error instanceof PlacarError) {
      return interaction.editReply({ content: error.message });
    }
    console.error('[campeonato.validar] erro:', error);
    return interaction.editReply({ content: 'Erro ao validar.' });
  }
}

async function onBotaoContestarPlacar(interaction) {
  const partidaId = interaction.customId.replace('btn_camp_contestar_placar_', '');
  await interaction.deferReply({ flags: 64 });
  try {
    const partida = await Partida.findById(partidaId);
    if (!partida) return interaction.editReply({ content: 'Partida não encontrada.' });
    const membro = interaction.guild?.members?.cache?.get(interaction.user.id);
    const ehOrganizador = temPermissaoOrganizador(membro);
    const todos = await Time.find({});
    const meuTime = todos.find((t) => (t.jogadores || []).some((j) => String(j.userId) === String(interaction.user.id)));
    if (!meuTime && !ehOrganizador) {
      return interaction.editReply({ content: 'Voce nao e capitão.' });
    }
    const timeId = meuTime ? meuTime._id : (ehOrganizador ? partida.timeA : null);
    if (!timeId) {
      return interaction.editReply({ content: 'Não foi possível determinar o time.' });
    }
    const r = await validarPlacar({ partidaId, userId: interaction.user.id, timeId, aceito: false, ehOrganizador });
    return interaction.editReply(embedDisputaOrganizador({
      partida,
      placarA: partida.placarEnviado?.timeA?.placar,
      placarB: partida.placarEnviado?.timeB?.placar
    }));
  } catch (error) {
    if (error instanceof PlacarError) {
      return interaction.editReply({ content: error.message });
    }
    console.error('[campeonato.contestar] erro:', error);
    return interaction.editReply({ content: 'Erro ao contestar.' });
  }
}

async function onBotaoVerClassificacao(interaction) {
  const campeonato = await findCampeonatoPorCanal(interaction.channelId);
  if (!campeonato) {
    return interaction.reply({ content: 'Campeonato nao encontrado.', flags: 64 });
  }
  await interaction.deferReply({ flags: 64 });
  const r = await calcularClassificacao(campeonato._id);
  return interaction.editReply(embedClassificacao(r));
}

async function onBotaoVerBracket(interaction) {
  const match = interaction.customId.match(/^btn_camp_ver_bracket_([a-f0-9]{24})$/);
  const campeonato = match
    ? await Campeonato.findById(match[1]).lean()
    : await findCampeonatoPorCanal(interaction.channelId);
  if (!campeonato) {
    return interaction.reply({ content: 'Campeonato não encontrado.', flags: 64 });
  }
  await interaction.deferReply({ flags: 64 });
  const partidas = await Partida.find({ campeonatoId: campeonato._id })
    .sort({ rodada: 1, criadoEm: 1 })
    .lean();
  const timesIds = partidas.flatMap((p) => [p.timeA, p.timeB]).filter(Boolean);
  const times = await Time.find({ _id: { $in: timesIds } }).lean();
  const timesMap = new Map(times.map((time) => [String(time._id), time]));
  const titulosFase = {
    groups: 'Fase de grupos',
    classificatorias: 'Classificatórias',
    winners: 'Winners',
    losers: 'Losers',
    'round-robin': 'Round robin',
    quartas: 'Quartas de final',
    semis: 'Semifinais',
    final: 'Final',
    'mata-mata': 'Mata-mata'
  };
  const ordemFases = ['groups', 'classificatorias', 'winners', 'losers', 'round-robin', 'quartas', 'semis', 'final', 'mata-mata'];
  const grupos = new Map();
  for (const partida of partidas) {
    const fase = partida.bracketMeta?.canalFase || 'mata-mata';
    if (!grupos.has(fase)) grupos.set(fase, []);
    grupos.get(fase).push(partida);
  }
  const secoes = [...grupos.entries()]
    .sort(([faseA], [faseB]) => ordemFases.indexOf(faseA) - ordemFases.indexOf(faseB))
    .map(([fase, itens]) => {
      const partidasTexto = itens.map((partida) => {
        const timeA = timesMap.get(String(partida.timeA))?.nome || 'A definir';
        const timeB = timesMap.get(String(partida.timeB))?.nome || 'A definir';
        const status = partida.status === 'FINALIZADA' || partida.status === 'WO'
          ? `✅ ${partida.vencedorId ? `Vencedor: ${timesMap.get(String(partida.vencedorId))?.nome || 'definido'}` : 'Finalizada'}`
          : partida.status === 'AGUARDANDO_PLACAR' ? '🔴 Ao vivo' : '❳ Aguardando';
        return `• R${partida.rodada} · **${timeA}** vs **${timeB}** · ${status}`;
      });
      return `**${titulosFase[fase] || fase}**\n${partidasTexto.join('\n')}`;
    });
  const description = secoes.join('\n\n').slice(0, 4000) || 'As partidas ainda não foram geradas.';
  return interaction.editReply({
    embeds: [{
      title: `📊 Bracket · ${campeonato.nome}`,
      description,
      color: 0x5865F2
    }]
  });
}

async function onBotaoFinalizar(interaction) {
  const match = interaction.customId.match(/^btn_camp_finalizar_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID inválido.', flags: 64 });
  const cid = match[1];
  
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  
  await interaction.deferReply({ flags: 64 });
  try {
    const camp = await Campeonato.findById(cid);
    if (!camp) return interaction.editReply({ content: 'Campeonato não encontrado.' });
    const r = await finalizarCampeonato({ campeonatoId: cid });
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId: cid, atorId: interaction.user.id,
      acao: 'finalizar_campeonato', alvoTipo: 'campeonato', alvoId: cid,
      detalhes: r.vencedor?.nome ? `campeão ${r.vencedor.nome}` : null
    });
    await notificarCampeao({
      campeonatoId: cid,
      vencedor: { capitaoId: r.vencedor.id, nome: r.vencedor.nome },
      podio: r.podio
    }).catch(() => null);
    if (camp.canals?.geral) {
      await anunciarNoCanal({
        channelId: camp.canals.geral,
        payload: embedCampeaoDefinido({ vencedor: r.vencedor, podio: r.podio })
      }).catch(() => null);
    }
    return interaction.editReply(embedCampeaoDefinido({ vencedor: r.vencedor, podio: r.podio }));
  } catch (error) {
    if (error instanceof FinalizacaoError) return interaction.editReply({ content: error.message });
    console.error('[campeonato.finalizar] erro:', error);
    return interaction.editReply({ content: 'Erro ao finalizar.' });
  }
}

async function onBotaoCancelar(interaction) {
  const match = interaction.customId.match(/^btn_camp_cancelar_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID inválido.', flags: 64 });
  const cid = match[1];
  
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  
  // Show modal to get reason
  const modal = new ModalBuilder()
    .setCustomId('modal_cancelar_campeonato_' + cid)
    .setTitle('Cancelar Campeonato');
  modal.addComponents(
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('motivo_cancelamento')
        .setLabel('Motivo do cancelamento (opcional)')
        .setStyle(TextInputStyle.Paragraph)
        .setMaxLength(500)
        .setRequired(false)
    )
  );
  return interaction.showModal(modal);
}

async function onSubmitCancelarCampeonato(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Sem permissao.', flags: 64 });
  }
  const match = interaction.customId.match(/^modal_cancelar_campeonato_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID inválido.', flags: 64 });
  const cid = match[1];
  const motivo = interaction.fields.getTextInputValue('motivo_cancelamento')?.trim() || 'Cancelado por organizador.';
  
  await interaction.deferReply({ flags: 64 });
  try {
    await cancelarCampeonato({ campeonatoId: cid, executadoPor: interaction.user.id });
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId: cid, atorId: interaction.user.id,
      acao: 'cancelar_campeonato', alvoTipo: 'campeonato', alvoId: cid, detalhes: motivo
    });
    return interaction.editReply(embedCancelamentoConfirmado({ motivo }));
  } catch (error) {
    if (error instanceof AdminError) return interaction.editReply({ content: error.message });
    console.error('[campeonato.cancelar] erro:', error);
    return interaction.editReply({ content: 'Erro ao cancelar.' });
  }
}

async function onBotaoReabrir(interaction) {
  const match = interaction.customId.match(/^btn_camp_reabrir_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID inválido.', flags: 64 });
  const cid = match[1];
  
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  
  await interaction.deferReply({ flags: 64 });
  try {
    await reabrirCampeonato({ campeonatoId: cid, executadoPor: interaction.user.id });
    await registrarAuditoria({
      guildId: interaction.guildId, campeonatoId: cid, atorId: interaction.user.id,
      acao: 'reabrir_campeonato', alvoTipo: 'campeonato', alvoId: cid
    });
    return interaction.editReply(embedReaberturaConfirmada());
  } catch (error) {
    if (error instanceof AdminError) return interaction.editReply({ content: error.message });
    console.error('[campeonato.reabrir] erro:', error);
    return interaction.editReply({ content: 'Erro ao reabrir.' });
  }
}

async function onExcluirCampeonatoPanel(interaction) {
  const match = interaction.customId.match(/^btn_camp_excluir_campeonato_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID inválido.', flags: 64 });
  const cid = match[1];
  if (!ehAdministrador(interaction.member)) {
    return interaction.reply({ content: 'Exclusão definitiva é ferramenta de administrador. Use 📦 Arquivar no painel do organizador — é reversível e preserva o histórico.', flags: 64 });
  }
  return interaction.reply({
    content: '⚠️ Tem certeza que deseja excluir este campeonato? Esta ação é definitiva e remove canais, partidas e inscrições.',
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`btn_confirmar_excluir_campeonato_${cid}`).setLabel('Excluir definitivamente').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`btn_cancelar_excluir_campeonato_${cid}`).setLabel('Cancelar').setStyle(ButtonStyle.Secondary)
    )],
    flags: 64
  });
}

async function onConfirmarExcluirCampeonatoPanel(interaction) {
  const match = interaction.customId.match(/^btn_confirmar_excluir_campeonato_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID inválido.', flags: 64 });
  const cid = match[1];
  if (!ehAdministrador(interaction.member)) {
    return interaction.reply({ content: 'Exclusão definitiva é ferramenta de administrador.', flags: 64 });
  }
  await interaction.deferUpdate();
  try {
    await excluirCampeonato({ campeonatoId: cid, guild: interaction.guild, executadoPor: interaction.user.id });
    return interaction.editReply({ content: '✅ Campeonato excluído com sucesso.', components: [] });
  } catch (error) {
    if (error instanceof AdminError) return interaction.editReply({ content: error.message });
    console.error('[campeonato.excluir] erro:', error);
    return interaction.editReply({ content: 'Erro ao excluir campeonato.' });
  }
}

async function onCancelarExcluirCampeonatoPanel(interaction) {
  const match = interaction.customId.match(/^btn_cancelar_excluir_campeonato_([a-f0-9]{24})$/);
  if (!match) return interaction.reply({ content: 'ID inválido.', flags: 64 });
  return interaction.update({ content: 'Exclusão cancelada.', components: [] });
}

async function onSubmitDesclassificar(interaction) {
  const tid = interaction.customId.replace('modal_camp_desclassificar_', '');
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  await interaction.deferReply({ flags: 64 });
  const motivo = interaction.fields.getTextInputValue('motivo') || null;
  try {
    const r = await desclassificarTime({ timeId: tid, motivo, executadoPor: interaction.user.id });
    const time = await Time.findById(tid).lean();
    return interaction.editReply(embedTimeDesclassificado({ time, partidasAnuladas: r.partidasAnuladas }));
  } catch (error) {
    if (error instanceof AdminError) return interaction.editReply({ content: error.message });
    return interaction.editReply({ content: 'Erro ao desclassificar.' });
  }
}

async function onCancelarCriarEvento(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  selecaoRanks.delete(`camp:selecao:${interaction.user.id}`);
  return interaction.update({ content: 'Criacao cancelada.', embeds: [], components: [] });
}

async function atualizarPainelOrganizador(interaction, campeonato, secao, payload) {
  await interaction.deferUpdate();
  let messageId = campeonato.painelOrganizador?.mensagens?.[secao]
    || campeonato.painelOrganizador?.dinamicaMessageId;
  let mensagem = messageId
    ? await interaction.channel.messages.fetch(messageId).catch(() => null)
    : null;

  if (!mensagem) {
    mensagem = await interaction.channel.send(payload);
    await Campeonato.updateOne(
      { _id: campeonato._id },
      { $set: {
        [`painelOrganizador.mensagens.${secao}`]: mensagem.id,
        'painelOrganizador.dinamicaMessageId': mensagem.id
      } }
    );
    return mensagem;
  }

  return mensagem.edit(payload);
}

async function onPainelOrganizadorTab(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const tab = interaction.values[0];
  const campeonato = await Campeonato.findOne({
    $or: [
      { 'canais.inscricoes': interaction.channelId },
      { 'canais.partidas': interaction.channelId },
      { 'canais.prints': interaction.channelId },
      { 'canais.organizador': interaction.channelId },
      { 'canais.avisos': interaction.channelId }
    ]
  }).lean();
  if (!campeonato) {
    return interaction.update({ content: 'Canal não pertence a nenhum campeonato.', embeds: [], components: [] });
  }
  switch (tab) {
    case 'inscritos': {
      const inscritos = await listarInscricoes(campeonato._id);
      const isSingle = ['single', '1v1', 'x1', '1x1'].includes(String(campeonato.modalidade || 'single').toLowerCase());
      const isFixa = campeonato.tipoDupla === 'FIXA';
      const totalInscritos = inscritos.length;
      const limite = campeonato.limiteInscricoes;
      const lotado = campeonato.status === 'INSCRICOES_FECHADAS' && campeonato.limiteInscricoes && totalInscritos >= campeonato.limiteInscricoes;
      const footerText = lotado ? '🔒 LOTADO' : (limite ? `Inscritos: ${totalInscritos}/${limite}` : `Total: ${totalInscritos} time(s)`);

      const formatarTelefone = (tel) => (tel ? mascararTelefone(tel) : '—');

      const mencionar = (j) => {
        if (j.origem === 'WHATSAPP' || String(j.userId || '').startsWith('MANUAL_WHATSAPP_')) {
          return j.nickSnapshot || '—';
        }
        return `<@${j.userId}>`;
      };

      const linhas = inscritos.map((t, i) => {
        const jogadores = t.jogadores || [];
        const totalJogs = jogadores.length;

        if (isSingle && totalJogs === 1) {
          const j = jogadores[0];
          return `${i + 1}. Nick: ${j.nickSnapshot || '—'} | Nome: ${j.nome || '—'} | WhatsApp: ${formatarTelefone(j.telefone)}`;
        }

        if (isFixa) {
          const jogadoresStr = jogadores.map(mencionar).join(' / ') || 'Sem jogadores';
          const sufixo = totalJogs <= 1 ? '' : ` (${totalJogs} jogadores)`;
          return `${i + 1}. **${t.nome || 'Sem nome'}**${sufixo}: ${jogadoresStr}`;
        }

        const capitao = jogadores[0];
        const capitaoStr = capitao ? mencionar(capitao) : 'Sem capitão';
        const tel = capitao ? formatarTelefone(capitao.telefone) : '—';
        return `${i + 1}. **${t.nome || 'Sem nome'}** | Nick: ${capitao?.nickSnapshot || '—'} | Nome: ${capitao?.nome || '—'} | WhatsApp: ${tel}`;
      }).join('\n') || 'Nenhum inscrito.';
      return atualizarPainelOrganizador(interaction, campeonato, 'inscritos', {
        embeds: [{
          title: '📋 ABA 1 - INSCRITOS',
          description: linhas,
          color: 0x00C2FF,
          footer: { text: footerText }
        }],
        components: []
      });
    }
    case 'times': {
      const times = await Time.find({ campeonatoId: campeonato._id }).lean();
      const linhas = times.map((t, i) => {
        const jogadores = (t.jogadores || []).map(j => {
          if (j.origem === 'WHATSAPP' || String(j.userId || '').startsWith('MANUAL_WHATSAPP_')) {
            return j.nickSnapshot || '—';
          }
          return `<@${j.userId}>`;
        }).join(', ') || 'Sem jogadores';
        return `${i + 1}. **${t.nome || 'Sem nome'}** — ${jogadores}`;
      }).join('\n') || 'Nenhum time definido.';
      
      // Select menu for team actions
      const opcoesTimes = times.slice(0, 25).map(t => ({
        label: t.nome || 'Sem nome',
        value: String(t._id),
        description: `${t.jogadores?.length || 0} jogador(es)`
      }));
      
      const components = [];
      if (opcoesTimes.length > 0) {
        components.push(
          new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
              .setCustomId('select_camp_time_acao_' + campeonato._id)
              .setPlaceholder('Selecione um time para gerenciar')
              .addOptions(opcoesTimes)
          )
        );
      }
      
      return atualizarPainelOrganizador(interaction, campeonato, 'times', {
        embeds: [{
          title: '👥 ABA 2 - TIMES DEFINIDOS',
          description: linhas,
          color: 0x00FF00,
          footer: { text: `Total: ${times.length} time(s)` }
        }],
        components: components
      });
    }
    case 'partidas': {
      const partidas = await Partida.find({
        campeonatoId: campeonato._id,
        status: { $nin: ['FINALIZADA', 'CANCELADA', 'WO'] }
      }).lean();
      const timesIds = partidas.flatMap((p) => [p.timeA, p.timeB]).filter(Boolean);
      const times = await Time.find({ _id: { $in: timesIds } }).lean();
      const timesMap = new Map(times.map((t) => [String(t._id), t.nome]));
      const linhas = partidas.map((p, i) => {
        const nomeA = timesMap.get(String(p.timeA)) || 'TBD';
        const nomeB = timesMap.get(String(p.timeB)) || 'TBD';
        return `${i + 1}. **R${p.rodada || 1}** ${p.fase || ''} — **${nomeA}** vs **${nomeB}** — Status: ${p.status}`;
      }).join('\n') || 'Nenhuma partida em andamento.';
      return atualizarPainelOrganizador(interaction, campeonato, 'partidas', {
        embeds: [{
          title: '🎮 ABA 3 - PARTIDAS AO VIVO',
          description: linhas,
          color: 0xFFA500,
          footer: { text: `Total: ${partidas.length} partida(s)` }
        }],
        components: []
      });
    }
    case 'checkin': {
      const partidas = await Partida.find({
        campeonatoId: campeonato._id,
        status: { $nin: ['FINALIZADA', 'CANCELADA', 'WO'] }
      }).lean();
      const timesIds = partidas.flatMap((p) => [p.timeA, p.timeB]).filter(Boolean);
      const times = await Time.find({ _id: { $in: timesIds } }).lean();
      const timesMap = new Map(times.map((t) => [String(t._id), t.nome || 'Sem nome']));
      const opcoesCheckin = partidas.flatMap((p) => [
        !p.checkIns?.timeA?.fez ? { label: `${timesMap.get(String(p.timeA)) || 'TBD'} - confirmar`, value: `${p._id}:A` } : null,
        !p.checkIns?.timeB?.fez ? { label: `${timesMap.get(String(p.timeB)) || 'TBD'} - confirmar`, value: `${p._id}:B` } : null
      ]).filter(Boolean).slice(0, 25);
      const linhas = partidas.map((p, i) => {
        const checkA = p.checkIns?.timeA?.fez ? '✅' : '❳';
        const checkB = p.checkIns?.timeB?.fez ? '✅' : '❳';
        const status = p.status === 'AGUARDANDO_PLACAR' ? 'EM ANDAMENTO' : p.status;
        return `${i + 1}. **${timesMap.get(String(p.timeA)) || 'TBD'}** ${checkA} vs **${timesMap.get(String(p.timeB)) || 'TBD'}** ${checkB} — ${status}`;
      }).join('\n') || 'Nenhuma partida aguardando check-in.';
      return atualizarPainelOrganizador(interaction, campeonato, 'checkin', {
        embeds: [{
          title: '✅ ABA 3 - CHECK-IN',
          description: linhas,
          color: 0x00C2FF,
          footer: { text: 'Quando os dois times confirmam, a partida fica EM ANDAMENTO.' }
        }],
        components: opcoesCheckin.length
          ? [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('select_camp_checkin_manual').setPlaceholder('Registrar check-in manual').addOptions(opcoesCheckin))]
          : []
      });
    }
    case 'gestao': {
      const adminEmbed = embedPainelAdmin(campeonato);
      const components = campeonato.status === 'CANCELADO'
        ? [[
            { type: 2, style: 1, label: '♻️ Reabrir', custom_id: 'btn_camp_reabrir_' + campeonato._id, emoji: { name: '♻️' } }
          ]]
        : adminEmbed.components;
      return atualizarPainelOrganizador(interaction, campeonato, 'gestao', {
        embeds: adminEmbed.embeds,
        components: toActionRows(components)
      });
    }
    default:
      return atualizarPainelOrganizador(interaction, campeonato, 'gestao', { embeds: [{ title: '❓ Aba desconhecida', color: 0xFF0000 }], components: [] });
  }
}

async function onConfigSelect(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  }
  const customId = interaction.customId;
  const valor = interaction.values[0];
  const selecao = obterSelecaoCriacao(interaction.user.id);
  if (!selecao) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }
  if (customId === 'modal_config_modo') {
    selecao.modo = valor;
    selecaoRanks.set(`camp:selecao:${interaction.user.id}`, selecao);
    if (selecao.modo === '1v1') {
      selecao.tipoDupla = null;
      selecaoRanks.set(`camp:selecao:${interaction.user.id}`, selecao);
      const ranksEmbed = embedSelecionarRanks({
        nome: selecao.nome,
        dataInicio: selecao.dataInicio,
        dataFim: selecao.dataFim,
        ranksSelecionados: selecao.ranksSelecionados
      });
      return interaction.update({
        content: 'Modo 1v1 selecionado. Selecione os **ranks** do campeonato:',
        embeds: ranksEmbed.embeds,
        components: toActionRows(ranksEmbed.components)
      });
    }

    const select = new StringSelectMenuBuilder()
      .setCustomId('modal_config_tipo_dupla')
      .setPlaceholder('Tipo de dupla')
      .addOptions([
        { label: 'SORTEADA', value: 'SORTEADA', description: 'Duplas serão sorteadas' },
        { label: 'FIXA', value: 'FIXA', description: 'Duplas fixas' }
      ]);
    return interaction.update({
      content: 'Escolha o **tipo de dupla**:',
      embeds: [],
      components: [new ActionRowBuilder().addComponents(select)]
    });
  }
  if (customId === 'modal_config_tipo_dupla') {
    selecao.tipoDupla = valor;
    selecaoRanks.set(`camp:selecao:${interaction.user.id}`, selecao);
    const ranksEmbed = embedSelecionarRanks({
      nome: selecao.nome,
      dataInicio: selecao.dataInicio,
      dataFim: selecao.dataFim,
      ranksSelecionados: selecao.ranksSelecionados
    });
    return interaction.update({
      content: 'Selecione os **ranks** do campeonato:',
      embeds: ranksEmbed.embeds,
      components: toActionRows(ranksEmbed.components)
    });
  }
  if (customId === 'modal_config_baseado') {
    selecao.baseadoEmInscricoes = valor === 'SIM';
    selecaoRanks.set(`camp:selecao:${interaction.user.id}`, selecao);
    if (selecao.baseadoEmInscricoes) {
      const [horaInicio, minutoInicio] = (selecao.horarioInicio || '19:00').split(':').map(Number);
      const inicioDate = new Date(selecao.dataInicio);
      const terminoDate = new Date(inicioDate);
      terminoDate.setHours(horaInicio + 3, minutoInicio, 0, 0);
      const duracaoMin = selecao.duracaoMin || 180;
      const preview = gerarDescricaoEvento({
        dataInicio: selecao.dataInicio,
        duracaoMin,
        numTimes: 0,
        modo: selecao.modo || 'simples',
        simultaneo: true,
        horarioInicio: selecao.horarioInicio
      });
      const embed = {
        title: '📋 Confira os dados do evento',
        description: '**Nome:** ' + selecao.nome + '\n' +
          '**Data de início:** ' + new Date(selecao.dataInicio).toLocaleDateString('pt-BR') + '\n' +
          '**Horário:** ' + (selecao.horarioInicio || '19:00') + ' às ' + String(terminoDate.getHours()).padStart(2, '0') + ':' + String(terminoDate.getMinutes()).padStart(2, '0') + '\n' +
          '**Modo:** ' + selecao.modo + '\n' +
          '**Tipo Dupla:** ' + (selecao.tipoDupla || '—') + '\n' +
          '**Baseado em Inscrições:** SIM\n' +
          '**Ranks:** ' + (selecao.ranksSelecionados.length ? selecao.ranksSelecionados.map((r) => r.toUpperCase()).join(', ') : '—') + '\n' +
          '**3º Lugar:** SIM (padrão)\n\n' +
          '**Previsão:** ' + preview.horaInicio + ' às ' + preview.horaFim + '\n' +
          preview.descricao,
        color: 0xFF6B00
      };
      const components = [[
        { type: 2, style: 3, label: '✅ Confirmar e Criar Evento', custom_id: 'btn_camp_confirmar_criacao', emoji: { name: '✅' } },
        { type: 2, style: 4, label: '❌ Cancelar', custom_id: 'btn_camp_cancelar_criacao', emoji: { name: '❌' } }
      ]];
      return interaction.update({
        content: 'Confira os dados do evento antes de criar:',
        embeds: [embed],
        components: toActionRows(components)
      });
    }
    const modalidade = new StringSelectMenuBuilder()
      .setCustomId('modal_config_modalidade')
      .setPlaceholder('Escolha a modalidade do campeonato')
      .addOptions([
        { label: 'Single', value: 'single', description: 'Eliminatória simples' },
        { label: 'Double', value: 'double', description: 'Eliminatória dupla' },
        { label: 'Round Robin', value: 'round-robin', description: 'Todos contra todos' },
        { label: 'Grupos + Mata-mata', value: 'grupos-mata-mata', description: 'Fase de grupos e eliminatória' }
      ]);
    return interaction.update({
      content: 'Escolha a modalidade do campeonato:',
      embeds: [],
      components: [new ActionRowBuilder().addComponents(modalidade)]
    });
  }
  if (customId === 'modal_config_modalidade') {
    selecao.modalidade = valor;
    selecaoRanks.set(`camp:selecao:${interaction.user.id}`, selecao);
    const modal = new ModalBuilder().setCustomId('modal_config_limite').setTitle('Limite de participantes');
    modal.addComponents(new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId('limite_inscricoes')
         .setLabel('Limite (4, 8, 16, 32, 64 ou 128)')
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
    ));
    return interaction.showModal(modal);
  }
  return interaction.update({ content: 'Opção inválida.', embeds: [], components: [] });
}

async function onSubmitLimite(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) return interaction.reply({ content: 'Apenas @OrganizadorCamps.', flags: 64 });
  const selecao = obterSelecaoCriacao(interaction.user.id);
  if (!selecao) return interaction.reply({ ...payloadSessaoCriacaoExpirada(), flags: 64 });
  const limite = Number(interaction.fields.getTextInputValue('limite_inscricoes').trim());
  const ehPotencia2 = Number.isInteger(limite) && limite > 0 && (limite & (limite - 1)) === 0;
  if (!ehPotencia2 || limite < 4) {
    return interaction.reply({ content: 'Limite inválido. Escolha 4, 8, 16, 32, 64 ou 128.', flags: 64 });
  }
  selecao.limiteInscricoes = limite;
  selecaoRanks.set(`camp:selecao:${interaction.user.id}`, selecao);
  const fim = new Date(selecao.dataInicio);
  fim.setHours(fim.getHours() + 3);
  return interaction.update({
    content: `Confira: **${selecao.nome}** | ${selecao.modo} | ${selecao.modalidade} | limite ${limite} | ranks ${selecao.ranksSelecionados.join(', ')}`,
    components: toActionRows([[
      { type: 2, style: 3, label: '✅ Confirmar e Criar Evento', custom_id: 'btn_camp_confirmar_criacao' },
      { type: 2, style: 4, label: '❌ Cancelar', custom_id: 'btn_camp_cancelar_criacao' }
    ]])
  });
}

async function onSelectTimeAcao(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const campeonatoId = interaction.customId.replace('select_camp_time_acao_', '');
  const timeId = interaction.values[0];
  const time = await Time.findById(timeId).lean();
  if (!time) {
    return interaction.update({ content: 'Time nao encontrado.', embeds: [], components: [] });
  }
  const jogadores = time.jogadores || [];
  const opcoesJogadores = jogadores.map(j => ({
    label: j.nickSnapshot || j.nome || 'Sem nome',
    value: String(j.userId),
    description: j.origem === 'WHATSAPP' ? 'WhatsApp' : 'Discord'
  }));
  const components = [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_camp_excluir_time_${campeonatoId}_${timeId}`)
        .setLabel('🗑️ Excluir Time')
        .setStyle(ButtonStyle.Danger)
    ),
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`select_camp_jogador_excluir_${campeonatoId}_${timeId}`)
        .setPlaceholder('Selecione jogador para excluir')
        .addOptions(opcoesJogadores)
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_camp_excluir_jogador_${campeonatoId}_${timeId}`)
        .setLabel('👤 Excluir Jogador')
        .setStyle(ButtonStyle.Secondary)
    ),
    new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`select_camp_jogador_capitao_${campeonatoId}_${timeId}`)
        .setPlaceholder('Selecione novo capitão')
        .addOptions(opcoesJogadores)
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_camp_trocar_capitao_${campeonatoId}_${timeId}`)
        .setLabel('👑 Trocar Capitão')
        .setStyle(ButtonStyle.Primary)
    )
  ];
  return interaction.update({
    content: `Gerenciando time: **${time.nome || 'Sem nome'}**`,
    embeds: [],
    components: components
  });
}

async function onExcluirTime(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Sem permissao.', flags: 64 });
  }
  const match = interaction.customId.match(/^btn_camp_excluir_time_([a-f0-9]{24})_([a-f0-9]{24})$/);
  if (!match) return safeReply(interaction, { content: 'Selecione um time para excluir novamente.', flags: 64 });
  const [, campeonatoId, timeId] = match;
  const time = await Time.findOneAndDelete({ _id: timeId, campeonatoId });
  if (!time) {
    return safeReply(interaction, { content: 'Time nao encontrado.', flags: 64 });
  }
  await registrarAuditoria({
    guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
    acao: 'excluir_time', alvoTipo: 'time', alvoId: timeId, detalhes: time.nome || null
  });
  solicitarAtualizacaoPainelOrganizador(campeonatoId);
  return safeReply(interaction, { content: `Time **${time.nome || 'Sem nome'}** excluido.`, flags: 64 });
}

async function onConfigDados(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  return interaction.showModal(buildConfigModal());
}

async function onConfigSimultaneo(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) return interaction.update(payloadSessaoCriacaoExpirada());
  cfg.simultaneo = cfg.simultaneo === false;
  salvarSessaoConfig(userId, cfg);
  return interaction.update(buildConfigPanel(userId));
}

function diagInicio(nome, interaction) {
  const t0 = Date.now();
  console.log(`[Diag Campeonato] entrou em ${nome}`, { customId: interaction.customId, userId: interaction.user?.id });
  return t0;
}

async function diagUpdate(nome, t0, interaction, payload) {
  try {
    // Mesmo caminho único de atualizarPainelConfig: interaction.update direto.
    const resultado = await interaction.update(payload);
    console.log(`[Diag Campeonato] ${nome} total=${Date.now() - t0}ms`);
    return resultado;
  } catch (err) {
    console.error(`[Diag Campeonato] ${nome} falhou após ${Date.now() - t0}ms:`, { message: err?.message, code: err?.code });
    throw err;
  }
}

async function onConfigModo(interaction) {
  const t0 = diagInicio('onConfigModo', interaction);
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId('select_config_modo')
    .setPlaceholder('Escolha o modo de jogo')
    .addOptions([
      { label: 'Duelos (x1)', value: '1v1', description: 'Individual' },
      { label: 'Duplas (x2)', value: '2v2', description: 'Duplas fixas' },
      { label: 'Triplas (x3)', value: '3v3', description: 'Padrão' },
      { label: 'Quartetos (x4, duplas intercaladas)', value: '4v4', description: '4 jogadores, duplas intercaladas' },
      { label: 'Sextetos (x6, duplas intercaladas)', value: '6v6', description: '6 jogadores, duplas intercaladas' },
      { label: 'Octetos (x8, duplas intercaladas)', value: '8v8', description: '8 jogadores, duplas intercaladas' }
    ]);

  return diagUpdate('onConfigModo', t0, interaction, {
    content: 'Escolha o **modo de jogo**:',
    embeds: [],
    components: [new ActionRowBuilder().addComponents(select)]
  });
}

async function onSelectConfigModo(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }
  const modoSelecionado = interaction.values[0];
  const modosMapeados = { duelos: '1v1', duplas: '2v2', squad: '4v4' };
  const modo = modosMapeados[modoSelecionado] || modoSelecionado;
  if (!['1v1', '2v2', '3v3', '4v4', '6v6', '8v8', '10v10', '12v12'].includes(modo)) {
    return interaction.update({ ...buildConfigPanel(userId), content: 'Modo inválido. Escolha uma das opções disponíveis.' });
  }
  cfg.modo = modo;
  if (!modoPermiteTipoDupla(cfg.modo) || !['FIXA', 'SORTEADA'].includes(cfg.tipoDupla)) {
    cfg.tipoDupla = null;
  }
  cfg.formato = null;
  salvarSessaoConfig(userId, cfg);
  return atualizarPainelConfig(interaction, userId, 'onSelectConfigModo');
}

async function onSelectConfigRanks(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Sem permissao.', flags: 64 });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) return interaction.update(payloadSessaoCriacaoExpirada());
  const ranksValidos = new Set(config.ranks.map((rank) => rank.key));
  const ranksSelecionados = interaction.values.filter((rank) => ranksValidos.has(rank));
  if (!ranksSelecionados.length || ranksSelecionados.length > 8) {
    return atualizarPainelConfig(interaction, userId, 'onSelectConfigRanks');
  }
  cfg.ranksSelecionados = ranksSelecionados;
  salvarSessaoConfig(userId, cfg);
  return atualizarPainelConfig(interaction, userId, 'onSelectConfigRanks');
}

async function onSelectConfigSimultaneo(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Sem permissao.', flags: 64 });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) return interaction.update(payloadSessaoCriacaoExpirada());
  const escolha = interaction.values[0];
  if (escolha === 'sequenciais' || escolha === 'false') {
    cfg.simultaneo = false;
  } else {
    cfg.simultaneo = true;
    cfg.fasesFinaisSequenciais = escolha === 'simultaneas-final' ? 'final'
      : escolha === 'simultaneas-nenhuma' ? 'nenhuma'
      : 'semi-final';
  }
  salvarSessaoConfig(userId, cfg);
  return atualizarPainelConfig(interaction, userId, 'onSelectConfigSimultaneo');
}

async function onSelectConfigEntrada(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Sem permissao.', flags: 64 });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) return interaction.update(payloadSessaoCriacaoExpirada());
  cfg.baseadoEmInscricoes = ['true', 'ilimitados'].includes(interaction.values[0]);
  if (cfg.baseadoEmInscricoes) {
    cfg.formato = null;
    cfg.limiteInscricoes = null;
  }
  salvarSessaoConfig(userId, cfg);
  return atualizarPainelConfig(interaction, userId, 'onSelectConfigEntrada');
}

async function onConfigContinuar(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) return interaction.update(payloadSessaoCriacaoExpirada());
  if (!cfg.modo || !cfg.ranksSelecionados?.length || typeof cfg.baseadoEmInscricoes !== 'boolean') {
    return interaction.update({
      ...buildConfigPanel(userId),
      content: 'Escolha o modo, pelo menos um rank, a simultaneidade e o modo de entrada antes de continuar.'
    });
  }
  cfg.etapa = 'avancado';
  if (cfg.baseadoEmInscricoes) {
    cfg.limiteInscricoes = null;
    // Fluxo rápido: inscrições ilimitadas usa o formato padrão e não exige a etapa 2.
    cfg.formato = cfg.formato || 'single';
    if (modoPermiteTipoDupla(cfg.modo)) cfg.tipoDupla = cfg.tipoDupla || 'FIXA';
    salvarSessaoConfig(userId, cfg);
    return onConfigCriar(interaction);
  }
  salvarSessaoConfig(userId, cfg);
  return atualizarPainelConfig(interaction, userId, 'onConfigContinuar');
}

async function onConfigVoltar(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) return interaction.update(payloadSessaoCriacaoExpirada());
  cfg.etapa = 'geral';
  salvarSessaoConfig(userId, cfg);
  return atualizarPainelConfig(interaction, userId, 'onConfigVoltar');
}

async function onConfigTipoDupla(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) return interaction.update(payloadSessaoCriacaoExpirada());
  if (!modoPermiteTipoDupla(cfg.modo)) {
    return interaction.update({ content: 'Fixa ou sorteada só se aplica a modos de equipe.', ...buildConfigPanel(userId) });
  }
  const select = new StringSelectMenuBuilder()
    .setCustomId('select_config_tipo_dupla')
    .setPlaceholder('Escolha como os times serão formados')
    .addOptions([
      { label: 'Fixa', value: 'FIXA', description: 'Os jogadores mantêm suas equipes', default: cfg.tipoDupla === 'FIXA' },
      { label: 'Sorteada', value: 'SORTEADA', description: 'O sistema organiza os jogadores', default: cfg.tipoDupla === 'SORTEADA' }
    ]);
  return interaction.update({
    content: 'Escolha o tipo de equipe antes de criar:',
    embeds: [],
    components: [new ActionRowBuilder().addComponents(select)]
  });
}

async function onSelectConfigTipoDupla(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Sem permissao.', flags: 64 });
  }
  const cfg = obterSessaoConfig(interaction.user.id);
  if (!cfg) return interaction.update(payloadSessaoCriacaoExpirada());
  const tipoDupla = interaction.values[0];
  if (!modoPermiteTipoDupla(cfg.modo) || !['FIXA', 'SORTEADA'].includes(tipoDupla)) {
    return interaction.reply({ content: 'Escolha inválida para o modo selecionado.', flags: 64 });
  }
  cfg.tipoDupla = tipoDupla;
  salvarSessaoConfig(interaction.user.id, cfg);
  return atualizarPainelConfig(interaction, interaction.user.id, 'onSelectConfigTipoDupla');
}

function buildRanksScreen(userId) {
  const cfg = obterSessaoConfig(userId);
  const selecionados = cfg?.ranksSelecionados || [];
  const linhas = config.ranks
    .map((r) => `${selecionados.includes(r.key) ? '✅' : '▫️'} ${r.emoji} ${r.label}`)
    .join('\n');
  const botoesRanks = config.ranks.map((r) => ({
    type: 2,
    style: selecionados.includes(r.key) ? 3 : 2,
    label: r.label,
    emoji: { name: r.emoji },
    custom_id: 'btn_config_rank_toggle_' + r.key
  }));
  const linhaConfirmar = [
    { type: 2, style: 3, label: `✅ Confirmar (${selecionados.length})`, custom_id: 'btn_config_rank_confirmar', disabled: selecionados.length === 0 },
    { type: 2, style: 4, label: 'Voltar', emoji: { name: '⬅️' }, custom_id: 'btn_config_rank_voltar' }
  ];
  return {
    content: `Selecione os ranks que o campeonato terá (pode escolher mais de um — cada rank selecionado vira um campeonato separado):\n\n${linhas}`,
    embeds: [],
    components: montarComponentes(botoesRanks.slice(0, 5), botoesRanks.slice(5), linhaConfirmar)
  };
}

async function onConfigRanks(interaction) {
  const t0 = diagInicio('onConfigRanks', interaction);
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg || !cfg.modo) {
    return interaction.update({ content: 'Escolha o modo primeiro.', embeds: [], components: [] });
  }
  return diagUpdate('onConfigRanks', t0, interaction, buildRanksScreen(userId));
}

async function onConfigRankToggle(interaction) {
  const t0 = diagInicio('onConfigRankToggle', interaction);
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }
  const rank = interaction.customId.replace('btn_config_rank_toggle_', '');
  cfg.ranksSelecionados = cfg.ranksSelecionados || [];
  const idx = cfg.ranksSelecionados.indexOf(rank);
  if (idx >= 0) cfg.ranksSelecionados.splice(idx, 1);
  else cfg.ranksSelecionados.push(rank);
  salvarSessaoConfig(userId, cfg);
  return diagUpdate('onConfigRankToggle', t0, interaction, buildRanksScreen(userId));
}

async function onConfigRankConfirmar(interaction) {
  const t0 = diagInicio('onConfigRankConfirmar', interaction);
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }
  console.log('[Diag Campeonato] ranks confirmados:', { ranksSelecionados: cfg.ranksSelecionados });
  if (!cfg.ranksSelecionados?.length) {
    return diagUpdate('onConfigRankConfirmar(vazio)', t0, interaction, buildRanksScreen(userId));
  }
  return diagUpdate('onConfigRankConfirmar', t0, interaction, buildConfigPanel(userId));
}

async function onConfigRankVoltar(interaction) {
  const t0 = diagInicio('onConfigRankVoltar', interaction);
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  return diagUpdate('onConfigRankVoltar', t0, interaction, buildConfigPanel(userId));
}

async function onConfigEntrada(interaction) {
  const t0 = diagInicio('onConfigEntrada', interaction);
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg || !cfg.modo) {
    return interaction.update({ content: 'Escolha o modo primeiro.', embeds: [], components: [] });
  }
  if (!cfg.ranksSelecionados?.length) {
    return interaction.update({ content: 'Escolha os ranks primeiro.', embeds: [], components: [] });
  }

  const buttons = [
    { type: 2, style: 3, label: 'Times ilimitados', emoji: { name: '📝' }, custom_id: 'btn_config_entrada_aberta' },
    { type: 2, style: 2, label: 'Definir limite de times', emoji: { name: '🔧' }, custom_id: 'btn_config_entrada_manual' },
    { type: 2, style: 4, label: 'Voltar', emoji: { name: '⬅️' }, custom_id: 'btn_config_entrada_voltar' }
  ];

  return diagUpdate('onConfigEntrada', t0, interaction, {
    content: 'Como os participantes entram?',
    embeds: [],
    components: toActionRows([buttons])
  });
}

async function onConfigEntradaEscolha(interaction) {
  const t0 = diagInicio('onConfigEntradaEscolha', interaction);
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }

  const customId = interaction.customId;
  if (customId === 'btn_config_entrada_aberta') {
    cfg.baseadoEmInscricoes = true;
    cfg.formato = null;
  } else if (customId === 'btn_config_entrada_manual') {
    cfg.baseadoEmInscricoes = false;
  } else if (customId === 'btn_config_entrada_voltar') {
    return diagUpdate('onConfigEntradaEscolha(voltar)', t0, interaction, buildConfigPanel(userId));
  }
  salvarSessaoConfig(userId, cfg);
  return diagUpdate('onConfigEntradaEscolha', t0, interaction, buildConfigPanel(userId));
}

async function onConfigFormato(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg || cfg.baseadoEmInscricoes !== false) {
    return interaction.update({ content: 'Disponível apenas quando "Definir limite de times".', embeds: [], components: [] });
  }
  return interaction.update(buildConfigPanel(userId));
}

async function onSelectConfigFormato(interaction) {
  const t0 = diagInicio('onSelectConfigFormato', interaction);
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg) {
    return interaction.update(payloadSessaoCriacaoExpirada());
  }
  const formato = interaction.values[0];
  if (cfg.etapa !== 'avancado'
    || typeof cfg.baseadoEmInscricoes !== 'boolean'
    || !obterFormatosDisponiveis(cfg).some((item) => item.value === formato)) {
    const minimo = minimoTimesFormato(formato);
    const conteudo = cfg.baseadoEmInscricoes === false && Number(cfg.limiteInscricoes) < minimo
      ? `🔴 Formato incompatível: **${formato}** exige no mínimo ${minimo} times. Aumente o limite ou escolha outro formato.`
      : 'Esse formato não está disponível para as opções escolhidas.';
    return diagUpdate('onSelectConfigFormato(invalido)', t0, interaction, {
      ...buildConfigPanel(userId),
      content: conteudo
    });
  }
  cfg.formato = formato;
  salvarSessaoConfig(userId, cfg);
  return diagUpdate('onSelectConfigFormato', t0, interaction, buildConfigPanel(userId));
}

async function onConfigLimite(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Sem permissao.', flags: 64 });
  }
  const cfg = obterSessaoConfig(interaction.user.id);
  if (!cfg || cfg.etapa !== 'avancado' || cfg.baseadoEmInscricoes !== false) {
    return interaction.reply({ content: 'O limite só está disponível quando "Definir limite de times" está selecionado.', flags: 64 });
  }
  const modal = new ModalBuilder()
    .setCustomId('modal_config_limite_manual')
    .setTitle('Limite de times');
  const campo = new TextInputBuilder()
    .setCustomId('limite_manual')
    .setLabel('Número de times (mínimo 4)')
    .setStyle(TextInputStyle.Short)
    .setRequired(true);
  if (cfg.limiteInscricoes) campo.setValue(String(cfg.limiteInscricoes));
  modal.addComponents(new ActionRowBuilder().addComponents(campo));
  return interaction.showModal(modal);
}

async function onSubmitConfigLimite(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.reply({ content: 'Sem permissao.', flags: 64 });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg || cfg.etapa !== 'avancado' || cfg.baseadoEmInscricoes !== false) {
    return interaction.reply({ content: 'A configuração expirou ou não permite definir limite.', flags: 64 });
  }
  const texto = interaction.fields.getTextInputValue('limite_manual').trim();
  const limite = Number(texto);
  const minimo = cfg.formato ? minimoTimesFormato(cfg.formato) : 4;
  if (!Number.isSafeInteger(limite) || limite < minimo) {
    return interaction.reply({ content: `Informe um número inteiro de times igual ou maior que ${minimo}.`, flags: 64 });
  }
  const formatoAnterior = cfg.formato;
  cfg.limiteInscricoes = limite;
  if (cfg.formato && limite < minimoTimesFormato(cfg.formato)) cfg.formato = null;
  salvarSessaoConfig(userId, cfg);
  const painel = buildConfigPanel(userId);
  if (formatoAnterior && !cfg.formato) {
    painel.content = `🔴 ${formatoAnterior} exige no mínimo ${minimoTimesFormato(formatoAnterior)} times. Escolha um limite compatível ou outro formato.`;
  }
  return interaction.update(painel);
}

async function onConfigCriar(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const userId = interaction.user.id;
  const cfg = obterSessaoConfig(userId);
  if (!cfg || !isConfigComplete(cfg)) {
    return interaction.update({ content: 'Configuração incompleta.', embeds: [], components: [] });
  }

  // Trava séria de duração: acima de 4h só cria com confirmação explícita.
  if (cfg.baseadoEmInscricoes === false && cfg.limiteInscricoes && cfg.formato) {
    const estimativa = estimativaConfig(cfg, cfg.limiteInscricoes);
    if (estimativa.nivel === 'trava' && cfg.confirmacaoDuracao !== chaveConfirmacaoDuracao(cfg)) {
      return interaction.update({
        embeds: [{
          title: '🔴 Campeonato acima de 4h — confirma?',
          description: `**${cfg.nome}**\n\n${textoEstimativa(estimativa)}\n\nCriar assim mesmo, ou voltar e ajustar formato/limite?`,
          color: 0xFF0000
        }],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('btn_config_criar_confirmado').setLabel('Confirmar e criar mesmo assim').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId('btn_config_revisar_duracao').setLabel('Voltar e ajustar').setStyle(ButtonStyle.Secondary)
        )]
      });
    }
  }

  await interaction.deferUpdate();
  
  try {
    const guild = interaction.guild;
    const { dataInicio, dataFim } = construirPeriodoEvento(cfg.dataInicio, cfg.horarioInicio);
    
    const evento = await criarEvento(guild, {
      nome: cfg.nome,
      ranksSelecionados: cfg.ranksSelecionados,
      dataInicio,
      dataFim,
      dataLimiteInscricoes: cfg.dataLimiteInscricoes,
      organizadorId: interaction.user.id,
      modo: cfg.modo,
      tipoDupla: modoPermiteTipoDupla(cfg.modo) ? cfg.tipoDupla : 'FIXA',
      baseadoEmInscricoes: cfg.baseadoEmInscricoes,
      limiteInscricoes: cfg.limiteInscricoes,
      modalidade: cfg.formato,
      duracaoMin: cfg.duracaoMin || 180,
      horarioInicio: cfg.horarioInicio,
      simultaneo: cfg.simultaneo !== false,
      fasesFinaisSequenciais: normalizarFasesFinais(cfg.fasesFinaisSequenciais),
      temTerceiroLugar: true,
      intervaloPartidasMin: 20
    });

    configPainel.delete(`camp:config:${userId}`);

    const statusPaineis = [];
    for (const campeonato of evento.campeonatos) {
      const publicados = await publicarPaineisCampeonato(guild, campeonato);
      statusPaineis.push({
        falhou: !publicados.inscricoes || !publicados.organizador || !publicados.avisos,
        texto: [
          `**${campeonato.rank.toUpperCase()}**`,
          `Inscrições: ${campeonato.canais?.inscricoes ? `<#${campeonato.canais.inscricoes}>` : 'canal indisponível'} ${publicados.inscricoes ? '✅' : '⚠️ painel não publicado'}`,
          `Organizador: ${campeonato.canais?.organizador ? `<#${campeonato.canais.organizador}>` : 'canal indisponível'} ${publicados.organizador ? '✅' : '⚠️ painel não publicado'}`,
          `Avisos: ${publicados.avisos ? '✅' : '⚠️ aviso não publicado'}`
        ].join(' | ')
      });
    }

    const falhaPublicacao = statusPaineis.some((status) => status.falhou);
    return interaction.editReply({
      content: `${falhaPublicacao ? '⚠️' : '✅'} Evento **${cfg.nome}** criado${falhaPublicacao ? ', mas houve falha ao publicar algum painel ou aviso' : ' com os painéis publicados'}.\n\n${statusPaineis.map((status) => status.texto).join('\n')}`,
      embeds: [],
      components: []
    });
  } catch (e) {
    console.error('[ConfigCriar] erro:', e);
    return interaction.editReply({
      ...buildConfigPanel(userId),
      content: `Erro ao criar campeonato: ${e.message}\nSua configuração foi mantida; revise os dados e tente novamente ou cancele.`
    });
  }
}

async function onConfigCriarConfirmado(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const cfg = obterSessaoConfig(interaction.user.id);
  if (!cfg) return interaction.update(payloadSessaoCriacaoExpirada());
  cfg.confirmacaoDuracao = chaveConfirmacaoDuracao(cfg);
  salvarSessaoConfig(interaction.user.id, cfg);
  return onConfigCriar(interaction);
}

async function onConfigRevisarDuracao(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  return atualizarPainelConfig(interaction, interaction.user.id, 'onConfigRevisarDuracao');
}

async function onConfigCancelar(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  configPainel.delete(`camp:config:${interaction.user.id}`);
  return interaction.update({ content: 'Criação cancelada.', embeds: [], components: [] });
}

async function onSelectJogadorExcluir(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  // Store selected player for next button
  const [, campeonatoId, timeId] = interaction.customId.match(/^select_camp_jogador_excluir_([a-f0-9]{24})_([a-f0-9]{24})$/) || [];
  if (!campeonatoId || !timeId) return safeReply(interaction, { content: 'Selecione um time novamente.', flags: 64 });
  selecoesJogadoresTime.set(`${interaction.user.id}:${timeId}:excluir`, interaction.values[0]);
  return interaction.update({ content: 'Jogador selecionado. Clique em Excluir Jogador para confirmar.', embeds: [], components: [] });
}

async function onExcluirJogador(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Sem permissao.', flags: 64 });
  }
  const match = interaction.customId.match(/^btn_camp_excluir_jogador_([a-f0-9]{24})_([a-f0-9]{24})$/);
  if (!match) return safeReply(interaction, { content: 'Selecione um time para gerenciar novamente.', flags: 64 });
  const [, campeonatoId, timeId] = match;
  const chaveSelecao = `${interaction.user.id}:${timeId}:excluir`;
  const jogadorId = selecoesJogadoresTime.get(chaveSelecao);
  if (!jogadorId) {
    return safeReply(interaction, { content: 'Nenhum jogador selecionado.', flags: 64 });
  }
  const time = await Time.findOneAndUpdate(
    { _id: timeId, campeonatoId, 'jogadores.userId': jogadorId },
    { $pull: { jogadores: { userId: jogadorId } } },
    { new: true }
  );
  if (!time) {
    return safeReply(interaction, { content: 'Jogador nao encontrado no time.', flags: 64 });
  }
  selecoesJogadoresTime.delete(chaveSelecao);
  // If 1x1 and no players left, delete the team
  const modo = (await Campeonato.findById(campeonatoId).lean())?.modo || '1v1';
  if (['1v1', '2v2'].includes(modo) && time.jogadores.length === 0) {
    await Time.findByIdAndDelete(time._id);
    console.log('[Time] excluido por ficar vazio apos remover jogador', time._id);
  }
  await registrarAuditoria({
    guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
    acao: 'excluir_jogador', alvoTipo: 'time', alvoId: timeId, detalhes: time.nome || null
  });
  solicitarAtualizacaoPainelOrganizador(campeonatoId);
  return safeReply(interaction, { content: 'Jogador excluido do time.', flags: 64 });
}

async function onSelectJogadorCapitao(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return interaction.update({ content: 'Sem permissao.', embeds: [], components: [] });
  }
  const [, campeonatoId, timeId] = interaction.customId.match(/^select_camp_jogador_capitao_([a-f0-9]{24})_([a-f0-9]{24})$/) || [];
  if (!campeonatoId || !timeId) return safeReply(interaction, { content: 'Selecione um time novamente.', flags: 64 });
  selecoesJogadoresTime.set(`${interaction.user.id}:${timeId}:capitao`, interaction.values[0]);
  return interaction.update({ content: 'Novo capitão selecionado. Clique em Trocar Capitão para confirmar.', embeds: [], components: [] });
}

async function onTrocarCapitao(interaction) {
  if (!temPermissaoOrganizador(interaction.member)) {
    return safeReply(interaction, { content: 'Sem permissao.', flags: 64 });
  }
  const match = interaction.customId.match(/^btn_camp_trocar_capitao_([a-f0-9]{24})_([a-f0-9]{24})$/);
  if (!match) return safeReply(interaction, { content: 'Selecione um time para gerenciar novamente.', flags: 64 });
  const [, campeonatoId, timeId] = match;
  const chaveSelecao = `${interaction.user.id}:${timeId}:capitao`;
  const novoCapitaoId = selecoesJogadoresTime.get(chaveSelecao);
  if (!novoCapitaoId) {
    return safeReply(interaction, { content: 'Nenhum jogador selecionado.', flags: 64 });
  }
  const time = await Time.findOneAndUpdate(
    { _id: timeId, campeonatoId },
    { $set: { capitaoId: novoCapitaoId } },
    { new: true }
  );
  if (!time) {
    return safeReply(interaction, { content: 'Time nao encontrado.', flags: 64 });
  }
  selecoesJogadoresTime.delete(chaveSelecao);
  await registrarAuditoria({
    guildId: interaction.guildId, campeonatoId, atorId: interaction.user.id,
    acao: 'trocar_capitao', alvoTipo: 'time', alvoId: timeId, detalhes: time.nome || null
  });
  solicitarAtualizacaoPainelOrganizador(campeonatoId);
  return safeReply(interaction, { content: 'Capitão trocado com sucesso.', flags: 64 });
}

function register(registry) {
  registry.button('btn_campeonato_criar', onAbrirPainelCriacao);
  registry.button('criar_campeonato', onAbrirPainelCriacao);
  // Cópias antigas da Central ainda têm o botão Excluir: ele agora abre o
  // fluxo de arquivar (reversível), nunca a exclusão definitiva.
  registry.button('btn_camp_excluir_campeonato_menu', (interaction) => onMenuArquivarOuRestaurar(interaction, false));
  registry.button('btn_camp_arquivar_menu', (interaction) => onMenuArquivarOuRestaurar(interaction, false));
  registry.button('btn_camp_restaurar_menu', (interaction) => onMenuArquivarOuRestaurar(interaction, true));
  registry.select('select_arquivar_campeonato', (interaction) => onSelectArquivarOuRestaurar(interaction, false));
  registry.select('select_restaurar_campeonato', (interaction) => onSelectArquivarOuRestaurar(interaction, true));
  registry.button(/^btn_confirmar_arquivar_[a-f0-9]{24}$/, (interaction) => onConfirmarArquivarOuRestaurar(interaction, false));
  registry.button(/^btn_confirmar_restaurar_[a-f0-9]{24}$/, (interaction) => onConfirmarArquivarOuRestaurar(interaction, true));
  registry.button('btn_cancelar_arquivar_restaurar', (interaction) => interaction.update({ content: 'Cancelado — nada mudou.', components: [] }));
  registry.button(/^btn_camp_arquivar_campeonato_[a-f0-9]{24}$/, onBotaoArquivarPainel);
  registry.button(/^btn_camp_restaurar_campeonato_[a-f0-9]{24}$/, onBotaoRestaurarPainel);
  registry.button('btn_novo_campeonato', onAbrirPainelCriacao);
  // FLUXO 2 - Config panel
  registry.modal('modal_dados_campeonato', onSubmitConfigDados);
  registry.button('btn_config_dados', onConfigDados);
  registry.button('btn_config_simultaneo', onConfigSimultaneo);
  registry.button('btn_config_modo', onConfigModo);
  registry.select('modo_jogo', onSelectConfigModo);
  registry.select('select_config_modo', onSelectConfigModo);
  registry.button('btn_config_tipo_dupla', onConfigTipoDupla);
  registry.select('select_config_tipo_dupla', onSelectConfigTipoDupla);
  registry.button('btn_config_ranks', onConfigRanks);
  registry.button(/^btn_config_rank_toggle_(bronze|prata|ouro|platina|diamante|champion|grand_champion|omega_champion)$/, onConfigRankToggle);
  registry.button('btn_config_rank_confirmar', onConfigRankConfirmar);
  registry.button('btn_config_rank_voltar', onConfigRankVoltar);
  registry.button('btn_config_entrada', onConfigEntrada);
  registry.button('btn_config_entrada_aberta', onConfigEntradaEscolha);
  registry.button('btn_config_entrada_manual', onConfigEntradaEscolha);
  registry.button('btn_config_entrada_voltar', onConfigEntradaEscolha);
  registry.button('btn_config_formato', onConfigFormato);
  registry.select('select_config_formato', onSelectConfigFormato);
  registry.button('btn_config_criar', onConfigCriar);
  registry.button('btn_config_criar_confirmado', onConfigCriarConfirmado);
  registry.button('btn_config_revisar_duracao', onConfigRevisarDuracao);
  registry.button('continuar_etapa1', onConfigContinuar);
  registry.button('btn_config_continuar', onConfigContinuar);
  registry.button('btn_config_voltar', onConfigVoltar);
  registry.button('btn_config_limite', onConfigLimite);
  registry.button('cancelar_camp', onConfigCancelar);
  registry.button('btn_config_cancelar', onConfigCancelar);
  registry.select('ranks_selecao', onSelectConfigRanks);
  registry.select('select_config_ranks', onSelectConfigRanks);
  registry.select('simultaneidade', onSelectConfigSimultaneo);
  registry.select('select_config_simultaneo', onSelectConfigSimultaneo);
  registry.select('modo_entrada', onSelectConfigEntrada);
  registry.select('select_config_entrada', onSelectConfigEntrada);
  registry.modal('modal_config_limite_manual', onSubmitConfigLimite);
  registry.button(/^btn_camp_rank_toggle_(bronze|prata|ouro|platina|diamante|champion|grand_champion|omega_champion)$/, onToggleRank);
  registry.button('btn_camp_rank_confirmar', onConfirmarRanks);
  registry.modal('modal_criar_evento', onSubmitCriarEvento);
  registry.button('btn_camp_inscrever', onBotaoInscrever);
  registry.button('btn_camp_inscrever_se', onBotaoInscreverSe);
  registry.button(/^btn_camp_inscrever_time(_[a-f0-9]{24})?$/, onBotaoInscreverTime);
  registry.button(/^btn_camp_inscricao_manual(_[a-f0-9]{24})?$/, onBotaoInscricaoManual);
  registry.button(/^btn_camp_inscrever_time_usuario(_[a-f0-9]{24})?$/, onBotaoInscreverTimeUsuario);
  registry.modal(/^modal_camp_inscricao_2v2_time_[a-f0-9]{24}$/, onSubmitInscricao2v2Time);
  registry.modal(/^modal_camp_inscricao_2v2_externo_[a-f0-9]{24}$/, onSubmitInscricao2v2Externo);
  registry.modal(/^modal_camp_inscricao_individual_[a-f0-9]{24}$/, onSubmitInscricaoIndividualModal);
  registry.modal(/^modal_camp_inscricao_3v3_time_dc_[a-f0-9]{24}$/, onSubmitInscricao3v3TimeDiscord);
  registry.modal(/^modal_camp_inscricao_3v3_externo_[a-f0-9]{24}_1$/, onSubmitInscricao3v3ExternoEtapa1);
  registry.modal(/^modal_camp_inscricao_3v3_externo_[a-f0-9]{24}_2$/, onSubmitInscricao3v3ExternoEtapa2);
  registry.select(/^select_camp_time_usuario_capitao_[a-f0-9]{24}$/, onSelectCapitaoTimeUsuario);
  registry.select(/^select_camp_time_usuario_jogador2_[a-f0-9]{24}$/, onSelectJogador2TimeUsuario);
  registry.select(/^select_camp_time_usuario_jogador3_[a-f0-9]{24}$/, onSelectJogador3TimeUsuario);
  registry.button(/^btn_camp_inscricao_whatsapp(_[a-f0-9]{24})?$/, onBotaoInscricaoWhatsApp);
  registry.modal('modal_camp_inscricao_whatsapp', onSubmitInscricaoWhatsApp);
  registry.button(/^btn_camp_inscricao_individual(_[a-f0-9]{24})?$/, onBotaoInscreverIndividual);
  registry.button(/^btn_camp_inscrever_1v1_[a-f0-9]{24}$/, onBotaoInscreverSe);
  registry.button(/^btn_camp_inscrever_whatsapp_1v1_[a-f0-9]{24}$/, onBotaoInscricaoWhatsApp);
  registry.button(/^btn_camp_inscrever_time_2v2_[a-f0-9]{24}$/, onAbrirModalInscricao2v2Time);
  registry.button(/^btn_camp_inscrever_externo_2v2_[a-f0-9]{24}$/, onAbrirModalInscricao2v2Externo);
  registry.button(/^btn_camp_inscricao_individual_2v2_[a-f0-9]{24}$/, onAbrirModalInscricaoIndividual);
  registry.button(/^btn_camp_inscrever_time_dc_3v3_[a-f0-9]{24}$/, onAbrirModalInscricao3v3TimeDiscord);
  registry.button(/^btn_camp_inscrever_externo_3v3_[a-f0-9]{24}$/, onAbrirModalInscricao3v3ExternoEtapa1);
  registry.button(/^btn_camp_inscricao_individual_3v3_[a-f0-9]{24}$/, onAbrirModalInscricaoIndividual);
  registry.button(/^btn_camp_inscricao_time_continuar_[a-f0-9]{24}_\d+$/, onContinuarInscricaoTime);
  registry.button(/^btn_camp_inscricao_time_cancelar_[a-f0-9]{24}$/, onCancelarInscricaoTime);
  registry.select(/^select_camp_inscricao_time_jogador_[a-f0-9]{24}$/, onSelecionarJogadorInscricaoTime);
  registry.modal(/^modal_camp_inscricao_time_[a-f0-9]{24}_\d+$/, onSubmitInscricaoTime);
  registry.modal('modal_camp_inscricao_manual', onSubmitInscricaoManual);
  registry.select('select_excluir_campeonato', onSelectExcluirCampeonato);
  registry.button(/^btn_confirmar_exclusao_\d+:\d+$/, onConfirmarExclusao);
  registry.button(/^btn_cancelar_exclusao_\d+:\d+$/, onCancelarExclusao);
  registry.select('select_camp_checkin_manual', onSelectCheckInOrganizador);
  // FLUXO 3 - Gestão (new patterns)
  registry.button(/^btn_encerrar_inscricoes_[a-f0-9]{24}$/, onBotaoFecharInscricoes);
  registry.button(/^btn_camp_fechar_inscricoes_[a-f0-9]{24}$/, onBotaoFecharInscricoes); // legacy
  registry.button(/^btn_confirmar_fechar_inscricoes_[a-f0-9]{24}$/, onConfirmarFecharInscricoes);
  registry.button(/^btn_cancelar_fechar_inscricoes_[a-f0-9]{24}$/, onCancelarFecharInscricoes);
  registry.button(/^btn_gerenciar_participantes_[a-f0-9]{24}$/, onGerenciarTimes);
  registry.button(/^btn_camp_gerenciar_times_[a-f0-9]{24}$/, onGerenciarTimes); // legacy
  registry.button(/^btn_camp_ferramentas_[a-f0-9]{24}$/, onBotaoFerramentas);
  registry.button(/^btn_camp_lista_(times|partidas|alertas|auditoria|vincular)_[a-f0-9]{24}_(abrir|anterior|proxima|buscar|limpar)$/, onBotaoListaOrganizador);
  registry.modal(/^modal_camp_lista_busca_(times|partidas|alertas|auditoria|vincular)_[a-f0-9]{24}$/, onSubmitBuscaLista);
  registry.button(/^btn_camp_checkin_config_[a-f0-9]{24}$/, onBotaoCheckinConfig);
  registry.modal(/^modal_camp_checkin_config_[a-f0-9]{24}$/, onSubmitCheckinConfig);
  registry.button(/^btn_camp_vincular_manual_[a-f0-9]{24}$/, onBotaoVincularManual);
  registry.select(/^select_camp_vincular_jogador_[a-f0-9]{24}$/, onSelectVincularJogador);
  registry.select(/^select_camp_vincular_usuario_[a-f0-9]{24}$/, onSelectVincularUsuario);
  registry.button(/^btn_camp_vincular_confirmar_[a-f0-9]{24}$/, onConfirmarVincularManual);
  registry.button(/^btn_camp_vincular_cancelar_[a-f0-9]{24}$/, onCancelarVincularManual);
  registry.button(/^btn_camp_editar_config_[a-f0-9]{24}$/, onAbrirEdicaoCampeonato);
  registry.button(/^btn_camp_editar_dados_[a-f0-9]{24}$/, (interaction) => onAbrirModalEdicao(interaction, 'dados'));
  registry.button(/^btn_camp_editar_avancado_[a-f0-9]{24}$/, (interaction) => onAbrirModalEdicao(interaction, 'avancado'));
  registry.modal(/^modal_camp_editar_dados_[a-f0-9]{24}$/, onSubmitDadosEvento);
  registry.modal(/^modal_camp_editar_avancado_[a-f0-9]{24}$/, onSubmitConfiguracoesEvento);
  registry.modal(/^modal_camp_aviso_ranks_[a-f0-9]{24}$/, onSubmitAvisoRanks);
  registry.select(/^select_camp_editar_ranks_[a-f0-9]{24}$/, onSelecionarRanksEvento);
  registry.select(/^select_camp_editar_(entrada|dupla|formato)_[a-f0-9]{24}$/, onSelecionarConfiguracaoEvento);
  registry.button('btn_camp_cortar', onBotaoCortar);
  registry.button(/^btn_camp_formato_(round-robin|grupos-mata-mata|double-elimination|single-elimination)_[a-f0-9]{24}$/, onEscolherFormato);
  registry.button(/^btn_camp_definir_formato_[a-f0-9]{24}$/, onDefinirFormato);
  registry.select(/^modal_camp_definir_formato_select_[a-f0-9]{24}$/, onDefinirFormatoSelect);
  registry.button(/^btn_definir_formato_[a-f0-9]{24}$/, onDefinirFormato);
  registry.select(/^select_definir_formato_[a-f0-9]{24}$/, onDefinirFormatoSelect);
  registry.button('btn_camp_gerar_bracket', onBotaoGerarBracket);
  registry.button(/^btn_camp_gerar_bracket_[a-f0-9]{24}$/, onBotaoGerarBracket);
  registry.button(/^btn_gerar_bracket_[a-f0-9]{24}$/, onBotaoGerarBracket);
  registry.button(/^btn_confirmar_gerar_bracket_[a-f0-9]{24}$/, onConfirmarGerarBracket);
  registry.button(/^btn_cancelar_gerar_bracket_[a-f0-9]{24}$/, onCancelarGerarBracket);
  registry.button(/^btn_camp_checkin_[a-f0-9]{24}$/, onBotaoCheckIn);
  registry.button(/^btn_camp_adversario_faltou_[a-f0-9]{24}$/, onBotaoAdversarioFaltou);
  registry.button(/^btn_camp_(?:abrir_thread|enviar_print|ver_prints)_[a-f0-9]{24}$/, onBotaoAbrirThreadPartida);
  registry.button(/^btn_confirmar_wo_[a-f0-9]{24}$/, onConfirmarWO);
  registry.button(/^btn_negar_wo_[a-f0-9]{24}$/, onNegarWO);
  registry.button(/^btn_camp_enviar_placar_[a-f0-9]{24}$/, onBotaoEnviarPlacar);
  registry.select(/^modal_camp_placar_dupla_[a-f0-9]{24}$/, onSelectDueloPlacar);
  registry.modal(/^modal_camp_placar_(?:dupla_submit_)?[a-f0-9]{24}(?:_\d+)?$/, onSubmitEnviarPlacar);
  registry.button(/^btn_camp_validar_placar_[a-f0-9]{24}$/, onBotaoValidarPlacar);
  registry.button(/^btn_camp_contestar_placar_[a-f0-9]{24}$/, onBotaoContestarPlacar);
  registry.button('btn_camp_ver_classificacao', onBotaoVerClassificacao);
  registry.button('btn_camp_ver_bracket', onBotaoVerBracket);
  registry.button(/^btn_camp_ver_bracket_[a-f0-9]{24}$/, onBotaoVerBracket);
  registry.button(/^btn_camp_torre_[a-z_]+_[a-f0-9]{24}$/, onBotaoTorre);
  registry.button(/^btn_camp_chamar_time_[a-f0-9]{24}$/, onBotaoChamarTime);
  registry.button('btn_camp_broadcast', onBotaoBroadcast);
  registry.select('select_camp_broadcast_publico', onSelectPublicoBroadcast);
  registry.modal(/^modal_camp_broadcast(_[a-z_]+)?$/, onSubmitBroadcast);
  registry.button(/^btn_camp_broadcast_confirmar_[a-f0-9]{24}$/, onConfirmarBroadcast);
  registry.button(/^btn_camp_broadcast_cancelar_[a-f0-9]{24}$/, onCancelarBroadcast);
  registry.button(/^btn_camp_ajuda_[a-f0-9]{24}$/, onBotaoAjudaCampeonato);
  registry.modal(/^modal_camp_ajuda_[a-f0-9]{24}$/, onSubmitAjudaCampeonato);
  registry.button(/^btn_camp_finalizar_[a-f0-9]{24}$/, onBotaoFinalizar);
  registry.button(/^btn_camp_cancelar_[a-f0-9]{24}$/, onBotaoCancelar);
  registry.modal(/^modal_cancelar_campeonato_[a-f0-9]{24}$/, onSubmitCancelarCampeonato);
  registry.button(/^btn_camp_reabrir_[a-f0-9]{24}$/, onBotaoReabrir);
  registry.button(/^btn_camp_reabrir_[a-f0-9]{24}$/, onBotaoReabrir);
  registry.button(/^btn_camp_excluir_campeonato_[a-f0-9]{24}$/, onExcluirCampeonatoPanel);
  registry.button(/^btn_confirmar_excluir_campeonato_[a-f0-9]{24}$/, onConfirmarExcluirCampeonatoPanel);
  registry.button(/^btn_cancelar_excluir_campeonato_[a-f0-9]{24}$/, onCancelarExcluirCampeonatoPanel);
  registry.modal(/^modal_camp_desclassificar_[a-f0-9]{24}$/, onSubmitDesclassificar);
  registry.select(/^modal_config_(modo|tipo_dupla|baseado)$/, onConfigSelect);
  registry.select('modal_config_modalidade', onConfigSelect);
  registry.modal('modal_config_limite', onSubmitLimite);
  registry.button('btn_camp_confirmar_criacao', onConfirmarCriacao);
  registry.button('btn_camp_cancelar_criacao', onCancelarCriacao);
  registry.select('painel_org_tab', onPainelOrganizadorTab);
  registry.select(/^select_camp_time_acao_[a-f0-9]{24}$/, onSelectTimeAcao);
  registry.button(/^btn_camp_excluir_time_[a-f0-9]{24}_[a-f0-9]{24}$/, onExcluirTime);
  registry.button(/^btn_camp_excluir_jogador_[a-f0-9]{24}_[a-f0-9]{24}$/, onExcluirJogador);
  registry.button(/^btn_camp_trocar_capitao_[a-f0-9]{24}_[a-f0-9]{24}$/, onTrocarCapitao);
  registry.select(/^select_camp_jogador_excluir_[a-f0-9]{24}_[a-f0-9]{24}$/, onSelectJogadorExcluir);
  registry.select(/^select_camp_jogador_capitao_[a-f0-9]{24}_[a-f0-9]{24}$/, onSelectJogadorCapitao);
}

module.exports = {
  register,
  temPermissaoOrganizador,
  buildConfigPanel,
  atualizarPainelConfig,
  diagUpdate,
  buildConfigModal,
  isConfigComplete,
  obterFormatosDisponiveis,
  parseDataBR,
  parseDataHoraBR,
  limiteInscricoesPadrao,
  construirPeriodoEvento,
  construirModalInscricaoTime,
  publicarPainelInscricao,
  publicarPaineisCampeonato,
  buildPainelOrganizadorCampeonato,
  atualizarPainelOrganizadorCampeonato,
  anunciarInscricaoPublicamente,
  setCampeonatoClient
};
async function onSubmitInscricao2v2Time(interaction) {
  const campeonatoId = interaction.customId.match(/^modal_camp_inscricao_2v2_time_([a-f0-9]{24})$/)?.[1];
  const campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato || campeonato.status !== "INSCRICOES_ABERTAS") return interaction.reply({ content: "Inscrições não estão abertas.", flags: 64 });
  await interaction.deferReply({ flags: 64 });
  try {
    const { inscreverTimeManual } = require("./services/inscricao");
    const capitao = interaction.fields.getTextInputValue("capitao");
    const jogador2 = interaction.fields.getTextInputValue("jogador2");
    const { time } = await inscreverTimeManual({ guild: interaction.guild, campeonato, nome: `${capitao}-${jogador2}`.slice(0, 40), solicitanteId: interaction.user.id, jogadores: [
      { nickSnapshot: capitao.replace(/<@!?\d+>/g, '').trim() || interaction.user.username, contato: capitao.match(/\d{17,20}/) ? capitao : interaction.user.id },
      { nickSnapshot: jogador2.replace(/<@!?\d+>/g, '').trim() || 'Jogador 2', contato: jogador2 }
    ] });
    return interaction.editReply({ content: `✅ Time **${time.nome}** inscrito.` });
  } catch (error) {
    if (error instanceof InscricaoError || error instanceof ValidacaoInscricaoError) return interaction.editReply({ content: error.message });
    console.error("[inscricao 2v2]", error);
    return interaction.editReply({ content: "Erro ao realizar inscrição." });
  }
}
async function onSubmitInscricao2v2Externo(interaction) {
  const campeonatoId = interaction.customId.match(/^modal_camp_inscricao_2v2_externo_([a-f0-9]{24})$/)?.[1];
  const campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato || campeonato.status !== "INSCRICOES_ABERTAS") return interaction.reply({ content: "Inscrições não estão abertas.", flags: 64 });
  await interaction.deferReply({ flags: 64 });
  try {
    const { inscreverTimeManual } = require("./services/inscricao");
    const nick_capitao = interaction.fields.getTextInputValue("nick_capitao");
    const { time, pendenteRevisao } = await inscreverTimeManual({ guild: interaction.guild, campeonato, nome: nick_capitao, solicitanteId: interaction.user.id, jogadores: [
      { nickSnapshot: nick_capitao, contato: interaction.fields.getTextInputValue("contato_capitao") },
      { nickSnapshot: interaction.fields.getTextInputValue("nick_jogador2"), contato: interaction.fields.getTextInputValue("contato_jogador2") }
    ] });
    return interaction.editReply({ content: pendenteRevisao ? `📝 Time **${time.nome}** pendente de revisão da organização.` : `✅ Time **${time.nome}** inscrito.` });
  } catch (error) {
    if (error instanceof InscricaoError || error instanceof ValidacaoInscricaoError) return interaction.editReply({ content: error.message });
    console.error("[inscricao 2v2 externo]", error);
    return interaction.editReply({ content: "Erro ao realizar inscrição." });
  }
}
async function onSubmitInscricaoIndividualModal(interaction) {
  const campeonatoId = interaction.customId.match(/^modal_camp_inscricao_individual_([a-f0-9]{24})$/)?.[1];
  const campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato || campeonato.status !== "INSCRICOES_ABERTAS") return interaction.reply({ content: "Inscrições não estão abertas.", flags: 64 });
  await interaction.deferReply({ flags: 64 });
  try {
    const { inscreverCapitao } = require("./services/inscricao");
    const { time, dadosCapitao } = await inscreverCapitao({ guild: interaction.guild, member: interaction.member, campeonato });
    return interaction.editReply(embedInscricaoConfirmada({ time, capitao: dadosCapitao }));
  } catch (error) {
    if (error instanceof InscricaoError || error instanceof ValidacaoInscricaoError) return interaction.editReply({ content: error.message });
    console.error("[inscricao individual]", error);
    return interaction.editReply({ content: "Erro ao realizar inscrição." });
  }
}
async function onSubmitInscricao3v3TimeDiscord(interaction) {
  const campeonatoId = interaction.customId.match(/^modal_camp_inscricao_3v3_time_dc_([a-f0-9]{24})$/)?.[1];
  const campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato || campeonato.status !== "INSCRICOES_ABERTAS") return interaction.reply({ content: "Inscrições não estão abertas.", flags: 64 });
  await interaction.deferReply({ flags: 64 });
  try {
    const { inscreverTimeManual } = require("./services/inscricao");
    const nome_time = interaction.fields.getTextInputValue("nome_time");
    const capitao = interaction.fields.getTextInputValue("capitao");
    const jogador2 = interaction.fields.getTextInputValue("jogador2");
    const jogador3 = interaction.fields.getTextInputValue("jogador3");
    const { time } = await inscreverTimeManual({ guild: interaction.guild, campeonato, nome: nome_time, solicitanteId: interaction.user.id, jogadores: [
      { nickSnapshot: capitao.replace(/<@!?\d+>/g, '').trim() || interaction.user.username, contato: capitao.match(/\d{17,20}/) ? capitao : interaction.user.id },
      { nickSnapshot: jogador2.replace(/<@!?\d+>/g, '').trim() || 'Jogador 2', contato: jogador2 },
      { nickSnapshot: jogador3.replace(/<@!?\d+>/g, '').trim() || 'Jogador 3', contato: jogador3 }
    ] });
    return interaction.editReply({ content: `✅ Time **${time.nome}** inscrito.` });
  } catch (error) {
    if (error instanceof InscricaoError || error instanceof ValidacaoInscricaoError) return interaction.editReply({ content: error.message });
    console.error("[inscricao 3v3 dc]", error);
    return interaction.editReply({ content: "Erro ao realizar inscrição." });
  }
}
async function onSubmitInscricao3v3ExternoEtapa1(interaction) {
  const campeonatoId = interaction.customId.match(/^modal_camp_inscricao_3v3_externo_([a-f0-9]{24})_1$/)?.[1];
  const campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato || campeonato.status !== "INSCRICOES_ABERTAS") return interaction.reply({ content: "Inscrições não estão abertas.", flags: 64 });
  const nome_time = interaction.fields.getTextInputValue("nome_time");
  const nick_capitao = interaction.fields.getTextInputValue("nick_capitao");
  const contato_capitao = interaction.fields.getTextInputValue("contato_capitao");
  global.__inscricao3v3Ext = global.__inscricao3v3Ext || new Map();
  global.__inscricao3v3Ext.set(`${interaction.user.id}:${campeonato._id}`, { nome_time, nick_capitao, contato_capitao });
  const modal = new ModalBuilder()
    .setCustomId(`modal_camp_inscricao_3v3_externo_${campeonato._id}_2`)
    .setTitle("Inscrever Externo - 3v3 (Etapa 2)");
  modal.addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("nick_jogador2").setLabel("Nick do jogador 2").setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("contato_jogador2").setLabel("Nº ou nick Discord jogador 2").setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("nick_jogador3").setLabel("Nick do jogador 3").setStyle(TextInputStyle.Short).setRequired(true)),
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId("contato_jogador3").setLabel("Nº ou nick Discord jogador 3").setStyle(TextInputStyle.Short).setRequired(true))
  );
  return interaction.showModal(modal);
}
async function onSubmitInscricao3v3ExternoEtapa2(interaction) {
  const campeonatoId = interaction.customId.match(/^modal_camp_inscricao_3v3_externo_([a-f0-9]{24})_2$/)?.[1];
  const campeonato = await Campeonato.findById(campeonatoId);
  if (!campeonato || campeonato.status !== "INSCRICOES_ABERTAS") return interaction.reply({ content: "Inscrições não estão abertas.", flags: 64 });
  await interaction.deferReply({ flags: 64 });
  try {
    const { inscreverTimeManual } = require("./services/inscricao");
    global.__inscricao3v3Ext = global.__inscricao3v3Ext || new Map();
    const dados1 = global.__inscricao3v3Ext.get(`${interaction.user.id}:${campeonato._id}`) || {};
    const { time, pendenteRevisao } = await inscreverTimeManual({ guild: interaction.guild, campeonato, nome: dados1.nome_time || dados1.nick_capitao, solicitanteId: interaction.user.id, jogadores: [
      { nickSnapshot: dados1.nick_capitao, contato: dados1.contato_capitao },
      { nickSnapshot: interaction.fields.getTextInputValue("nick_jogador2"), contato: interaction.fields.getTextInputValue("contato_jogador2") },
      { nickSnapshot: interaction.fields.getTextInputValue("nick_jogador3"), contato: interaction.fields.getTextInputValue("contato_jogador3") }
    ] });
    global.__inscricao3v3Ext.delete(`${interaction.user.id}:${campeonato._id}`);
    return interaction.editReply({ content: pendenteRevisao ? `📝 Time **${time.nome}** pendente de revisão da organização.` : `✅ Time **${time.nome}** inscrito.` });
  } catch (error) {
    if (error instanceof InscricaoError || error instanceof ValidacaoInscricaoError) return interaction.editReply({ content: error.message });
    console.error("[inscricao 3v3 externo]", error);
    return interaction.editReply({ content: "Erro ao realizar inscrição." });
  }
}
