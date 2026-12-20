// Rankings por temporada — ano Ômega: 07/01 a 06/01 do ano seguinte.
//
// PONTUAÇÃO (proposta documentada, aguardando crivo de Alex — não é
// regra silenciosa): participação em confronto finalizado = 1 ponto;
// vitória no confronto = +3; título de campeonato oficial = +10;
// vice = +5; semifinal (3º/4º) = +2. Só dados reais que o bot já
// guarda: partidas finalizadas/W.O., times e posição final.
// Jogador manual/WhatsApp sem vínculo Discord não entra com ID
// inventado: entra pelo discordVinculadoId quando vinculado.

const PONTOS = {
  participacao: 1,
  vitoria: 3,
  titulo: 10,
  vice: 5,
  semifinal: 2
};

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
function calcularRanking({ partidas = [], times = new Map(), campeonatos = new Map(), perfis = new Map(), temporada }) {
  const { inicio, fim } = janelaTemporada(temporada);
  const naJanela = (data) => {
    if (!data) return false;
    const t = new Date(data).getTime();
    return t >= inicio.getTime() && t < fim.getTime();
  };
  const porJogador = new Map();
  const linha = (userId, nick) => {
    if (!porJogador.has(userId)) {
      porJogador.set(userId, {
        userId, nick: perfis.get(userId) || nick || null,
        pontos: 0, vitorias: 0, participacoes: 0, titulos: 0
      });
    }
    return porJogador.get(userId);
  };

  for (const partida of partidas) {
    if (!['FINALIZADA', 'WO'].includes(partida.status)) continue;
    if (!naJanela(partida.updatedAt || partida.criadoEm)) continue;
    for (const timeId of [partida.timeA, partida.timeB]) {
      const time = times.get(String(timeId));
      if (!time) continue;
      const venceu = partida.vencedorId && String(partida.vencedorId) === String(timeId);
      for (const jogador of time.jogadores || []) {
        const userId = idDiscordDoJogador(jogador);
        if (!userId) continue;
        const l = linha(userId, jogador.nickSnapshot);
        l.participacoes += 1;
        l.pontos += PONTOS.participacao;
        if (venceu) {
          l.vitorias += 1;
          l.pontos += PONTOS.vitoria;
        }
      }
    }
  }

  for (const time of times.values()) {
    if (!time.posicaoFinal) continue;
    const campeonato = campeonatos.get(String(time.campeonatoId));
    if (!campeonato || campeonato.status !== 'FINALIZADO') continue;
    if (!naJanela(campeonato.dataEvento || campeonato.updatedAt || campeonato.criadoEm)) continue;
    const bonus = time.posicaoFinal === 1 ? PONTOS.titulo
      : time.posicaoFinal === 2 ? PONTOS.vice
        : (time.posicaoFinal === 3 || time.posicaoFinal === 4) ? PONTOS.semifinal : 0;
    if (!bonus) continue;
    for (const jogador of time.jogadores || []) {
      const userId = idDiscordDoJogador(jogador);
      if (!userId) continue;
      const l = linha(userId, jogador.nickSnapshot);
      l.pontos += bonus;
      if (time.posicaoFinal === 1) l.titulos += 1;
    }
  }

  const ordenado = [...porJogador.values()].sort((a, b) =>
    b.pontos - a.pontos
    || b.vitorias - a.vitorias
    || b.titulos - a.titulos
    || b.participacoes - a.participacoes
    || String(a.nick || '').localeCompare(String(b.nick || '')));
  // Posição exata sem teto; empate de pontos/vitórias divide a posição.
  let posicao = 0;
  ordenado.forEach((l, i) => {
    const anterior = ordenado[i - 1];
    if (!anterior || anterior.pontos !== l.pontos || anterior.vitorias !== l.vitorias) {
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
  const idx = linhas.findIndex((l) => l.userId === String(userId));
  return idx < 0 ? 0 : Math.floor(idx / porPagina);
}

module.exports = {
  PONTOS,
  temporadaDe,
  janelaTemporada,
  rotuloTemporada,
  idDiscordDoJogador,
  calcularRanking,
  paginar,
  paginaDoJogador
};
