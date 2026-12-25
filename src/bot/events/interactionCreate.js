const mensagens = require('../../features/calls/messages');
const { responderEfemero, registrarErroInteracao } = require('../../features/hub/efemero');

async function responderErro(interaction) {
  // Erro sempre efêmero e nunca editando painel público nem postando no
  // canal: responderEfemero decide reply/update/editReply/followUp seguro.
  try {
    // Resposta de erro também com teto: pendurada, vira carregamento
    // infinito sem rastro (bug 25/12/2026 18h22).
    await Promise.race([
      responderEfemero(interaction, { content: mensagens.erroGenerico, embeds: [], components: [] }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('responderErro demorou mais de 10000ms')), 10000))
    ]);
  } catch (err) {
    registrarErroInteracao(interaction, err, 'responder-erro');
  }
}

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    const client = interaction.client;

    try {
      if (interaction.isAutocomplete()) {
        const command = client.commands.get(interaction.commandName);
        if (command?.autocomplete) await command.autocomplete(interaction);
        return;
      }
      if (interaction.isChatInputCommand()) {
        const command = client.commands.get(interaction.commandName);
        if (!command) return;
        await command.execute(interaction);
        return;
      }

      const handled = await client.features.dispatch(interaction);
      if (!handled && (
        interaction.isButton()
        || (interaction.isAnySelectMenu ? interaction.isAnySelectMenu() : interaction.isStringSelectMenu())
        || interaction.isModalSubmit()
      )) {
        console.warn('[interactions] Nenhum handler registrado para a interação:', {
          customId: interaction.customId,
          // Denúncia é anônima também no log.
          userId: /^(denuncia_|hub_btn_denunciar)/.test(String(interaction.customId || ''))
            ? '[anônimo]' : interaction.user?.id,
          guildId: interaction.guildId
        });
        await responderEfemero(interaction, {
          content: 'Esta opção expirou ou não está disponível. Reabra o painel e tente novamente.',
          embeds: [],
          components: []
        });
      }
    } catch (err) {
      registrarErroInteracao(interaction, err, 'handler');
      const nome = interaction.commandName || interaction.customId || 'interação';
      console.error(`Erro ao processar ${nome}:`, {
        message: err?.message,
        code: err?.code,
        stack: err?.stack
      });
      await responderErro(interaction);
    } finally {
      interaction.liberarLockCall?.();
    }
  }
};
