const PainelVivo = require('../../db/models/painelVivo');
const { BUILDERS } = require('./painelHub');

// Decide se o painel deve ser repostado: conversa empurrou além do limiar
// e o cooldown anti-spam já passou.
function deveRepostar(registro, agora = Date.now()) {
  if (!registro) return false;
  if ((registro.mensagensDesdePainel || 0) < (registro.limiarMensagens ?? 15)) return false;
  const ultimo = registro.ultimoRepostEm ? new Date(registro.ultimoRepostEm).getTime() : 0;
  return agora - ultimo >= (registro.cooldownMs ?? 10 * 60 * 1000);
}

// Chamado a cada mensagem humana. Conta por painel registrado no canal e
// reposta embaixo quando deve, apagando só o painel antigo do próprio bot.
async function aoMensagem(message, modelo = PainelVivo) {
  if (!message?.guildId || message.author?.bot) return;
  const registros = await modelo.find({ guildId: message.guildId, canalId: message.channelId }).catch(() => []);
  for (const registro of registros) {
    if (registro.tipo === 'hub') continue; // hub mora em canal dedicado
    registro.mensagensDesdePainel = (registro.mensagensDesdePainel || 0) + 1;
    if (!deveRepostar(registro)) {
      await registro.save().catch(() => {});
      continue;
    }
    const builder = BUILDERS[registro.tipo];
    if (!builder) continue;
    const nova = await message.channel.send(builder()).catch(() => null);
    if (!nova) continue;
    const antigaId = registro.mensagemId;
    registro.mensagemId = nova.id;
    registro.mensagensDesdePainel = 0;
    registro.ultimoRepostEm = new Date();
    await registro.save().catch(() => {});
    if (antigaId && antigaId !== nova.id) {
      const antiga = await message.channel.messages.fetch(antigaId).catch(() => null);
      if (antiga && antiga.author?.id === message.client.user.id) {
        await antiga.delete().catch(() => {});
      }
    }
  }
}

module.exports = { deveRepostar, aoMensagem };
