const { syncGuildGames } = require('../../features/games/catalog');
const { agendarBackup } = require('../../features/backup/backup');
const { agendarMonitorCheckIn } = require('../../features/campeonato/services/checkinMonitor');
const { agendarToque48h } = require('../../features/jornada/interactions');
const { agendarLembretesArte } = require('../../features/arte/interactions');
const { resolverEstruturaJornada } = require('../../features/jornada/estrutura');
const { resolverCanalDirecao, registrarStatusDirecao } = require('../../features/denuncias/canalDirecao');
const { executarMigracaoIdentidade } = require('../../features/identidade/migracao');
const { migrarPerfisLgpd } = require('../../features/lgpd/service');
const PerfilMembro = require('../../db/models/perfilMembro');

module.exports = {
  name: 'clientReady',
  once: true,
  async execute(client) {
    console.log(`🤖 Ômot online como ${client.user.tag}!`);

    // Pessoa Ômega: migração idempotente dos vínculos legados.
    await executarMigracaoIdentidade().catch((e) => console.error('[identidade] migração falhou (segue sem derrubar):', e.message));
    // LGPD: data de nascimento exata -> ano (idempotente).
    await migrarPerfisLgpd(PerfilMembro).catch((e) => console.error('[lgpd] migração falhou (segue sem derrubar):', e.message));
    agendarBackup(client);
    agendarMonitorCheckIn(client);
    agendarToque48h(client);
    agendarLembretesArte(client);

    await client.stores.gatilhos.load();
    await client.stores.calls.load(client);

    for (const [guildId] of client.guilds.cache) {
      await syncGuildGames(guildId);
      // Liga a Jornada na estrutura real (cargos/canal por nome ou env).
      // Só resolve e registra os IDs: não atribui cargo nem posta nada.
      const guild = client.guilds.cache.get(guildId);
      const estrutura = await resolverEstruturaJornada(guild).catch(() => null);
      if (estrutura) {
        console.log('[jornada] estrutura resolvida:', JSON.stringify(estrutura));
      }
      // Denúncias: só resolve o canal privado da direção e registra o
      // status (booleanos/motivo). Não posta nada nem cria canal.
      const direcao = await resolverCanalDirecao(guild).catch(() => ({ canal: null, motivo: 'falha-resolucao' }));
      const status = registrarStatusDirecao({ canalResolvido: Boolean(direcao.canal), motivo: direcao.motivo });
      console.log('[denuncias] status:', JSON.stringify(status));
    }

    try {
      const commandsArray = Array.from(client.commands.values()).map((cmd) => cmd.data.toJSON());
      await client.application.commands.set(commandsArray);
      console.log(`✅ Comandos globais sincronizados: ${commandsArray.map((c) => '/' + c.name).join(', ')}`);

      if (process.env.CLEAR_GUILD_COMMANDS === 'true') {
        const guilds = await client.guilds.fetch();
        for (const [guildId] of guilds) {
          const guild = await client.guilds.fetch(guildId);
          await guild.commands.set([]);
        }
        console.log('🧹 Comandos de guild limpos (CLEAR_GUILD_COMMANDS).');
      }
    } catch (error) {
      console.error('❌ Erro ao registrar comandos:', error);
    }
  }
};
