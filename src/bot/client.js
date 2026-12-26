const { Client, GatewayIntentBits, Partials, Collection } = require('discord.js');
const { loadCommands, loadEvents } = require('./loaders');
const { CallsStore } = require('../features/calls/store');
const { GatilhosStore } = require('../features/calls/gatilhosStore');
const { createFeatureRegistry } = require('../features');
const campeonatoInteractions = require('../features/campeonato/interactions');

function createBot() {
  const client = new Client({
    // DirectMessages + GuildMessages: sem elas o Discord NUNCA entrega
    // messageCreate — prints da etapa 5 e foto da arte por DM chegavam e
    // o Ômot nem ficava sabendo (bug 26/12/2026, Alex). Partials.Channel
    // é obrigatório para DM fora do cache. MessageContent (privilegiada)
    // NÃO é necessária: anexo vem sem ler o texto da mensagem.
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages
    ],
    partials: [Partials.Channel, Partials.Message]
  });

  client.rest.on('rateLimited', (dadosRateLimit) => {
    console.log('REST rate limited:', dadosRateLimit);
  });

  client.commands = new Collection();
  client.stores = {
    calls: new CallsStore(),
    gatilhos: new GatilhosStore()
  };
  client.features = createFeatureRegistry();
  campeonatoInteractions.setCampeonatoClient(client);

  loadCommands(client);
  loadEvents(client);

  return client;
}

module.exports = { createBot };
