const { aoMensagem } = require('../../features/hub/painelVivo');

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    if (message.author.bot) return;
    aoMensagem(message).catch(() => {});

    const texto = message.content.trim();
    if (!/^!avaliar$/i.test(texto) && !/^\/avaliar$/i.test(texto)) return;

    // Avaliação 75 é fluxo efêmero de interação; por mensagem comum só
    // apontamos para o botão do painel, sem postar a avaliação no canal.
    await message.reply('📝 A avaliação dos 75 indicadores é privada: usa o botão **Avaliar 75 categorias** no painel principal.').catch(() => {});
  }
};
