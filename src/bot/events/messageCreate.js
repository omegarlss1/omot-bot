const { iniciarAvaliacao } = require('../../features/avaliacao/interactions');
const { aoMensagem } = require('../../features/hub/painelVivo');

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    if (message.author.bot) return;
    aoMensagem(message).catch(() => {});

    const texto = message.content.trim();
    if (!/^!avaliar$/i.test(texto) && !/^\/avaliar$/i.test(texto)) return;

    await iniciarAvaliacao(message);
  }
};
