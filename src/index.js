const config = require('./config');
const { connectDb } = require('./db/connect');
const { startHttpServer } = require('./http/server');
const { createBot } = require('./bot/client');

// Registro de slash commands acontece no evento clientReady
// (src/bot/events/ready.js), de forma global. Não registrar também
// por guild aqui: duplicaria os comandos no servidor.

process.on('unhandledRejection', (err) => {
  console.error('[processo] Promise rejeitada sem tratamento:', err);
});
process.on('uncaughtException', (err) => {
  console.error('[processo] Exceção não tratada, encerrando para reiniciar limpo:', err);
  process.exit(1);
});

async function main() {
  let client = null;

  if (!config.token) throw new Error('TOKEN não definida.');

  startHttpServer(() => ({
    ready: Boolean(client?.isReady()),
    tag: client?.user?.tag || null
  }), () => client);

  await connectDb();

  client = createBot();
  await client.login(config.token);
}

main().catch((err) => {
  console.error('Falha ao iniciar o Ômot:', err);
  process.exit(1);
});
