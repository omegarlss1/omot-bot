// Tela do Mural de Conquistas na ficha do perfil: categorias com acesas
// × apagadas, contador nas repetíveis e resumo ao selecionar. Efêmero,
// como o resto do perfil. Visual no padrão da casa: dourado ÔMEGA,
// moldura grega em texto (meandro) e barra de progresso.

const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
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
function buildMuralView({ targetId, nick, registros, categoriaNumero = 1, conquistaId = null }) {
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
    .setFooter({ text: 'ÔMEGA • escolha uma categoria e toque numa conquista pra ver o que ela é' });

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

  const selectConquista = new StringSelectMenuBuilder()
    .setCustomId(`select_mural_conquista_${targetId}`)
    .setPlaceholder('✨ Toque numa conquista pra ver o resumo')
    .addOptions(daCategoria.map((def) => ({
      label: `${registros.has(def.id) ? '✨' : '🔒'} ${def.nome}`.slice(0, 100),
      value: def.id,
      description: def.resumo.slice(0, 100),
      default: def.id === conquistaId
    })));

  return {
    embeds: [embed],
    components: [
      new ActionRowBuilder().addComponents(selectCategoria),
      new ActionRowBuilder().addComponents(selectConquista)
    ]
  };
}

module.exports = { buildMuralView, barraProgresso, linhaConquista };
