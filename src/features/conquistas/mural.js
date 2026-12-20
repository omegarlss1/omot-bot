// Tela do Mural de Conquistas na ficha do perfil: categorias com acesas
// × apagadas, contador nas repetíveis e resumo ao selecionar. Efêmero,
// como o resto do perfil. Visual no padrão da casa: dourado ÔMEGA,
// moldura grega em texto (meandro) e barra de progresso.

const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { CONQUISTAS, CATEGORIAS, conquistaPorId, conquistasDaCategoria } = require('./catalogo');

const OURO_OMEGA = '#FFD700';
const MEANDRO = '𖦏'.repeat(24);

function barraProgresso(acesas, total) {
  const pct = total ? Math.round((acesas / total) * 100) : 0;
  const cheios = Math.round(pct / 5);
  return `${'█'.repeat(cheios)}${'░'.repeat(20 - cheios)} ${acesas}/${total} (${pct}%)`;
}

function linhaConquista(def, registro) {
  if (!registro) return `🔒 ~~${def.nome}~~`;
  const contador = def.repetivel && Number(registro.contador) > 1 ? ` **x${registro.contador}**` : '';
  return `✨ **${def.nome}**${contador}`;
}

// registros: Map conquistaId -> documento (contador, datas, evidência)
const BOTOES_POR_SUBPAGINA = 8;

function nomeCurtoBotao(nome) {
  const limpo = String(nome || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  return limpo.length > 16 ? `${limpo.slice(0, 15).trimEnd()}…` : limpo;
}

function buildMuralView({ targetId, nick, registros, categoriaNumero = 1, conquistaId = null, subpagina = 0 }) {
  const acesas = CONQUISTAS.filter((c) => registros.has(c.id)).length;
  const daCategoria = conquistasDaCategoria(categoriaNumero);
  const categoria = CATEGORIAS.find((c) => c.numero === Number(categoriaNumero)) || CATEGORIAS[0];
  const acesasCategoria = daCategoria.filter((c) => registros.has(c.id)).length;

  const embed = new EmbedBuilder()
    .setTitle(`🏛️ MURAL DE CONQUISTAS • ${String(nick || 'Jogador').toUpperCase()}`)
    .setColor(OURO_OMEGA)
    .setDescription([
      MEANDRO,
      `Ω **${acesas} de ${CONQUISTAS.length} conquistas acesas** na arena da ÔMEGA.`,
      barraProgresso(acesas, CONQUISTAS.length),
      '',
      `**${categoria.numero}. ${categoria.nome}** — ${acesasCategoria}/${daCategoria.length} acesas`,
      daCategoria.map((def) => linhaConquista(def, registros.get(def.id))).join('\n'),
      MEANDRO
    ].join('\n'))
    .setFooter({ text: 'ÔMEGA • toque num botão abaixo pra ver o resumo da conquista' });

  const selecionada = conquistaId ? conquistaPorId(conquistaId) : null;
  if (selecionada) {
    const registro = registros.get(selecionada.id);
    const quando = registro?.primeiraVezEm
      ? `\nAcendeu em <t:${Math.floor(new Date(registro.primeiraVezEm).getTime() / 1000)}:d>`
        + (selecionada.repetivel && Number(registro.contador) > 1 ? ` · **x${registro.contador}** no total` : '')
      : '\nAinda apagada — o caminho está aí em cima.';
    embed.addFields({
      name: `${registro ? '✨' : '🔒'} ${selecionada.nome}`,
      value: `${selecionada.resumo}${quando}`.slice(0, 1024)
    });
  }

  const selectCategoria = new StringSelectMenuBuilder()
    .setCustomId(`select_mural_categoria_${targetId}`)
    .setPlaceholder('🏛️ Escolha a categoria do mural')
    .addOptions(CATEGORIAS.map((c) => {
      const total = conquistasDaCategoria(c.numero).length;
      const feitas = conquistasDaCategoria(c.numero).filter((d) => registros.has(d.id)).length;
      return {
        label: `${c.numero}. ${c.nome}`.slice(0, 100),
        value: String(c.numero),
        description: `${feitas}/${total} acesas`,
        default: c.numero === Number(categoriaNumero)
      };
    }));

  // Botões diretos por conquista (1 toque = resumo), sem dropdown.
  // 8 por subpágina em 2 fileiras de 4: com o seletor de categoria, a
  // paginação (quando a categoria passa de 8) e as abas do perfil,
  // a tela fecha em no máximo 5 rows, o limite do Discord.
  const totalSubpaginas = Math.max(1, Math.ceil(daCategoria.length / BOTOES_POR_SUBPAGINA));
  const sub = Math.min(Math.max(0, Number(subpagina) || 0), totalSubpaginas - 1);
  const visiveis = daCategoria.slice(sub * BOTOES_POR_SUBPAGINA, (sub + 1) * BOTOES_POR_SUBPAGINA);
  const botoes = visiveis.map((def) => new ButtonBuilder()
    .setCustomId(`btn_mural_conquista_${targetId}_${def.id}`)
    .setLabel(`${String(def.numero).padStart(2, '0')} ${registros.has(def.id) ? '✨' : '🔒'} ${nomeCurtoBotao(def.nome)}`)
    .setStyle(def.id === conquistaId
      ? ButtonStyle.Primary
      : (registros.has(def.id) ? ButtonStyle.Success : ButtonStyle.Secondary)));
  const linhasBotoes = [];
  for (let i = 0; i < botoes.length; i += 4) {
    linhasBotoes.push(new ActionRowBuilder().addComponents(botoes.slice(i, i + 4)));
  }
  if (totalSubpaginas > 1) {
    linhasBotoes.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_mural_pagina_${targetId}_${categoria.numero}_${Math.max(0, sub - 1)}`)
        .setLabel('◀ Anteriores').setStyle(ButtonStyle.Secondary).setDisabled(sub === 0),
      new ButtonBuilder()
        .setCustomId(`btn_mural_pagina_info_${targetId}`)
        .setLabel(`Conquistas ${sub + 1}/${totalSubpaginas}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`btn_mural_pagina_${targetId}_${categoria.numero}_${Math.min(totalSubpaginas - 1, sub + 1)}`)
        .setLabel('Próximas ▶').setStyle(ButtonStyle.Secondary).setDisabled(sub === totalSubpaginas - 1)
    ));
  }

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(selectCategoria),
      ...linhasBotoes
    ]
  };
}

module.exports = { buildMuralView, barraProgresso, linhaConquista, BOTOES_POR_SUBPAGINA };
