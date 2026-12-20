// Interações do Mural de Conquistas: aba na ficha do perfil e selects de
// categoria/conquista. Ao abrir, faz o catch-up das automáticas fáceis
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

async function renderizarMural(interaction, targetId, { categoriaNumero = 1, conquistaId = null, subpagina = 0 } = {}) {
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
    categoriaNumero,
    conquistaId,
    subpagina
  });
  const components = compactarLinhasComponentes([
    ...view.components,
    ...buildNavegacaoNichosPerfil(targetId, 'mural')
  ]);
  try {
    const pagina = await montarPaginaAlbum({
      nick: obterNomeExibicao(perfil, membro), registros, categoriaNumero, conquistaId
    });
    // Resumo também no texto do embed (acima da imagem): a faixa na
    // página e este texto dizem a mesma coisa, legível no celular.
    const { conquistaPorId } = require('./catalogo');
    const selecionada = conquistaId ? conquistaPorId(conquistaId) : null;
    const registroSel = selecionada ? registros.get(selecionada.id) : null;
    const descricao = selecionada
      ? `**${registroSel ? '✨' : '🔒'} ${selecionada.nome}**`
        + (selecionada.repetivel && registroSel ? ` · **x${Number(registroSel.contador) || 1}** no total` : '')
        + `\n${selecionada.resumo}`
      : '🏛️ Sua página do álbum — escolha a categoria e toque numa conquista pra ver o resumo.';
    const embed = view.embeds[0]
      .setDescription(descricao)
      .setImage('attachment://album-conquistas.jpg');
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

async function onSelectMuralConquista(interaction) {
  const targetId = interaction.customId.replace(/^select_mural_conquista_/, '');
  const { conquistaPorId } = require('./catalogo');
  const def = conquistaPorId(interaction.values[0]);
  return renderizarMural(interaction, targetId, {
    categoriaNumero: def?.categoriaNumero || 1,
    conquistaId: def?.id || null
  });
}

async function onBotaoMuralConquista(interaction) {
  const resto = interaction.customId.replace(/^btn_mural_conquista_/, '');
  const sep = resto.indexOf('_');
  const targetId = resto.slice(0, sep);
  const { conquistaPorId, conquistasDaCategoria } = require('./catalogo');
  const { BOTOES_POR_SUBPAGINA } = require('./mural');
  const def = conquistaPorId(resto.slice(sep + 1));
  if (!def) return renderizarMural(interaction, targetId);
  const indice = conquistasDaCategoria(def.categoriaNumero).findIndex((c) => c.id === def.id);
  return renderizarMural(interaction, targetId, {
    categoriaNumero: def.categoriaNumero,
    conquistaId: def.id,
    subpagina: Math.floor(Math.max(0, indice) / BOTOES_POR_SUBPAGINA)
  });
}

async function onBotaoMuralPagina(interaction) {
  const partes = interaction.customId.replace(/^btn_mural_pagina_/, '').split('_');
  const subpagina = Number(partes.pop()) || 0;
  const categoriaNumero = Number(partes.pop()) || 1;
  const targetId = partes.join('_');
  // Trocar de subpágina limpa a seleção: resumo some até o próximo toque.
  return renderizarMural(interaction, targetId, { categoriaNumero, subpagina });
}

function register(registry) {
  registry.button(/^btn_aba_perfil_mural_/, onAbaMural);
  registry.button(/^btn_mural_conquista_/, onBotaoMuralConquista);
  registry.button(/^btn_mural_pagina_\d/, onBotaoMuralPagina);
  registry.select(/^select_mural_categoria_/, onSelectMuralCategoria);
  // Legado: telas antigas com dropdown de conquista continuam respondendo.
  registry.select(/^select_mural_conquista_/, onSelectMuralConquista);
}

module.exports = { register, renderizarMural, onAbaMural };
