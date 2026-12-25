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
//
// PADRÃO DE PAINEL (decisão de Alex, 25/12/2026): o painel fica ESTÁTICO
// e a mensagem abaixo dele é a MUTÁVEL, editada no lugar a cada passo —
// nunca uma terceira mensagem. Para fluxo com dado privado (arte, perfil,
// denúncia), a mutável é a efêmera do próprio membro logo abaixo do
// painel: clique no painel abre a mutável efêmera, cada passo seguinte
// edita ESSA mensagem (deferUpdate + editReply). Mutável pública abaixo
// do hub exporia dado privado a todos e dois membros se sobrescreveriam,
// por isso não é usada em fluxo privado.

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



// Diagnóstico sem dado privado: último erro de interação (customId, código,
// mensagem curta, horário) para o /health mostrar a causa real de um
// "interação falhou" sem precisar abrir log do Render. Nunca userId/guildId.
let ultimoErro = null;
function registrarErroInteracao(interaction, err, etapa) {
  ultimoErro = {
    customId: interaction?.customId || interaction?.commandName || null,
    etapa: etapa || null,
    code: err?.code ?? null,
    message: String(err?.message || err || '').slice(0, 300),
    em: new Date().toISOString()
  };
  return ultimoErro;
}
function ultimoErroInteracao() { return ultimoErro; }

// Primeira resposta do painel mutável: defere na hora (janela de ~3s do
// Discord), efêmero a partir do painel público, update dentro da mutável.
// Falha do defer é registrada (não engolida em silêncio) e relançada para
// o chamador decidir — defer que falhou com token vivo ainda permite reply.
async function deferirPainelMutavel(interaction) {
  if (interaction.deferred || interaction.replied) return true;
  try {
    if (mensagemEhEfemera(interaction.message)) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: FLAGS_EFEMERO });
    return true;
  } catch (err) {
    registrarErroInteracao(interaction, err, 'defer');
    return false;
  }
}

// Mostra/edita a mensagem mutável abaixo do painel estático.
const mostrarPainelMutavel = responderEfemero;

module.exports = { FLAGS_EFEMERO, mensagemEhEfemera, responderEfemero, deferirPainelMutavel, mostrarPainelMutavel, registrarErroInteracao, ultimoErroInteracao };
