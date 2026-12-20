// DEPRECADO: a antiga "mensagem de funcionalidade" pública e compartilhada
// foi aposentada — ela quebrava o hub como mensagem única e misturava/
// expunha fichas de membros diferentes na mesma mensagem.
//
// Os fluxos do hub agora respondem de forma efêmera (ver ./efemero.js).
// Esta função fica só por compatibilidade de import e nunca cria nem
// edita mensagem pública: sempre retorna null.
async function obterMensagemFuncionalidade() {
  return null;
}

module.exports = { obterMensagemFuncionalidade };
