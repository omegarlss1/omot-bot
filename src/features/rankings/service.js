// Rankings por temporada — ano Ômega: 07/01 a 06/01 do ano seguinte.
//
// SEM PONTUAÇÃO PONDERADA (decisão de Alex em 20/12/2026: ranking
// pela soma dos feitos, sem peso inventado). Ordem: quantidade de
// vitórias em confrontos finalizados; desempate transparente por
// títulos, depois vices, depois confrontos disputados — tudo número
// real exibido na linha do membro. Só dados reais que o bot já
// guarda: partidas finalizadas/W.O., times e posição final.
// Jogador manual/WhatsApp sem vínculo Discord não entra com ID
// inventado: entra pelo discordVinculadoId quando vinculado.

function temporadaDe(data = new Date()) {
  const d = new Date(data);
  const ano = d.getUTCFullYear();
  const inicioAno = Date.UTC(ano, 0, 7);
  return d.getTime() >= inicioAno ? ano : ano - 1;
}

function janelaTemporada(temporada) {
  return {
    inicio: new Date(Date.UTC(temporada, 0, 7)),
    fim: new Date(Date.UTC(temporada + 1, 0, 7))
  };
}

function rotuloTemporada(temporada) {
  return `Temporada ${temporada} (07/01/${temporada}–06/01/${temporada + 1})`;
}

function idDiscordDoJogador(jogador) {
  if (!jogador) return null;
  if (jogador.discordVinculadoId) return String(jogador.discordVinculadoId);
  // userId manual embute telefone — nunca expor nem ranquear por ele.
  if (/^\d{15,20}$/.test(String(jogador.userId || ''))) return String(jogador.userId);
  return null;
}

// partidas: [{ vencedorId, timeA, timeB, status, criadoEm/updatedAt }]
// times: Map id -> { jogadores: [...] , posicaoFinal, campeonatoId }
// campeonatos: Map id -> { status, dataEvento/criadoEm }
// perfis: Map userId -> nick_principal
function calcularRanking({ partidas = [], times = new Map(), campeonatos = new Map(), perfis = new Map(), temporada, mapaPessoas = new Map() }) {
  const { inicio, fim } = janelaTemporada(temporada);
  const naJanela = (data) => {
    if (!data) return false;
    const t = new Date(data).getTime();
    return t >= inicio.getTime() && t < fim.getTime();
  };
  const porJogador = new Map();
  // Chave é a Pessoa Ômega quando há vínculo: secundária/troca de
  // conta não duplica posição nem racha histórico. Sem vínculo,
  // compatível com userId como antes.
  const chaveDe = (userId) => mapaPessoas.get(String(userId)) || String(userId);
  const linha = (userId, nick) => {
    const chave = chaveDe(userId);
    if (!porJogador.has(chave)) {
      porJogador.set(chave, {
        userId: String(userId), pessoaId: mapaPessoas.get(String(userId)) || null,
        nick: perfis.get(userId) || nick || null,
        vitorias: 0, participacoes: 0, titulos: 0, vices: 0
      });
    }
    const l = porJogador.get(chave);
    if (!l.nick && (perfis.get(userId) || nick)) l.nick = perfis.get(userId) || nick;
    return l;
  };

  for (const partida of partidas) {
    if (!['FINALIZADA', 'WO'].includes(partida.status)) continue;
    if (!naJanela(partida.updatedAt || partida.criadoEm)) continue;
    for (const timeId of [partida.timeA, partida.timeB]) {
      const time = times.get(String(timeId));
      if (!time) continue;
      const venceu = partida.vencedorId && String(partida.vencedorId) === String(timeId);
      const vistos = new Set();
      for (const jogador of time.jogadores || []) {
        const userId = idDiscordDoJogador(jogador);
        if (!userId || vistos.has(chaveDe(userId))) continue;
        vistos.add(chaveDe(userId));
        const l = linha(userId, jogador.nickSnapshot);
        l.participacoes += 1;
        if (venceu) l.vitorias += 1;
      }
    }
  }

  for (const time of times.values()) {
    if (!time.posicaoFinal) continue;
    const campeonato = campeonatos.get(String(time.campeonatoId));
    if (!campeonato || campeonato.status !== 'FINALIZADO') continue;
    if (!naJanela(campeonato.dataEvento || campeonato.updatedAt || campeonato.criadoEm)) continue;
    if (time.posicaoFinal !== 1 && time.posicaoFinal !== 2) continue;
    const vistosTitulo = new Set();
    for (const jogador of time.jogadores || []) {
      const userId = idDiscordDoJogador(jogador);
      if (!userId || vistosTitulo.has(chaveDe(userId))) continue;
      vistosTitulo.add(chaveDe(userId));
      const l = linha(userId, jogador.nickSnapshot);
      if (time.posicaoFinal === 1) l.titulos += 1;
      else l.vices += 1;
    }
  }

  const ordenado = [...porJogador.values()].sort((a, b) =>
    b.vitorias - a.vitorias
    || b.titulos - a.titulos
    || b.vices - a.vices
    || b.participacoes - a.participacoes
    || String(a.nick || '').localeCompare(String(b.nick || '')));
  // Posição exata sem teto; empate em todos os feitos divide a posição.
  let posicao = 0;
  ordenado.forEach((l, i) => {
    const anterior = ordenado[i - 1];
    if (!anterior
      || anterior.vitorias !== l.vitorias
      || anterior.titulos !== l.titulos
      || anterior.vices !== l.vices
      || anterior.participacoes !== l.participacoes) {
      posicao = i + 1;
    }
    l.posicao = posicao;
  });
  return ordenado;
}

function paginar(linhas, pagina = 0, porPagina = 10) {
  const totalPaginas = Math.max(1, Math.ceil(linhas.length / porPagina));
  const p = Math.min(Math.max(0, pagina), totalPaginas - 1);
  return {
    pagina: p,
    totalPaginas,
    itens: linhas.slice(p * porPagina, (p + 1) * porPagina)
  };
}

function paginaDoJogador(linhas, userId, porPagina = 10) {
  const idx = linhas.findIndex((l) => l.userId === String(userId) || (l.pessoaId && l.pessoaId === String(userId)));
  return idx < 0 ? 0 : Math.floor(idx / porPagina);
}

module.exports = {
  temporadaDe,
  janelaTemporada,
  rotuloTemporada,
  idDiscordDoJogador,
  calcularRanking,
  paginar,
  paginaDoJogador
};
