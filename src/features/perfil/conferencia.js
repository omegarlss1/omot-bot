// Conferência do Meu Perfil pela organização (decisões de Alex, 26/12/2026).
// Ao completar o perfil, o PERFIL COMPLETO + os 2 prints de rank caem num
// canal privado da organização. A staff confirma Rank x1 e Rank x2 por
// seletor (inclui Ômega Champion, que não existe no jogo e só a staff
// define); o Ômot grava no Perfil e aplica o cargo de rank no Discord.
// Print que não comprova: staff pede print novo e o Ômot avisa no privado.
//
// LGPD: perfil completo e prints só em canal comprovadamente privado
// (@everyone sem ver). Sem canal privado resolvido, NÃO posta em lugar
// errado: a conferência fica pendente e registrada. Nunca cria canal —
// criar é pendência da frente Discord.
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder
} = require('discord.js');
const { VALORES_RANK_STAFF } = require('./constants');
const { canalEhPrivado } = require('../denuncias/canalDirecao');
const { acharPorNomes } = require('../jornada/estrutura');
const { hasPermissaoAdmin } = require('./validation');
const { ehStaffConferencia } = require('../staff/direcao');
const { responderEfemero } = require('../hub/efemero');
const ranksCargos = require('../ranks/cargos');

const NOMES_CANAL_CONFERENCIA = ['bastidores-perfil', 'conferencia-perfil', 'bastidores-direcao'];
const ORDEM_RANKS = VALORES_RANK_STAFF; // do menor ao maior; Ômega Champion no topo

function rankMaior(a, b) {
  const ia = ORDEM_RANKS.indexOf(a); const ib = ORDEM_RANKS.indexOf(b);
  if (ia < 0) return b || null;
  if (ib < 0) return a || null;
  return ia >= ib ? a : b;
}

async function resolverCanalConferencia(guild, env = process.env) {
  if (!guild) return { canal: null, motivo: 'sem-guild' };
  const idEnv = String(env.CANAL_CONFERENCIA_PERFIL_ID || '').trim() || null;
  let canal = null;
  if (idEnv) {
    canal = guild.channels?.cache?.get?.(idEnv) || null;
    if (!canal && guild.channels?.fetch) canal = await guild.channels.fetch(idEnv).catch(() => null);
    if (!canal) return { canal: null, motivo: 'canal-env-nao-encontrado' };
  } else {
    if (guild.channels?.cache?.size === 0 && guild.channels?.fetch) {
      await guild.channels.fetch().catch(() => null);
    }
    canal = acharPorNomes(guild.channels?.cache, NOMES_CANAL_CONFERENCIA, { contem: true });
    if (!canal) return { canal: null, motivo: 'nao-configurado' };
  }
  const ehTexto = typeof canal.isTextBased === 'function' ? canal.isTextBased() : Boolean(canal.send);
  if (!ehTexto || typeof canal.send !== 'function') return { canal: null, motivo: 'canal-nao-e-texto' };
  if (!canalEhPrivado(guild, canal)) return { canal: null, motivo: 'canal-nao-privado' };
  return { canal, motivo: 'ok' };
}

function textoOuTraco(v) { return v ? String(v) : '—'; }

// Revalidação seletiva (correção Alex 26/12/2026): rank já validado só
// volta para conferência se o player MUDAR o Rank x1 e/ou x2 ao editar.
// Editar outros campos mantém validação e cargos; mudar só um eixo
// confere só esse eixo, sem derrubar o outro.
function eixosParaConferir(perfilAtual, rankX1, rankX2) {
  if (!perfilAtual) return ['x1', 'x2'];
  const estado = perfilAtual.conferenciaPerfil?.estado;
  const jaPostada = estado === 'pendente' && Boolean(perfilAtual.conferenciaPerfil?.mensagemId);
  const eixos = [];
  for (const [eixo, novo, declarado, confirmado] of [
    ['x1', rankX1, perfilAtual.rankX1, perfilAtual.rankX1Confirmado],
    ['x2', rankX2, perfilAtual.rankX2, perfilAtual.rankX2Confirmado]
  ]) {
    if (novo !== declarado) { eixos.push(eixo); continue; } // mudou: reconfere
    if (confirmado) continue; // validado e não mudou: mantém
    if (jaPostada) continue; // já aguardando a organização: não duplica
    eixos.push(eixo); // nunca confirmado nem postado
  }
  return eixos;
}

function embedPerfilCompleto(perfil, eixos = ['x1', 'x2']) {
  const mesAno = perfil.anoNascimento
    ? `${perfil.mesNascimento ? `${String(perfil.mesNascimento).padStart(2, '0')}/` : ''}${perfil.anoNascimento}` : '—';
  return new EmbedBuilder()
    .setTitle(`📋 Conferência de perfil — ${perfil.nick_principal || perfil.userId}`)
    .setColor(0xC9A227)
    .setDescription([
      `Conta Discord: <@${perfil.userId}>`,
      `**1.** Nome: ${textoOuTraco(perfil.nomeComum)} · Mês/Ano: ${mesAno} · Estado: ${textoOuTraco(perfil.estado)} · País: ${textoOuTraco(perfil.pais)}`,
      `**2.** Nick principal: **${textoOuTraco(perfil.nick_principal)}** · Rank x1 declarado: **${textoOuTraco(perfil.rankX1)}** · Rank x2 declarado: **${textoOuTraco(perfil.rankX2)}**`,
      `**3.** Bio: ${textoOuTraco(perfil.bio)} · Controle: ${textoOuTraco(perfil.input)} · Especificação: ${textoOuTraco(perfil.controleTipo)}`,
      `**4.** Clã atual: ${textoOuTraco(perfil.claAtual)} · Clãs anteriores: ${textoOuTraco((perfil.clasAnteriores || []).join(', '))}`,
      `**5.** Prints anexados: ${eixos.map((e) => e === 'x2' ? 'tags de rank nos títulos (comprova x2)' : 'perfil do jogo (comprova x1)').join(' e ')}.`,
      ...['x1', 'x2'].filter((e) => !eixos.includes(e)).map((e) =>
        `Rank ${e} já validado (**${textoOuTraco(e === 'x1' ? perfil.rankX1Confirmado : perfil.rankX2Confirmado)}**) — não mudou, validação e cargo mantidos, sem reconferir.`),
      perfil.picoRank ? `Pico histórico (legado): ${perfil.picoRank}` : null,
      (perfil.tiktok || perfil.instagram) ? `Redes: TikTok ${textoOuTraco(perfil.tiktok)} · Instagram ${textoOuTraco(perfil.instagram)}` : null,
      '',
      'Confirme nos seletores abaixo. Ômega Champion não existe no jogo: quem manda print de GC pode ser definido Ômega Champion pela staff.'
    ].filter(Boolean).join('\n'))
    .setFooter({ text: 'Perfil completo só neste canal privado da organização (LGPD)' });
}

function componentesConferencia(userId, eixos = ['x1', 'x2']) {
  const opcoes = VALORES_RANK_STAFF.map((r) => ({ label: r, value: r }));
  const rows = eixos.map((eixo) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
    .setCustomId(`staff_rank_${eixo}_${userId}`).setPlaceholder(`Rank ${eixo} confirmado`).addOptions(opcoes)));
  // Um eixo só: o pedir-print-novo carrega o eixo para limpar só ele.
  const printNovoId = eixos.length === 1
    ? `staff_print_novo_${eixos[0]}_${userId}` : `staff_print_novo_${userId}`;
  rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder()
    .setCustomId(printNovoId).setLabel('Print não comprova — pedir print novo')
    .setStyle(ButtonStyle.Danger)));
  return rows;
}

async function enviarConferenciaStaff(guild, perfil, env = process.env, eixos = ['x1', 'x2']) {
  const { canal, motivo } = await resolverCanalConferencia(guild, env);
  if (!canal) {
    console.warn(`[perfil] conferência não postada: canal da organização ${motivo}.`);
    return { enviado: false, motivo };
  }
  const files = [];
  if (eixos.includes('x2') && perfil.printsRank?.x2?.url) files.push({ attachment: perfil.printsRank.x2.url, name: 'print-tags-rank-x2.png' });
  if (eixos.includes('x1') && perfil.printsRank?.x1?.url) files.push({ attachment: perfil.printsRank.x1.url, name: 'print-perfil-jogo-x1.png' });
  const msg = await canal.send({
    embeds: [embedPerfilCompleto(perfil, eixos)],
    components: componentesConferencia(perfil.userId, eixos),
    files
  });
  return { enviado: true, motivo: 'ok', canalId: canal.id, mensagemId: msg?.id || null };
}

// Cargos de rank separados por eixo (decisão de Alex, 26/12/2026):
// um cargo x1 e um cargo x2, aplicados separadamente; confirmar um eixo
// nunca remove o cargo do outro. Ômega Champion existe nos dois eixos e
// só a staff define. Sem cargo x1 resolvido ainda (frente Discord cria),
// degrada honesto: registra e avisa, sem aplicar cargo errado.
function resolverCargoRank(guild, rankLabel, eixo = 'x2', env = process.env) {
  return ranksCargos.resolverCargoRank(guild, rankLabel, eixo, env);
}

async function aplicarCargoRank(guild, userId, rankLabel, eixo = 'x2', env = process.env) {
  return ranksCargos.aplicarCargoRankEixo(guild, userId, rankLabel, eixo, env);
}

function criarHandlersConferencia(PerfilMembro) {
  async function onStaffRankConfirmado(interaction) {
    if (!hasPermissaoAdmin(interaction.member) && !ehStaffConferencia(interaction.member)) {
      return responderEfemero(interaction, { content: 'Só a organização confirma rank.', embeds: [], components: [] });
    }
    const m = interaction.customId.match(/^staff_rank_(x1|x2)_(\d+)$/);
    if (!m) return;
    const [, qual, userId] = m;
    const rank = interaction.values?.[0];
    if (!VALORES_RANK_STAFF.includes(rank)) return;
    const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId });
    if (!perfil) return responderEfemero(interaction, { content: 'Perfil não encontrado.', embeds: [], components: [] });
    if (qual === 'x1') perfil.rankX1Confirmado = rank; else perfil.rankX2Confirmado = rank;
    const completo = Boolean(perfil.rankX1Confirmado && perfil.rankX2Confirmado);
    if (completo) {
      perfil.conferenciaPerfil = {
        ...(perfil.conferenciaPerfil?.toObject?.() || perfil.conferenciaPerfil || {}),
        estado: 'confirmado', conferidoPor: interaction.user.id, conferidoEm: new Date()
      };
    }
    await perfil.save();
    // Aplica o cargo deste eixo já na confirmação dele, sem tocar no outro.
    const res = await aplicarCargoRank(interaction.guild, userId, rank, qual)
      .catch(() => ({ aplicado: false, motivo: 'erro' }));
    const cargoTxt = res.aplicado
      ? ` Cargo **${rank} ${qual}** aplicado.`
      : ` ⚠️ Cargo ${rank} ${qual} não aplicado (${res.motivo}) — rank confirmado fica gravado.`;
    if (completo) {
      const user = await interaction.client?.users?.fetch?.(userId).catch(() => null);
      await user?.send(`✅ Seu perfil foi conferido pela organização: Rank x1 **${perfil.rankX1Confirmado}**, Rank x2 **${perfil.rankX2Confirmado}**.`).catch(() => {});
    }
    return responderEfemero(interaction, {
      content: `✅ Rank ${qual} confirmado: **${rank}**.${cargoTxt}${completo ? ' Conferência completa.' : ' Falta confirmar o outro rank.'}`,
      embeds: [], components: []
    });
  }

  async function onStaffPedirPrintNovo(interaction) {
    if (!hasPermissaoAdmin(interaction.member) && !ehStaffConferencia(interaction.member)) {
      return responderEfemero(interaction, { content: 'Só a organização pede print novo.', embeds: [], components: [] });
    }
    const m = interaction.customId.match(/^staff_print_novo_(?:(x1|x2)_)?(\d+)$/);
    if (!m) return;
    const eixos = m[1] ? [m[1]] : ['x1', 'x2'];
    const userId = m[2];
    const perfil = await PerfilMembro.findOne({ guildId: interaction.guildId, userId });
    if (!perfil) return responderEfemero(interaction, { content: 'Perfil não encontrado.', embeds: [], components: [] });
    // Só o(s) eixo(s) desta conferência: print/validação do outro ficam.
    const printsAtuais = perfil.printsRank?.toObject?.() || perfil.printsRank || {};
    perfil.printsRank = {
      x1: eixos.includes('x1') ? { url: null, recebidoEm: null, consentimentoEm: null } : (printsAtuais.x1 || { url: null, recebidoEm: null, consentimentoEm: null }),
      x2: eixos.includes('x2') ? { url: null, recebidoEm: null, consentimentoEm: null } : (printsAtuais.x2 || { url: null, recebidoEm: null, consentimentoEm: null })
    };
    if (eixos.includes('x1')) perfil.rankX1Confirmado = null;
    if (eixos.includes('x2')) perfil.rankX2Confirmado = null;
    perfil.conferenciaPerfil = {
      ...(perfil.conferenciaPerfil?.toObject?.() || perfil.conferenciaPerfil || {}),
      estado: 'print-novo', conferidoPor: interaction.user.id, conferidoEm: new Date()
    };
    await perfil.save();
    const user = await interaction.client?.users?.fetch?.(userId).catch(() => null);
    await user?.send('📸 A organização conferiu seu perfil e os prints não comprovaram o rank. Abre **Meu Perfil → Editar perfil → etapa 5** e manda prints novos: tags de rank nos títulos do jogo (x2) e perfil do jogo com o rank (x1).').catch(() => {});
    return responderEfemero(interaction, { content: '📸 Print novo pedido; pessoa avisada no privado.', embeds: [], components: [] });
  }

  return { onStaffRankConfirmado, onStaffPedirPrintNovo };
}

module.exports = {
  NOMES_CANAL_CONFERENCIA, ORDEM_RANKS, rankMaior, eixosParaConferir, resolverCanalConferencia,
  embedPerfilCompleto, componentesConferencia, enviarConferenciaStaff,
  resolverCargoRank, aplicarCargoRank, criarHandlersConferencia
};
