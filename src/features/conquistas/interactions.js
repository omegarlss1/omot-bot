// Interações do Mural de Conquistas: aba na ficha do perfil e selects de
// categoria/conquista. Ao abrir, faz o catch-up das automáticas fáceis
// (ficha completa, títulos/edições do histórico, anos de casa, booster) e
// migra o campo legado `selos`. Tudo efêmero, como o resto do perfil.

const PerfilMembro = require('../../db/models/perfilMembro');
const { responderEfemero } = require('../hub/efemero');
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

async function renderizarMural(interaction, targetId, { categoriaNumero = 1, conquistaId = null } = {}) {
  const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId: targetId }).lean();
  const membro = await interaction.guild.members.fetch(targetId).catch(() => null);
  await catchUpAutomatico(interaction, targetId, perfil, membro);
  const registros = await listarConquistasDoMembro(interaction.guildId, targetId);
  const view = buildMuralView({
    targetId,
    nick: obterNomeExibicao(perfil, membro),
    registros,
    categoriaNumero,
    conquistaId
  });
  return responderEfemero(interaction, {
    content: '',
    embeds: view.embeds,
    components: compactarLinhasComponentes([
      ...view.components,
      ...buildNavegacaoNichosPerfil(targetId, 'mural')
    ])
  });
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

function register(registry) {
  registry.button(/^btn_aba_perfil_mural_/, onAbaMural);
  registry.select(/^select_mural_categoria_/, onSelectMuralCategoria);
  registry.select(/^select_mural_conquista_/, onSelectMuralConquista);
}

module.exports = { register, renderizarMural, onAbaMural };
