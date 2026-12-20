// Interações do Álbum de Conquistas: aba na ficha do perfil e seletor de
// categoria (página do álbum + texto das cumpridas/faltantes trocam
// juntos, sem clique por conquista). Ao abrir, faz o catch-up das automáticas fáceis
// (ficha completa, títulos/edições do histórico, anos de casa, booster) e
// migra o campo legado `selos`. Tudo efêmero, como o resto do perfil.

const PerfilMembro = require('../../db/models/perfilMembro');
const { AttachmentBuilder } = require('discord.js');
const { responderEfemero, mensagemEhEfemera } = require('../hub/efemero');
const { montarPaginaAlbum } = require('./album');
const { buildNavegacaoNichosPerfil, obterNomeExibicao } = require('../perfil/embeds');
const { compactarLinhasComponentes } = require('../perfil/modals');
const { buildMuralView } = require('./mural');
const {
  avaliarConquistas,
  listarConquistasDoMembro,
  registrarConquista,
  selosParaConquistas
} = require('./motor');

async function catchUpAutomatico(interaction, targetId, perfil, membro) {
  if (perfil) {
    await avaliarConquistas(interaction.guildId, targetId, {
      tipo: 'perfil',
      perfil,
      entrouEm: membro?.joinedAt || null
    });
    const idsSelos = selosParaConquistas(perfil.selos);
    if (idsSelos.length) {
      for (const conquistaId of idsSelos) {
        await registrarConquista({
          guildId: interaction.guildId, userId: targetId, conquistaId, origem: 'migracao-selos'
        }).catch(() => null);
      }
      await PerfilMembro.updateOne(
        { guildId: interaction.guildId, userId: targetId },
        { $set: { selos: [] } }
      ).catch(() => null);
    }
  }
  if (membro?.premiumSince) {
    await avaliarConquistas(interaction.guildId, targetId, {
      tipo: 'booster',
      premiumSince: membro.premiumSince
    });
  }
}

async function renderizarMural(interaction, targetId, { categoriaNumero = 1 } = {}) {
  // A página do álbum é imagem montada na hora: defere antes para nunca
  // estourar o prazo da interação (followUp/update efêmero depois).
  if (!interaction.deferred && !interaction.replied) {
    if (mensagemEhEfemera(interaction.message)) await interaction.deferUpdate().catch(() => null);
    else await interaction.deferReply({ flags: 64 }).catch(() => null);
  }
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: targetId }).lean();
  const membro = await interaction.guild.members.fetch(targetId).catch(() => null);
  await catchUpAutomatico(interaction, targetId, perfil, membro);
  const registros = await listarConquistasDoMembro(interaction.guildId, targetId);
  const view = buildMuralView({
    targetId,
    nick: obterNomeExibicao(perfil, membro),
    registros,
    categoriaNumero
  });
  const components = compactarLinhasComponentes([
    ...view.components,
    ...buildNavegacaoNichosPerfil(targetId, 'mural')
  ]);
  try {
    const pagina = await montarPaginaAlbum({
      nick: obterNomeExibicao(perfil, membro), registros, categoriaNumero
    });
    // A descrição do embed já é o texto da página (cumpridas com resumo
    // + faltantes); a imagem do álbum é a vitrine logo abaixo dela.
    const embed = view.embeds[0].setImage('attachment://album-conquistas.jpg');
    return responderEfemero(interaction, {
      content: '',
      embeds: [embed],
      files: [new AttachmentBuilder(pagina.buffer, { name: 'album-conquistas.jpg' })],
      components
    });
  } catch (_) {
    // Fallback: lista textual de sempre, se a imagem falhar.
    return responderEfemero(interaction, {
      content: '', embeds: view.embeds, components
    });
  }
}

async function onAbaMural(interaction) {
  const targetId = interaction.customId.replace(/^btn_aba_perfil_mural_/, '');
  return renderizarMural(interaction, targetId);
}

async function onSelectMuralCategoria(interaction) {
  const targetId = interaction.customId.replace(/^select_mural_categoria_/, '');
  return renderizarMural(interaction, targetId, { categoriaNumero: Number(interaction.values[0]) || 1 });
}

// Legado: telas antigas com botão/dropdown de conquista só reabrem a
// página da categoria — não há mais resumo clicável.
async function onLegadoMuralConquista(interaction) {
  const resto = interaction.customId.replace(/^(btn_mural_conquista_|btn_mural_pagina_|select_mural_conquista_)/, '');
  const targetId = resto.split('_')[0];
  const { conquistaPorId } = require('./catalogo');
  const def = conquistaPorId(resto.slice(targetId.length + 1)) || conquistaPorId(interaction.values?.[0]);
  return renderizarMural(interaction, targetId, { categoriaNumero: def?.categoriaNumero || 1 });
}

function register(registry) {
  registry.button(/^btn_aba_perfil_mural_/, onAbaMural);
  registry.button(/^btn_mural_conquista_/, onLegadoMuralConquista);
  registry.button(/^btn_mural_pagina_\d/, onLegadoMuralConquista);
  registry.select(/^select_mural_categoria_/, onSelectMuralCategoria);
  // Legado: telas antigas com dropdown de conquista continuam respondendo.
  registry.select(/^select_mural_conquista_/, onLegadoMuralConquista);
}

module.exports = { register, renderizarMural, onAbaMural };
