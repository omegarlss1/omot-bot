// Tela do Mural de Conquistas na ficha do perfil: a página do álbum é a
// vitrine visual e, junto dela, o texto diz direto o que o membro já
// cumpriu (nome + resumo + xN) e o que ainda falta — sem clicar em nada
// para descobrir o que a conquista fala (decisão de Alex, 20/12/2026).
// Efêmero, como o resto do perfil. Visual no padrão da casa: dourado
// ÔMEGA, moldura grega em texto (meandro) e barra de progresso.

const { EmbedBuilder, ActionRowBuilder, StringSelectMenuBuilder } = require('discord.js');
const { CONQUISTAS, CATEGORIAS, conquistasDaCategoria } = require('./catalogo');

const OURO_OMEGA = '#FFD700';
const MEANDRO = '𖦏'.repeat(24);
const LIMITE_DESCRICAO = 4096; // limite do embed do Discord

function barraProgresso(acesas, total) {
  const pct = total ? Math.round((acesas / total) * 100) : 0;
  const cheios = Math.round(pct / 5);
  return `${'█'.repeat(cheios)}${'░'.repeat(20 - cheios)} ${acesas}/${total} (${pct}%)`;
}

function seloRepetida(def, registro) {
  return def.repetivel && registro ? ` **x${Number(registro.contador) || 1}**` : '';
}

function linhaCumprida(def, registro) {
  return `✨ **${def.nome}**${seloRepetida(def, registro)} — ${def.resumo}`;
}

function linhaFalta(def, comResumo) {
  return comResumo ? `🔒 ${def.nome} — ${def.resumo}` : `🔒 ${def.nome}`;
}

// Texto da página: cumpridas com resumo sempre; faltantes com resumo de
// uma linha enquanto couber no limite do embed (na prática cabe em todas
// as categorias; o corte é só rede de segurança).
function montarTextoMural({ nick, registros, categoriaNumero = 1 }) {
  const acesas = CONQUISTAS.filter((c) => registros.has(c.id)).length;
  const categoria = CATEGORIAS.find((c) => c.numero === Number(categoriaNumero)) || CATEGORIAS[0];
  const daCategoria = conquistasDaCategoria(categoria.numero);
  const cumpridas = daCategoria.filter((d) => registros.has(d.id));
  const faltam = daCategoria.filter((d) => !registros.has(d.id));

  const montar = (resumoFaltam) => [
    MEANDRO,
    `Ω **${acesas} de ${CONQUISTAS.length} conquistas acesas** na arena da ÔMEGA.`,
    barraProgresso(acesas, CONQUISTAS.length),
    '',
    `**${categoria.numero}. ${categoria.nome}** — ${cumpridas.length}/${daCategoria.length} nesta página`,
    '',
    `**✨ Já cumpridas nesta página (${cumpridas.length})**`,
    cumpridas.length
      ? cumpridas.map((def) => linhaCumprida(def, registros.get(def.id))).join('\n')
      : 'Nenhuma ainda — a primeira figurinha está logo ali.',
    '',
    `**🔒 Ainda faltam (${faltam.length})**`,
    faltam.length
      ? faltam.map((def) => linhaFalta(def, resumoFaltam)).join('\n')
      : 'Página completa! 🏆',
    MEANDRO
  ].join('\n');

  let texto = montar(true);
  if (texto.length > LIMITE_DESCRICAO) texto = montar(false);
  if (texto.length > LIMITE_DESCRICAO) texto = `${texto.slice(0, LIMITE_DESCRICAO - 1)}…`;
  return texto;
}

function buildMuralView({ targetId, nick, registros, categoriaNumero = 1 }) {
  const embed = new EmbedBuilder()
    .setTitle(`🏛️ MURAL DE CONQUISTAS • ${String(nick || 'Jogador').toUpperCase()}`)
    .setColor(OURO_OMEGA)
    .setDescription(montarTextoMural({ nick, registros, categoriaNumero }))
    .setFooter({ text: 'ÔMEGA • troque a categoria abaixo para virar a página do álbum' });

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

  // Sem botões de conquista: só o seletor de categoria (as abas do
  // perfil entram depois, na interação).
  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(selectCategoria)]
  };
}

module.exports = { buildMuralView, montarTextoMural, barraProgresso };
