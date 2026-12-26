const { aoMensagem } = require('../../features/hub/painelVivo');
const { aoMensagemArte } = require('../../features/arte/interactions');
const { aoMensagemPerfilPrint } = require('../../features/perfil/interactions');

module.exports = {
  name: 'messageCreate',
  async execute(message) {
    // DM fora do cache chega parcial: buscar antes de olhar autor/anexo,
    // senão print/foto por DM cai no vazio (bug 26/12/2026 14h15).
    if (message.partial) message = await message.fetch().catch(() => message);
    if (!message.author || message.author.bot) return;
    aoMensagem(message).catch(() => {});
    if (await aoMensagemPerfilPrint(message).catch((e) => { console.error('print perfil DM:', e.message); return false; })) return;
    if (await aoMensagemArte(message).catch((e) => { console.error('foto arte DM:', e.message); return false; })) return;

    const texto = message.content.trim();
    if (!/^!avaliar$/i.test(texto) && !/^\/avaliar$/i.test(texto)) return;

    // Avaliação 75 é fluxo efêmero de interação; por mensagem comum só
    // apontamos para o botão do painel, sem postar a avaliação no canal.
    await message.reply('📝 A avaliação dos 75 indicadores é privada: usa o botão **Avaliar 75 categorias** no painel principal.').catch(() => {});
  }
};
