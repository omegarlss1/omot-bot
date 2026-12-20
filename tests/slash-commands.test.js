const test = require('node:test');
const assert = require('node:assert/strict');

const ENV_BASE = {
  TOKEN: 't', MONGODB_URI: 'm', CANAL_PINGS_ID: '1',
  CARGO_RLSIDESWIPE_ID: '1', CARGO_JOGOSDIVERSOS_ID: '2',
  CARGO_ORGANIZADORCAMPS_ID: '3',
  CARGO_BRONZE_ID: '4', CARGO_PRATA_ID: '5', CARGO_OURO_ID: '6',
  CARGO_PLATINA_ID: '7', CARGO_DIAMANTE_ID: '8', CARGO_CHAMPION_ID: '9',
  CARGO_GRAND_CHAMPION_ID: '10', CARGO_OMEGA_CHAMPION_ID: '11',
  CLIENT_ID: 'c', GUILD_ID: 'g'
};

function comEnv(extra = {}, fn) {
  const snapshot = { ...process.env };
  Object.entries({ ...ENV_BASE, ...extra }).forEach(([k, v]) => { process.env[k] = v; });
  try { return fn(); } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in snapshot)) delete process.env[k];
    }
    Object.assign(process.env, snapshot);
  }
}

test('slash /debug-config', async (t) => {
  await t.test('data.toJSON() tem name, description e default_member_permissions', () => {
    comEnv({}, () => {
      const cmd = require('../src/bot/commands/debug-config');
      const json = cmd.data.toJSON();
      assert.equal(json.name, 'debug-config');
      assert.match(json.description, /env/);
      assert.equal(json.default_member_permissions, String(1n << 3n));
    });
  });

  await t.test('execute é uma função', () => {
    comEnv({}, () => {
      const cmd = require('../src/bot/commands/debug-config');
      assert.equal(typeof cmd.execute, 'function');
    });
  });

  await t.test('buildDebugMessage marca faltando quando env está incompleta', () => {
    comEnv({ CANAL_PINGS_ID: '' }, () => {
      const cmd = require('../src/bot/commands/debug-config');
      const msg = cmd.buildDebugMessage();
      assert.match(msg, /CANAL_PINGS_ID/);
      assert.match(msg, /faltando/);
    });
  });

  await t.test('buildDebugMessage mostra tudo ok quando env está completa', () => {
    comEnv({}, () => {
      const cmd = require('../src/bot/commands/debug-config');
      const msg = cmd.buildDebugMessage();
      assert.match(msg, /Todas as env vars obrigatórias estão setadas/);
    });
  });
});

test('slash /painel-campeonato', async (t) => {
  await t.test('data.toJSON() tem name, description, default_member_permissions e opcao silencioso', () => {
    comEnv({}, () => {
      const cmd = require('../src/bot/commands/painel-campeonato');
      const json = cmd.data.toJSON();
      assert.equal(json.name, 'painel-campeonato');
      assert.match(json.description, /Central de Campeonatos/);
      // ManageChannels: proxy do cargo organizador; membro comum não vê.
      assert.equal(json.default_member_permissions, String(1n << 4n));
      assert.equal(json.options.length, 1);
      assert.equal(json.options[0].name, 'silencioso');
      assert.equal(json.options[0].type, 5);
    });
  });

  await t.test('execute é uma função', () => {
    comEnv({}, () => {
      const cmd = require('../src/bot/commands/painel-campeonato');
      assert.equal(typeof cmd.execute, 'function');
    });
  });

  await t.test('monta a Central com criar/arquivar/restaurar, sem excluir', async () => {
    const cmd = require('../src/bot/commands/painel-campeonato');
    const payload = await cmd.buildPayload();
    const [embed] = payload.embeds;
    const botoes = payload.components[0].components;

    assert.equal(embed.title, '🏆 Central de Campeonatos');
    assert.match(embed.description, /Arquivar preserva o histórico e pode ser desfeito/);
    assert.equal(embed.color, 0xFFD700);
    assert.deepEqual(embed.thumbnail, { url: 'attachment://trofeu_dourado.png' });
    assert.deepEqual(embed.footer, {
      text: 'Ômot • Central de Campeonatos • painel único da organização',
      icon_url: 'attachment://omega_logo.png'
    });
    assert.equal(payload.components.length, 1);
    assert.deepEqual(botoes.map((b) => b.data.custom_id), ['criar_campeonato', 'btn_camp_arquivar_menu', 'btn_camp_restaurar_menu']);
    assert.equal(botoes[0].data.style, 3);
    assert.equal(botoes[0].data.label, '＋ Criar Novo Campeonato');
    assert.deepEqual(payload.files.map((file) => file.name), ['trofeu_dourado.png', 'omega_logo.png']);
    for (const file of payload.files) {
      const metadata = await require('sharp')(file.attachment).metadata();
      assert.equal(metadata.width, 80);
      assert.equal(metadata.height, 80);
    }
  });
});

test('slash /painel-hub', async (t) => {
  await t.test('data.toJSON() tem name, description, default_member_permissions e opcao silencioso', () => {
    comEnv({}, () => {
      const cmd = require('../src/bot/commands/painel-hub');
      const json = cmd.data.toJSON();
      assert.equal(json.name, 'painel-hub');
      assert.match(json.description, /hub/);
      assert.equal(json.default_member_permissions, String(1n << 3n));
      assert.equal(json.options.length, 1);
      assert.equal(json.options[0].name, 'silencioso');
    });
  });

  await t.test('execute é uma função', () => {
    comEnv({}, () => {
      const cmd = require('../src/bot/commands/painel-hub');
      assert.equal(typeof cmd.execute, 'function');
    });
  });
});

test('deploy-commands.js lê os comandos disponíveis', () => {
  comEnv({}, () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const commandsPath = path.join(__dirname, '..', 'src', 'bot', 'commands');
    const files = fs.readdirSync(commandsPath).filter((f) => f.endsWith('.js'));
    assert.ok(files.includes('painel-campeonato.js'), 'espera painel-campeonato.js em commands');
    assert.ok(files.includes('painel-hub.js'), 'espera painel-hub.js em commands');
    assert.ok(files.includes('debug-config.js'), 'espera debug-config.js em commands');
    assert.ok(files.length >= 5, 'espera os comandos disponíveis, achou ' + files.length);
  });
});

test('slash de campeonato restritos a organizador/admin', () => {
  comEnv({}, () => {
    const manageChannels = String(1n << 4n);
    const administrator = String(1n << 3n);
    for (const nome of ['campeonatos-abertos', 'painel-organizador', 'publicar-inscricoes', 'painel-campeonato']) {
      const json = require(`../src/bot/commands/${nome}`).data.toJSON();
      assert.equal(json.default_member_permissions, manageChannels, nome);
    }
    const excluir = require('../src/bot/commands/excluir-campeonato').data.toJSON();
    assert.equal(excluir.default_member_permissions, administrator);
    // /adicionar-jogador é ferramenta do capitão do time, não do organizador.
    const adicionar = require('../src/bot/commands/adicionar-jogador').data.toJSON();
    assert.equal(adicionar.default_member_permissions, undefined);
  });
});
