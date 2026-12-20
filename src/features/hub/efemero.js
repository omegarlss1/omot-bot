// Resposta efêmera de verdade para os fluxos do hub (ficha, perfil, busca,
// avaliação 75 e botões antigos do painel principal).
//
// Regra única, para o hub ser a única mensagem pública do canal:
// - clique num painel PÚBLICO  -> reply efêmero (flags 64), só quem clicou vê;
// - clique/select/modal numa mensagem EFÊMERA -> update dessa mensagem;
// - modal submit ou slash sem mensagem efêmera -> reply efêmero;
// - já deferido/respondido -> editReply só se a resposta original for efêmera;
//   deferUpdate em painel público NUNCA vira editReply (isso editaria o hub),
//   nesse caso vai um followUp efêmero.
//
// Nunca cria nem edita mensagem pública compartilhada (sem channel.send,
// sem mensagem de "funcionalidade" dividida entre membros).

const FLAGS_EFEMERO = 64; // MessageFlags.Ephemeral

function mensagemEhEfemera(message) {
  if (!message) return false;
  const flags = message.flags;
  if (!flags) return false;
  if (typeof flags.has === 'function') {
    try { return flags.has(FLAGS_EFEMERO); } catch (_) { /* cai para o bitfield */ }
  }
  const bitfield = typeof flags === 'number' ? flags : flags.bitfield;
  return typeof bitfield === 'number' && (bitfield & FLAGS_EFEMERO) !== 0;
}

function normalizarPayload(payload = {}) {
  const { ephemeral, flags, ...resto } = payload || {};
  // content ausente = limpar o texto anterior ao atualizar a mensagem efêmera.
  if (resto.content === undefined) resto.content = '';
  return resto;
}

async function responderEfemero(interaction, payload) {
  const payloadLimpo = normalizarPayload(payload);
  const naMensagemEfemera = mensagemEhEfemera(interaction.message);

  if (interaction.deferred || interaction.replied) {
    if (interaction.ephemeral === true || naMensagemEfemera) {
      return interaction.editReply(payloadLimpo);
    }
    // deferUpdate/reply em mensagem pública: editReply editaria o painel
    // público compartilhado. FollowUp efêmero é a única saída segura.
    return interaction.followUp({ ...payloadLimpo, flags: FLAGS_EFEMERO });
  }

  if (naMensagemEfemera && typeof interaction.update === 'function') {
    return interaction.update(payloadLimpo);
  }

  return interaction.reply({ ...payloadLimpo, flags: FLAGS_EFEMERO });
}

module.exports = { FLAGS_EFEMERO, mensagemEhEfemera, responderEfemero };
