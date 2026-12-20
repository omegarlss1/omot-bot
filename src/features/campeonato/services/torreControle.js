// Torre de controle do organizador: funções puras (sem Discord/Mongo)
// para progresso, fila de atenção, decisão de check-in vencido e paginação.
// Regras de Alex (20/12/2026): x1 Discord ausente = W.O.; x1 WhatsApp/manual
// ausente = revisão/contato, nunca W.O. automático; dupla ausência = revisão;
// 2x2+ o capitão confirma pelo time inteiro.

const PRIORIDADE = {
  disputa: 1,
  wo_revisao: 2,
  checkin_vencendo: 3,
  placar_parado: 4,
  ajuda: 5,
  time_incompleto: 6,
  inscricao_revisao: 7
};

function capitaoDoTime(time) {
  if (!time) return null;
  const jogadores = time.jogadores || [];
  return jogadores.find((j) => j.userId === time.capitaoId)
    || jogadores.find((j) => j.isCapitao)
    || jogadores[0]
    || null;
}

function origemLado(time) {
  const capitao = capitaoDoTime(time);
  if (!capitao) return 'DESCONHECIDA';
  if (capitao.origem === 'WHATSAPP' || String(capitao.userId || '').startsWith('MANUAL_WHATSAPP_')) return 'WHATSAPP';
  return 'DISCORD';
}

function rotuloRegraCheckIn(campeonato, time) {
  const origem = origemLado(time);
  const jogadoresPorTime = Number(campeonato?.maxJogadoresPorTime) || 1;
  if (jogadoresPorTime > 1) {
    return origem === 'WHATSAPP'
      ? 'WhatsApp — capitão confirma por procuração registrada'
      : 'Discord — capitão confirma pelo time inteiro';
  }
  return origem === 'WHATSAPP'
    ? 'WhatsApp — aguardando contato/revisão (sem W.O. automático)'
    : 'Discord — W.O. automático ao vencer a tolerância';
}

function decidirCheckInVencido({ campeonato, partida, timeA, timeB, agora = new Date() }) {
  if (!partida || partida.status !== 'AGUARDANDO_CHECKIN') return { acao: 'sem_acao', motivo: 'Partida não aguarda check-in.' };
  const fezA = Boolean(partida.checkIns?.timeA?.fez);
  const fezB = Boolean(partida.checkIns?.timeB?.fez);
  if (fezA && fezB) return { acao: 'pronta', motivo: 'Os dois lados confirmaram.' };
  const fim = partida.janelaCheckIn?.fim ? new Date(partida.janelaCheckIn.fim) : null;
  if (!fim || agora <= fim) return { acao: 'aguardando', motivo: 'Janela de check-in ainda aberta.' };
  if (!fezA && !fezB) {
    return { acao: 'revisao_dupla', motivo: 'Dupla ausência: ninguém confirmou. Revisão do organizador, sem premiar ausência.' };
  }
  const ladoAusente = fezA ? 'B' : 'A';
  const timeAusente = fezA ? timeB : timeA;
  const vencedorLado = fezA ? 'A' : 'B';
  const jogadoresPorTime = Number(campeonato?.maxJogadoresPorTime) || 1;
  if (jogadoresPorTime === 1 && origemLado(timeAusente) === 'DISCORD') {
    return {
      acao: 'wo_automatico',
      vencedorLado,
      ladoAusente,
      motivo: 'x1 Discord sem check-in após a tolerância: W.O. pela regra do campeonato.'
    };
  }
  return {
    acao: 'revisao_manual',
    vencedorLado,
    ladoAusente,
    motivo: jogadoresPorTime === 1
      ? 'x1 WhatsApp/manual sem check-in: contato/revisão ou procuração antes de decidir.'
      : 'Capitão não confirmou pelo time: contato/revisão do organizador.'
  };
}

function nomeTime(time, padrao = 'A definir') {
  return time?.nome || capitaoDoTime(time)?.nickSnapshot || padrao;
}

function filaAtencao({ campeonato, times = [], partidas = [], ajudas = [], agora = new Date() }) {
  const timesPorId = new Map(times.map((t) => [String(t._id), t]));
  const alertas = [];
  for (const partida of partidas) {
    const timeA = timesPorId.get(String(partida.timeA || ''));
    const timeB = timesPorId.get(String(partida.timeB || ''));
    const confronto = `${nomeTime(timeA)} x ${nomeTime(timeB)}`;
    if (partida.status === 'EM_DISPUTA_ORGANIZADOR') {
      alertas.push({
        tipo: 'disputa', prioridade: PRIORIDADE.disputa, partidaId: String(partida._id),
        titulo: `⚖️ ${confronto} — placar em disputa`,
        detalhe: 'Contestação aguardando decisão do organizador.',
        acoes: ['abrir_partida', 'ver_prints', 'ajustar_placar']
      });
      continue;
    }
    if (partida.status === 'AGUARDANDO_CHECKIN' && partida.timeA && partida.timeB) {
      const decisao = decidirCheckInVencido({ campeonato, partida, timeA, timeB, agora });
      const fim = partida.janelaCheckIn?.fim ? new Date(partida.janelaCheckIn.fim) : null;
      const faltamMin = fim ? Math.ceil((fim - agora) / 60000) : null;
      if (decisao.acao === 'wo_automatico' || decisao.acao === 'revisao_manual' || decisao.acao === 'revisao_dupla') {
        alertas.push({
          tipo: 'wo_revisao', prioridade: PRIORIDADE.wo_revisao, partidaId: String(partida._id),
          titulo: `🚫 ${confronto} — check-in vencido`,
          detalhe: decisao.motivo,
          acoes: decisao.acao === 'wo_automatico'
            ? ['registrar_wo', 'estender_prazo', 'abrir_partida']
            : ['chamar_capitaes', 'checkin_manual', 'estender_prazo', 'revisar_wo']
        });
      } else if (decisao.acao === 'aguardando' && faltamMin !== null && faltamMin <= 5
        && !(partida.checkIns?.timeA?.fez && partida.checkIns?.timeB?.fez)) {
        const faltando = [
          partida.checkIns?.timeA?.fez ? null : `${nomeTime(timeA)} (${rotuloRegraCheckIn(campeonato, timeA)})`,
          partida.checkIns?.timeB?.fez ? null : `${nomeTime(timeB)} (${rotuloRegraCheckIn(campeonato, timeB)})`
        ].filter(Boolean).join(' · ');
        alertas.push({
          tipo: 'checkin_vencendo', prioridade: PRIORIDADE.checkin_vencendo, partidaId: String(partida._id),
          titulo: `⏰ ${confronto} — check-in vence em ${Math.max(0, faltamMin)} min`,
          detalhe: `Falta confirmar: ${faltando}`,
          acoes: ['chamar_capitaes', 'estender_prazo', 'abrir_partida']
        });
      }
    }
    if (partida.status === 'AGUARDANDO_VALIDACAO') {
      alertas.push({
        tipo: 'placar_parado', prioridade: PRIORIDADE.placar_parado, partidaId: String(partida._id),
        titulo: `🧾 ${confronto} — placar aguardando validação`,
        detalhe: 'Um lado enviou o placar; o outro precisa validar ou contestar.',
        acoes: ['abrir_partida', 'chamar_capitaes']
      });
    }
  }
  for (const ajuda of ajudas.filter((a) => a.status === 'ABERTA')) {
    alertas.push({
      tipo: 'ajuda', prioridade: PRIORIDADE.ajuda, ajudaId: String(ajuda._id),
      titulo: `🆘 Ajuda aberta — ${ajuda.categoria || 'geral'}`,
      detalhe: ajuda.resumo || 'Jogador aguardando organizador.',
      acoes: ['abrir_ajuda', 'resolver_ajuda']
    });
  }
  const jogadoresPorTime = Number(campeonato?.maxJogadoresPorTime) || 1;
  if (jogadoresPorTime > 1) {
    for (const time of times) {
      const titulares = (time.jogadores || []).filter((j) => !j.isSubstituto).length;
      if (titulares < jogadoresPorTime) {
        alertas.push({
          tipo: 'time_incompleto', prioridade: PRIORIDADE.time_incompleto, timeId: String(time._id),
          titulo: `👥 ${nomeTime(time)} — time incompleto (${titulares}/${jogadoresPorTime})`,
          detalhe: 'Falta completar a formação antes de gerar partidas.',
          acoes: ['gerenciar_times']
        });
      }
    }
  }
  for (const time of times.filter((t) => t.statusInscricao === 'PENDENTE_REVISAO')) {
    alertas.push({
      tipo: 'inscricao_revisao', prioridade: PRIORIDADE.inscricao_revisao, timeId: String(time._id),
      titulo: `📝 ${nomeTime(time)} — inscrição pendente de revisão`,
      detalhe: time.revisaoMotivo || 'Possível duplicidade ou rank a confirmar.',
      acoes: ['aprovar_inscricao', 'recusar_inscricao']
    });
  }
  return alertas.sort((a, b) => a.prioridade - b.prioridade);
}

function resumoTorre({ campeonato, times = [], partidas = [], ajudas = [], agora = new Date() }) {
  const concluidas = partidas.filter((p) => ['FINALIZADA', 'WO'].includes(p.status)).length;
  const aoVivo = partidas.filter((p) => p.status === 'AGUARDANDO_PLACAR').length;
  const checkin = partidas.filter((p) => p.status === 'AGUARDANDO_CHECKIN' && p.timeA && p.timeB).length;
  const validar = partidas.filter((p) => p.status === 'AGUARDANDO_VALIDACAO').length;
  const alertas = filaAtencao({ campeonato, times, partidas, ajudas, agora });
  let proximaAcao = 'Aguardar o fluxo andar.';
  if (campeonato.status === 'INSCRICOES_ABERTAS') {
    proximaAcao = times.length
      ? 'Aguardar inscrições ou encerrar e gerar as partidas.'
      : 'Divulgar o campeonato: ainda não há inscritos.';
  } else if (alertas.length) proximaAcao = `Resolver: ${alertas[0].titulo}`;
  else if (partidas.length && concluidas === partidas.length) proximaAcao = 'Todas as partidas concluídas: revisar e finalizar.';
  else if (aoVivo || checkin) proximaAcao = 'Acompanhar partidas em andamento.';
  return {
    progresso: { concluidas, total: partidas.length, times: times.length },
    agora: { aoVivo, checkin, validar, alertas: alertas.length },
    alertas,
    proximaAcao
  };
}

function paginar(itens, pagina = 1, porPagina = 10) {
  const total = itens.length;
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  const paginaAtual = Math.min(Math.max(1, Number(pagina) || 1), totalPaginas);
  const inicio = (paginaAtual - 1) * porPagina;
  return {
    itens: itens.slice(inicio, inicio + porPagina),
    pagina: paginaAtual,
    totalPaginas,
    total,
    temAnterior: paginaAtual > 1,
    temProxima: paginaAtual < totalPaginas
  };
}

function mascararTelefone(telefone) {
  const digitos = String(telefone || '').replace(/\D/g, '');
  if (digitos.length < 4) return '•••';
  return `••• ••••-${digitos.slice(-4)}`;
}

function textoWhatsApp({ campeonato, partida, time, adversario, acao = 'check-in' }) {
  const horario = partida?.estimatedStartAt
    ? new Date(partida.estimatedStartAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    : 'horário a confirmar';
  return `Ômega — ${campeonato?.nome || 'campeonato'}: ${nomeTime(time)} x ${nomeTime(adversario)}, ${horario} (Brasília). `
    + (acao === 'check-in'
      ? 'Confirma presença respondendo aqui, por favor. Se não puder jogar, avisa a organização o quanto antes.'
      : 'A organização precisa da sua resposta sobre esta partida. Responde aqui, por favor.');
}

function normalizarNick(nick) {
  return String(nick || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function detectarDuplicidadeManual(times, { telefone, nick }) {
  const tel = String(telefone || '').replace(/\D/g, '');
  const nickNorm = normalizarNick(nick);
  for (const time of times) {
    for (const jogador of time.jogadores || []) {
      if (tel && String(jogador.telefone || '').replace(/\D/g, '') === tel) {
        return { tipo: 'telefone', timeId: String(time._id), nick: jogador.nickSnapshot };
      }
    }
  }
  for (const time of times) {
    for (const jogador of time.jogadores || []) {
      if (nickNorm && normalizarNick(jogador.nickSnapshot) === nickNorm) {
        return { tipo: 'nick', timeId: String(time._id), nick: jogador.nickSnapshot };
      }
    }
  }
  return null;
}

module.exports = {
  detectarDuplicidadeManual,
  capitaoDoTime,
  origemLado,
  rotuloRegraCheckIn,
  decidirCheckInVencido,
  filaAtencao,
  resumoTorre,
  paginar,
  mascararTelefone,
  textoWhatsApp,
  nomeTime
};
