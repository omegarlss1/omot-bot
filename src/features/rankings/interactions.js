const {
  ActionRowBuilder, EmbedBuilder, ButtonBuilder, ButtonStyle
} = require('discord.js');
const Partida = require('../../db/models/partida');
const Time = require('../../db/models/time');
const Campeonato = require('../../db/models/campeonato');
const PerfilMembro = require('../../db/models/perfilMembro');
const RankingTemporada = require('../../db/models/rankingTemporada');
const { responderEfemero } = require('../hub/efemero');
const { mapaPessoasDiscord, pessoaDoDiscord } = require('../identidade/service');
const {
  temporadaDe, rotuloTemporada, calcularRanking, paginar, paginaDoJogador
} = require('./service');

const COR_OMEGA = 0xC9A227;
const POR_PAGINA = 10;

async function carregarRanking(guildId, temporada) {
  // Temporada encerrada arquivada vira histórico estável.
  if (temporada < temporadaDe()) {
    const snapshot = await RankingTemporada.findOne({ guildId, temporada }).lean().catch(() => null);
    // Snapshot antigo com pontos ponderados (pré-20/12/2026) não vale:
    // recalcula dos feitos reais e sobrescreve o arquivo abaixo.
    const snapshotValido = snapshot?.linhas?.length
      && snapshot.linhas.every((l) => typeof l.vices === 'number' && !('pontos' in l));
    if (snapshotValido) return snapshot.linhas;
  }
  const [partidas, times, campeonatos, perfis] = await Promise.all([
    Partida.find({ guildId, status: { $in: ['FINALIZADA', 'WO'] } }).lean(),
    Time.find({ guildId }).lean(),
    Campeonato.find({ guildId }).lean(),
    PerfilMembro.find({ guildId }).select('userId nick_principal').lean()
  ]);
  const mapaPessoas = await mapaPessoasDiscord({ guildId }).catch(() => new Map());
  const linhas = calcularRanking({ mapaPessoas,
    partidas,
    times: new Map(times.map((t) => [String(t._id), t])),
    campeonatos: new Map(campeonatos.map((c) => [String(c._id), c])),
    perfis: new Map(perfis.map((p) => [String(p.userId), p.nick_principal])),
    temporada
  });
  if (temporada < temporadaDe() && linhas.length) {
    await RankingTemporada.findOneAndUpdate(
      { guildId, temporada },
      { guildId, temporada, linhas, arquivadoEm: new Date() },
      { upsert: true }
    ).catch(() => null);
  }
  return linhas;
}

function medalha(posicao) {
  return { 1: '🥇', 2: '🥈', 3: '🥉' }[posicao] || '•';
}

function buildRanking(linhas, { temporada, pagina = 0, userId, pessoaId = null }) {
  const { pagina: p, totalPaginas, itens } = paginar(linhas, pagina, POR_PAGINA);
  const ehMinha = (l) => l.userId === String(userId) || (pessoaId && l.pessoaId === pessoaId);
  const minha = linhas.find(ehMinha);
  const corpo = itens.length
    ? itens.map((l) => {
      const eu = ehMinha(l) ? ' ◀ você' : '';
      const feitos = [
        l.titulos ? `${l.titulos} título(s)` : null,
        l.vices ? `${l.vices} vice(s)` : null,
        `${l.participacoes} confronto(s)`
      ].filter(Boolean).join(' · ');
      return `${medalha(l.posicao)} **${l.posicao}º** ${l.nick || `<@${l.userId}>`} — **${l.vitorias} vitória(s)** (${feitos})${eu}`;
    }).join('\n')
    : 'Nenhum confronto oficial registrado nesta temporada ainda. O primeiro campeonato abre a tabela! Ω';
  const embed = new EmbedBuilder()
    .setTitle(`📊 Rankings — ${rotuloTemporada(temporada)}`)
    .setColor(COR_OMEGA)
    .setDescription([
      minha
        ? `🎯 **Sua posição: ${minha.posicao}º de ${linhas.length}** — ${minha.vitorias} vitória(s) · ${minha.titulos || 0} título(s) · ${minha.participacoes} confronto(s)`
        : '🎯 Você ainda não entrou nesta temporada — joga um campeonato oficial pra aparecer na tabela.',
      '',
      corpo
    ].join('\n'))
    .setFooter({ text: `ÔMEGA • página ${p + 1}/${totalPaginas} • ordem: vitórias, desempate títulos → vices → confrontos` });

  const atual = temporadaDe();
  const botoes = [
    new ButtonBuilder().setCustomId(`ranking_pagina_${temporada}_${p - 1}`)
      .setLabel('◀ Anterior').setStyle(ButtonStyle.Secondary).setDisabled(p <= 0),
    new ButtonBuilder().setCustomId(`ranking_minha_${temporada}`)
      .setLabel('Minha posição').setEmoji('🎯').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`ranking_pagina_${temporada}_${p + 1}`)
      .setLabel('Próxima ▶').setStyle(ButtonStyle.Secondary).setDisabled(p >= totalPaginas - 1),
    new ButtonBuilder().setCustomId(`ranking_pagina_${temporada - 1}_0`)
      .setLabel('Temporada anterior').setEmoji('🕰️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`ranking_pagina_${atual}_0`)
      .setLabel('Temporada atual').setEmoji('📊').setStyle(ButtonStyle.Secondary)
      .setDisabled(temporada === atual)
  ];
  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(botoes)]
  };
}

async function mostrar(interaction, temporada, pagina) {
  const linhas = await carregarRanking(interaction.guildId, temporada);
  const pessoaId = await pessoaDoDiscord({ guildId: interaction.guildId, discordId: interaction.user.id }).catch(() => null);
  return responderEfemero(interaction, buildRanking(linhas, {
    temporada, pagina, userId: interaction.user.id, pessoaId
  }));
}

async function onRankings(interaction) {
  return mostrar(interaction, temporadaDe(), 0);
}

async function onPagina(interaction) {
  const [, , temporada, pagina] = interaction.customId.split('_');
  return mostrar(interaction, Number(temporada), Number(pagina));
}

async function onMinhaPosicao(interaction) {
  const temporada = Number(interaction.customId.split('_')[2]);
  const linhas = await carregarRanking(interaction.guildId, temporada);
  return responderEfemero(interaction, buildRanking(linhas, {
    temporada,
    pagina: paginaDoJogador(linhas, (await pessoaDoDiscord({ guildId: interaction.guildId, discordId: interaction.user.id }).catch(() => null)) || interaction.user.id, POR_PAGINA),
    userId: interaction.user.id,
    pessoaId: await pessoaDoDiscord({ guildId: interaction.guildId, discordId: interaction.user.id }).catch(() => null)
  }));
}

function register(registry) {
  registry.button('hub_btn_rankings', onRankings);
  registry.button(/^ranking_pagina_\d+_-?\d+$/, onPagina);
  registry.button(/^ranking_minha_\d+$/, onMinhaPosicao);
}

module.exports = { register, buildRanking, carregarRanking };
