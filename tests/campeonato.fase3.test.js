const test = require('node:test');
const assert = require('node:assert/strict');

const ENV_BASE = {
  TOKEN: 't', MONGODB_URI: 'm', CANAL_PINGS_ID: '1',
  CARGO_RLSIDESWIPE_ID: '1', CARGO_JOGOSDIVERSOS_ID: '2',
  CARGO_ORGANIZADORCAMPS_ID: '3',
  CARGO_BRONZE_ID: '4', CARGO_PRATA_ID: '5', CARGO_OURO_ID: '6',
  CARGO_PLATINA_ID: '7', CARGO_DIAMANTE_ID: '8', CARGO_CHAMPION_ID: '9',
  CARGO_GRAND_CHAMPION_ID: '10', CARGO_OMEGA_CHAMPION_ID: '11',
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

test('eventos: novos eventos da Fase 3 registrados', () => {
  comEnv({}, () => {
    const { EVENTOS } = require('../src/features/campeonato/events');
    assert.equal(EVENTOS.CAMPEAO_DEFINIDO, 'campeao.definido');
    assert.equal(EVENTOS.CAMPEONATO_CANCELADO, 'campeonato.cancelado');
    assert.equal(EVENTOS.CAMPEONATO_REABERTO, 'campeonato.reaberto');
    assert.equal(EVENTOS.TIME_DESCLASSIFICADO, 'time.desclassificado');
    assert.equal(EVENTOS.TIME_ATUALIZADO, 'time.atualizado');
    assert.equal(EVENTOS.PLACAR_AJUSTADO, 'placar.ajustado');
    assert.equal(EVENTOS.NOTIFICACAO_ENVIADA, 'notificacao.enviada');
  });
});

test('modal de dados do campeonato usa labels curtos e placeholders explicativos', () => {
  comEnv({}, () => {
    const { buildConfigModal } = require('../src/features/campeonato/interactions');
    const modal = buildConfigModal().toJSON();
    const campos = modal.components.map((row) => row.components[0]);

    assert.equal(modal.custom_id, 'modal_dados_campeonato');
    assert.equal(modal.title, 'Novo Campeonato — Dados');
    assert.deepEqual(campos.map(({ custom_id }) => custom_id), [
      'nome_campeonato',
      'data_inicio',
      'data_limite',
      'horario_base',
      'descricao'
    ]);
    assert.deepEqual(campos.map(({ label }) => label), [
      'Nome do Campeonato',
      'Data de Início',
      'Inscrições até',
      'Horário Base',
      'Carta do Organizador'
    ]);
    assert.ok(campos.every(({ label }) => label.length <= 22));
    assert.deepEqual(campos.map(({ placeholder }) => placeholder), [
      'Ex: Ômega #42',
      '01/12/2026',
      'Vazio = 1h antes do início · ou 30/11/2026 18:00',
      '19:00',
      'Regras extras, premiação, mensagem para os jogadores (opcional)'
    ]);
    assert.deepEqual(campos.map(({ style }) => style), [1, 1, 1, 1, 2]);
    assert.deepEqual(campos.map(({ required }) => required), [true, true, false, true, false]);
    assert.deepEqual(campos.map(({ max_length }) => max_length), [50, 10, 16, 5, 500]);
    assert.equal(campos[0].min_length, 3);
  });
});

test('painel consolidado lista times, check-ins e placares com ações administrativas', () => {
  comEnv({}, () => {
    const { buildPainelOrganizadorCampeonato } = require('../src/features/campeonato/interactions');
    const campeonato = {
      _id: 'campeonato-id',
      nome: 'Copa Ômega',
      rank: 'ouro',
      status: 'INSCRICOES_ABERTAS',
      baseadoEmInscricoes: true,
      modalidade: null,
      limiteInscricoes: 8
    };
    const times = [
      { _id: 'time-a', nome: 'Time 1', capitaoId: 'player-1', jogadores: [{ userId: 'player-1', nickSnapshot: 'Player1' }] },
      { _id: 'time-b', nome: 'Time 2', capitaoId: 'player-4', jogadores: [{ userId: 'player-4', nickSnapshot: 'Player4' }] }
    ];
    const partidas = [{
      fase: 'R1',
      rodada: 1,
      status: 'AGUARDANDO_CHECKIN',
      timeA: 'time-a',
      timeB: 'time-b',
      checkIns: { timeA: { fez: true }, timeB: { fez: false } },
      placarEnviado: { timeA: null, timeB: null }
    }];

    const painel = buildPainelOrganizadorCampeonato({ campeonato, times, partidas });
    assert.equal(painel.embeds.length, 4);
    assert.match(painel.embeds[1].description, /Time 1/);
    assert.match(painel.embeds[1].description, /<@player-1>/);
    assert.match(painel.embeds[2].description, /Final/);
    assert.match(painel.embeds[2].description, /0 x 0/);
    assert.match(painel.embeds[2].description, /confirmado/);
    assert.match(painel.embeds[2].description, /<@player-4>/);
    const customIds = painel.components.flatMap((row) => row.toJSON().components.map((component) => component.custom_id));
    assert.ok(customIds.includes('btn_camp_broadcast'));
    assert.ok(customIds.includes('btn_camp_gerar_bracket_campeonato-id'));
    assert.ok(customIds.includes('btn_camp_editar_config_campeonato-id'));
    assert.match(painel.embeds[3].description, /INSCRIÇÕES ABERTAS • 2\/8 times/);
    assert.ok(painel.components.length <= 5);
    assert.match(painel.embeds[0].title, /Torre de controle/);
    assert.deepEqual(painel.components[0].toJSON().components.map((componente) => componente.label), [
      '📊 Classificação',
      '👥 Gerenciar Times',
      '📣 Broadcast'
    ]);
  });
});

test('painel de inscrição resume vagas e oferece apenas as duas ações principais', () => {
  comEnv({}, () => {
    const { embedPainelInscricao } = require('../src/features/campeonato/embeds');
    const painel = embedPainelInscricao({
      nome: 'Ômega #42 - OMEGA CHAMPION',
      rank: 'omega_champion',
      modo: '2v2',
      maxJogadoresPorTime: 2,
      limiteInscricoes: 8,
      status: 'INSCRICOES_ABERTAS'
    }, 3);
    assert.match(painel.embeds[0].title, /Ômega Champion #42/);
    assert.match(painel.embeds[0].fields[1].value, /3\/8/);
    assert.deepEqual(painel.components.flat().map((botao) => botao.label), [
      'Inscrever Time',
      'Inscrever Externo',
      'Inscrição Individual',
      '🆘 Preciso de ajuda'
    ]);
  });
});

test('cards de partida ficam em uma Action Row e preservam ações antes e depois do fim', () => {
  comEnv({}, () => {
    const { embedPainelPartida, toActionRows } = require('../src/features/campeonato/embeds');
    const partida = {
      _id: '0123456789abcdef01234567',
      fase: 'QUARTAS',
      rodada: 1,
      status: 'AGUARDANDO_CHECKIN',
      estimatedStartAt: new Date('2026-12-01T22:00:00Z'),
      timeA: 'time-a',
      timeB: 'time-b',
      checkIns: { timeA: { fez: false }, timeB: { fez: true } },
      placarEnviado: {},
      bracketMeta: { matchKey: 'match-1' }
    };
    const times = {
      a: { nome: 'Ômega Esport', jogadores: [{ userId: '12345678901234567' }] },
      b: { nome: 'Phoenix', jogadores: [{ userId: '12345678901234568' }] }
    };
    const card = embedPainelPartida({ partida, timeA: times.a, timeB: times.b });
    const row = toActionRows(card.components);
    assert.equal(row.length, 1);
    assert.equal(row[0].toJSON().components.length, 5);
    assert.match(card.embeds[0].description, /<@12345678901234567>/);
    assert.ok(row[0].toJSON().components.some((componente) => componente.custom_id.startsWith('btn_camp_enviar_print_')));

    const finalizado = embedPainelPartida({
      partida: { ...partida, status: 'FINALIZADA', vencedorId: 'time-a' },
      timeA: times.a,
      timeB: times.b
    });
    assert.equal(toActionRows(finalizado.components)[0].toJSON().components.length, 2);
    assert.match(finalizado.embeds[0].footer.text, /Vencedor: Ômega Esport/);
  });
});

test('preview do bracket envia ActionRows sem aninhamento extra', async () => {
  const Campeonato = require('../src/db/models/campeonato');
  const Partida = require('../src/db/models/partida');
  const bracketService = require('../src/features/campeonato/services/bracket');
  const { register } = require('../src/features/campeonato/interactions');
  const campeonatoId = 'a'.repeat(24);
  const customId = `btn_camp_gerar_bracket_${campeonatoId}`;
  const originals = [
    [Campeonato, 'findById'],
    [Partida, 'findOne'],
    [bracketService, 'previewBracket']
  ].map(([target, key]) => [target, key, Object.getOwnPropertyDescriptor(target, key)]);
  Campeonato.findById = () => ({ lean: async () => ({ nome: 'Copa Ômega', rank: 'ouro' }) });
  Partida.findOne = () => ({ lean: async () => null });
  bracketService.previewBracket = async () => ({
    partidas: [],
    formato: 'single',
    modo: '1v1',
    intervalo: 15,
    totalPartidas: 0,
    partidasExibidas: 0,
    canvas: null
  });

  try {
    let handler;
    const registry = new Proxy({}, {
      get: (_target, method) => (...args) => {
        if (method === 'button' && args[0] instanceof RegExp && args[0].test(customId)) {
          handler = args[1];
        }
      }
    });
    register(registry);
    assert.equal(typeof handler, 'function');

    let response;
    await handler({
      customId,
      member: { permissions: { has: () => true } },
      deferReply: async () => {},
      editReply: async (options) => { response = options; }
    });

    assert.equal(response.components.length, 1);
    assert.equal(Array.isArray(response.components[0]), false);
    assert.equal(response.components[0].toJSON().components.length, 2);
  } finally {
    for (const [target, key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else delete target[key];
    }
  }
});

test('painel de campeonato arquivado só oferece restaurar (reversível)', () => {
  comEnv({}, () => {
    const { buildPainelOrganizadorCampeonato } = require('../src/features/campeonato/interactions');
    const painel = buildPainelOrganizadorCampeonato({
      campeonato: {
        _id: 'campeonato-id',
        nome: 'Copa Ômega',
        rank: 'ouro',
        status: 'INSCRICOES_ABERTAS',
        arquivado: true
      }
    });
    assert.match(painel.embeds[3].title, /Campeonato arquivado/);
    assert.equal(painel.components.length, 1);
    assert.equal(painel.components[0].toJSON().components[0].custom_id, 'btn_camp_restaurar_campeonato_campeonato-id');
  });
});

test('painel de criação empilha escolhas gerais e mostra opções condicionais na segunda etapa', () => {
  comEnv({}, () => {
    const { buildConfigPanel } = require('../src/features/campeonato/interactions');
    const configBase = {
      nome: 'Copa Ômega',
      dataInicio: new Date('2026-12-01T00:00:00'),
      dataLimiteInscricoes: new Date('2026-11-30T00:00:00'),
      horarioInicio: '19:00',
      descricao: '',
      ranksSelecionados: ['ouro'],
      simultaneo: true
    };
    const painelGeral = buildConfigPanel('organizador', {
      ...configBase,
      etapa: 'geral',
      modo: null,
      baseadoEmInscricoes: null
    });
    const linhasGerais = painelGeral.components.map((linha) => linha.toJSON().components);
    const idsGerais = linhasGerais.flat().map((componente) => componente.custom_id);
    assert.equal(linhasGerais.length, 5);
    assert.deepEqual(idsGerais.slice(0, 4), [
      'modo_jogo',
      'ranks_selecao',
      'simultaneidade',
      'modo_entrada'
    ]);
    assert.equal(painelGeral.embeds[0].title, '⚙️ Configurar Campeonato — Etapa 1/2');
    assert.equal(painelGeral.embeds[0].description,
      '**Copa Ômega** • 01/12/2026 às 19:00\nInscrições abertas até: 30/11/2026, 00:00\n\n⚔️ Modo: escolha abaixo\n🏅 Ranks: 🥇 Ouro\n⏱️ Partidas: simultâneas · semifinal e final sequenciais\n⏳ Duração estimada por rank (eliminatória simples, intervalo de 20min entre rodadas): 8 times ~1h35 · 16 times ~1h55 · 32 times ~2h15\n👥 Times: escolha abaixo\n\nFalta escolher: modo de jogo, limite de times.');
    assert.equal('fields' in painelGeral.embeds[0], false);
    const [menuModo, menuRanks, menuSimultaneidade, menuEntrada] = linhasGerais.slice(0, 4).map((linha) => linha[0]);
    assert.deepEqual(
      [menuModo.custom_id, menuModo.placeholder, menuModo.min_values, menuModo.max_values],
      ['modo_jogo', '⚔️ Escolha o modo de jogo', 1, 1]
    );
    assert.deepEqual(menuModo.options.slice(0, 4).map(({ label, value, emoji, description }) => ({
      label, value, emoji: emoji.name, description
    })), [
      { label: 'Duelos (x1)', value: 'duelos', emoji: '⚔️', description: '1v1' },
      { label: 'Duplas (x2)', value: 'duplas', emoji: '👥', description: '2v2' },
      { label: 'Triplas (x3)', value: '3v3', emoji: '⚔️', description: '3v3' },
      { label: 'Esquadrões (x4)', value: 'squad', emoji: '🛡️', description: '4v4 · revezamento de duplas' }
    ]);
    assert.deepEqual(
      [menuRanks.custom_id, menuRanks.min_values, menuRanks.max_values, menuRanks.placeholder],
      ['ranks_selecao', 1, 8, '1 rank selecionado']
    );
    assert.equal(menuRanks.options.length, 8);
    assert.deepEqual(
      [menuSimultaneidade.custom_id, menuSimultaneidade.min_values, menuSimultaneidade.max_values],
      ['simultaneidade', 1, 1]
    );
    assert.deepEqual(
      [menuEntrada.custom_id, menuEntrada.min_values, menuEntrada.max_values],
      ['modo_entrada', 1, 1]
    );
    assert.deepEqual(menuEntrada.options.map((opcao) => opcao.label), [
      'Times Ilimitados',
      'Definir Limite'
    ]);
    assert.ok(idsGerais.includes('continuar_etapa1'));
    assert.ok(idsGerais.includes('cancelar_camp'));
    const [botaoContinuar, botaoCancelar] = linhasGerais[4];
    assert.deepEqual(
      [botaoContinuar.custom_id, botaoContinuar.label, botaoContinuar.style, botaoContinuar.emoji.name],
      ['continuar_etapa1', 'Continuar →', 1, '➡️']
    );
    assert.deepEqual(
      [botaoCancelar.custom_id, botaoCancelar.label, botaoCancelar.style],
      ['cancelar_camp', 'Cancelar', 4]
    );
    const painelComTresRanks = buildConfigPanel('organizador', {
      ...configBase,
      ranksSelecionados: ['omega_champion', 'champion', 'diamante'],
      etapa: 'geral',
      modo: null,
      baseadoEmInscricoes: null
    });
    const ranksSelecionados = painelComTresRanks.components[1].toJSON().components[0];
    assert.equal(ranksSelecionados.placeholder, '3 ranks selecionados');
    assert.match(painelComTresRanks.embeds[0].description, /Ranks: 👑 Ômega Champion, 🏅 Champion, 💎 Diamante/);

    const painelManual = buildConfigPanel('organizador', {
      ...configBase,
      etapa: 'avancado',
      modo: '2v2',
      tipoDupla: 'FIXA',
      baseadoEmInscricoes: false,
      formato: null,
      limiteInscricoes: 4
    });
    const linhasManuais = painelManual.components.map((linha) => linha.toJSON().components);
    const idsManuais = linhasManuais.flat().map((componente) => componente.custom_id);
    const menuFormato = linhasManuais.flat().find((componente) => componente.custom_id === 'select_config_formato');
    assert.ok(menuFormato);
    assert.ok(!menuFormato.options.some((opcao) => opcao.value === 'grupos-mata-mata'));
    assert.ok(idsManuais.includes('btn_config_limite'));
    assert.ok(!idsManuais.includes('btn_config_participantes'));
    assert.ok(!idsManuais.includes('modo_entrada'));
    const botaoCriar = linhasManuais.flat().find((componente) => componente.custom_id === 'btn_config_criar');
    assert.equal(botaoCriar.disabled, true);

    const painelManualComFormato = buildConfigPanel('organizador', {
      ...configBase,
      etapa: 'avancado',
      modo: '2v2',
      tipoDupla: 'FIXA',
      baseadoEmInscricoes: false,
      formato: 'single',
      limiteInscricoes: 4
    });
    const botoesManualComFormato = painelManualComFormato.components
      .flatMap((linha) => linha.toJSON().components);
    assert.equal(
      botoesManualComFormato.find((componente) => componente.custom_id === 'btn_config_criar').disabled,
      false
    );

    const painelAberto = buildConfigPanel('organizador', {
      ...configBase,
      etapa: 'avancado',
      modo: '1v1',
      baseadoEmInscricoes: true,
      formato: 'single'
    });
    const idsAbertos = painelAberto.components
      .flatMap((linha) => linha.toJSON().components)
      .map((componente) => componente.custom_id);
    assert.ok(!idsAbertos.includes('btn_config_limite'));
    assert.ok(!idsAbertos.includes('select_config_tipo_dupla'));
    assert.ok(idsAbertos.includes('select_config_formato'));
  });
});

test('configuração exige limite compatível e bloqueia grupos abaixo de oito times', () => {
  comEnv({}, () => {
    const { isConfigComplete, obterFormatosDisponiveis } = require('../src/features/campeonato/interactions');
    const configBase = {
      modo: '2v2',
      tipoDupla: 'FIXA',
      ranksSelecionados: ['ouro'],
      baseadoEmInscricoes: false
    };
    assert.equal(isConfigComplete({ ...configBase, formato: 'single', limiteInscricoes: 3 }), false);
    assert.equal(isConfigComplete({ ...configBase, formato: 'single', limiteInscricoes: 4 }), true);
    assert.equal(isConfigComplete({ ...configBase, formato: 'single', limiteInscricoes: 500 }), true);
    assert.equal(isConfigComplete({ ...configBase, formato: 'grupos-mata-mata', limiteInscricoes: 7 }), false);
    assert.equal(isConfigComplete({ ...configBase, formato: 'grupos-mata-mata', limiteInscricoes: 8 }), true);
    assert.ok(!obterFormatosDisponiveis({ ...configBase, limiteInscricoes: 4 })
      .some((formato) => formato.value === 'grupos-mata-mata'));
    assert.ok(obterFormatosDisponiveis({ ...configBase, baseadoEmInscricoes: true })
      .some((formato) => formato.value === 'grupos-mata-mata'));
  });
});

test('formulário de inscrição respeita o limite de cinco campos e divide a lista em etapas', () => {
  comEnv({}, () => {
    const { construirModalInscricaoTime } = require('../src/features/campeonato/interactions');
    const campeonato = { _id: '0123456789abcdef01234567', maxJogadoresPorTime: 12 };
    const etapaInicial = construirModalInscricaoTime(campeonato, 0, 0).toJSON();
    const etapaSeguinte = construirModalInscricaoTime(campeonato, 1, 3).toJSON();
    const etapaFinal = construirModalInscricaoTime(campeonato, 2, 8).toJSON();
    const customIds = (modal) => modal.components.map((row) => row.components[0].custom_id);

    assert.equal(etapaInicial.components.length, 5);
    assert.deepEqual(customIds(etapaInicial), [
      'inscricao_time_nome',
      'inscricao_time_capitao',
      'inscricao_time_jogador_0',
      'inscricao_time_jogador_1',
      'inscricao_time_jogador_2'
    ]);
    assert.equal(etapaSeguinte.components.length, 5);
    assert.deepEqual(customIds(etapaFinal), [
      'inscricao_time_jogador_8',
      'inscricao_time_jogador_9',
      'inscricao_time_jogador_10'
    ]);
  });
});

test('inscreverTimeCompleto associa os nicks informados às contas Discord validadas', async () => {
  await comEnv({}, async () => {
    const Time = require('../src/db/models/time');
    const PerfilMembro = require('../src/db/models/perfilMembro');
    const { inscreverTimeCompleto } = require('../src/features/campeonato/services/inscricao');
    const originais = {
      findOne: Time.findOne,
      countDocuments: Time.countDocuments,
      create: Time.create,
      perfilFindOne: PerfilMembro.findOne
    };
    let timeCriado;
    Time.findOne = () => ({ lean: async () => null });
    Time.countDocuments = async () => 0;
    Time.create = async (dados) => {
      timeCriado = { ...dados, _id: 'time-id' };
      return timeCriado;
    };
    PerfilMembro.findOne = async ({ userId }) => ({
      userId,
      rankX1: 'ouro',
      nick_principal: `Perfil-${userId}`
    });
    const integrante = (id) => ({
      id,
      roles: { cache: { has: (roleId) => roleId === '6' } }
    });

    try {
      const resultado = await inscreverTimeCompleto({
        guild: { id: 'guild-id' },
        campeonato: {
          _id: 'campeonato-id',
          rank: 'ouro',
          modo: '2v2',
          maxJogadoresPorTime: 2,
          status: 'INSCRICOES_ABERTAS',
          baseadoEmInscricoes: true
        },
        capitao: integrante('capitao'),
        nickCapitao: 'NickCapitao',
        nomeTime: 'Time Omega',
        jogadores: [{ member: integrante('jogador'), nick: 'NickJogador' }]
      });

      assert.equal(resultado.time.nome, 'Time Omega');
      assert.deepEqual(timeCriado.jogadores.map(({ userId, nickSnapshot, isCapitao }) => ({ userId, nickSnapshot, isCapitao })), [
        { userId: 'capitao', nickSnapshot: 'NickCapitao', isCapitao: true },
        { userId: 'jogador', nickSnapshot: 'NickJogador', isCapitao: false }
      ]);
    } finally {
      Time.findOne = originais.findOne;
      Time.countDocuments = originais.countDocuments;
      Time.create = originais.create;
      PerfilMembro.findOne = originais.perfilFindOne;
    }
  });
});

test('anunciarInscricaoPublicamente publica apenas o nome do time e o total de inscrições', async () => {
  await comEnv({}, async () => {
    const Campeonato = require('../src/db/models/campeonato');
    const Time = require('../src/db/models/time');
    const { anunciarInscricaoPublicamente } = require('../src/features/campeonato/interactions');
    const originais = {
      campeonatoFindById: Campeonato.findById,
      timeFindById: Time.findById,
      timeCountDocuments: Time.countDocuments
    };
    const mensagens = [];
    Campeonato.findById = () => ({
      lean: async () => ({
        nome: 'Copa Ômega',
        canais: { inscricoes: 'inscricoes-id' }
      })
    });
    Time.findById = () => ({
      lean: async () => ({
        nome: 'Time das Corujas',
        jogadores: [{ nickSnapshot: 'nick-privado', telefone: '5511999999999' }]
      })
    });
    Time.countDocuments = async () => 7;

    try {
      await anunciarInscricaoPublicamente('campeonato-id', 'time-id', {
        channels: {
          fetch: async (id) => ({
            id,
            isTextBased: () => true,
            send: async (payload) => mensagens.push(payload)
          })
        }
      });

      assert.equal(mensagens.length, 1);
      assert.equal(
        mensagens[0].content,
        '✅ **Time das Corujas** se inscreveu em **Copa Ômega**! Já são **7 inscrições**.'
      );
      assert.doesNotMatch(mensagens[0].content, /nick-privado|5511999999999/);
      assert.equal(mensagens[0].embeds, undefined);
    } finally {
      Campeonato.findById = originais.campeonatoFindById;
      Time.findById = originais.timeFindById;
      Time.countDocuments = originais.timeCountDocuments;
    }
  });
});

test('serviço e validação de inscrição exportam a mesma classe de erro', () => {
  comEnv({}, () => {
    const { InscricaoError: erroDoServico } = require('../src/features/campeonato/services/inscricao');
    const { InscricaoError: erroDaValidacao } = require('../src/features/campeonato/validators/inscricao');
    assert.equal(typeof erroDoServico, 'function');
    assert.equal(erroDoServico, erroDaValidacao);
  });
});

test('publicarPaineisCampeonato publica os painéis e registra suas mensagens', async () => {
  await comEnv({}, async () => {
    const { publicarPaineisCampeonato } = require('../src/features/campeonato/interactions');
    const canais = new Map();
    let proximaMensagemId = 1;
    let salvou = false;

    for (const nome of ['inscricoes', 'organizador', 'avisos']) {
      canais.set(`${nome}-id`, {
        id: `${nome}-id`,
        isTextBased: () => true,
        mensagens: [],
        async send(payload) {
          this.mensagens.push(payload);
          const id = `mensagem-${proximaMensagemId++}`;
          return {
            id,
            components: (payload.components || []).map((row) => ({
              components: row.components.map((component) => ({ customId: component.data.custom_id }))
            }))
          };
        }
      });
    }

    const guild = {
      channels: {
        fetch: async (id) => canais.get(id)
      }
    };
    const campeonato = {
      _id: 'campeonato-id',
      nome: 'Ômega #42 - OURO',
      rank: 'ouro',
      modo: '3v3',
      tipoDupla: 'SORTEADA',
      status: 'INSCRICOES_ABERTAS',
      baseadoEmInscricoes: true,
      canais: {
        inscricoes: 'inscricoes-id',
        organizador: 'organizador-id',
        avisos: 'avisos-id'
      },
      save: async () => { salvou = true; }
    };

    const resultado = await publicarPaineisCampeonato(guild, campeonato);

    assert.deepEqual(resultado, { inscricoes: true, organizador: true, avisos: true });
    assert.equal(canais.get('inscricoes-id').mensagens.length, 1);
    assert.ok(canais.get('inscricoes-id').mensagens[0].components[0].components
      .some((component) => component.data.custom_id.startsWith('btn_camp_inscrever')));
    assert.equal(canais.get('organizador-id').mensagens.length, 1);
    assert.equal(canais.get('organizador-id').mensagens[0].embeds.length, 4);
    assert.ok(canais.get('organizador-id').mensagens[0].components
      .some((row) => row.components.some((component) => component.data.custom_id === 'btn_camp_broadcast')));
    assert.equal(canais.get('avisos-id').mensagens.length, 1);
    assert.ok(campeonato.painelOrganizador.fixaMessageId);
    assert.ok(campeonato.painelOrganizador.mensagens.gestao);
    assert.equal(salvou, true);
  });
});

test('publicarPaineisCampeonato continua publicando outros painéis se inscrição falhar', async () => {
  await comEnv({}, async () => {
    const { publicarPaineisCampeonato } = require('../src/features/campeonato/interactions');
    const ids = ['inscricoes-id', 'organizador-id', 'avisos-id'];
    const guild = {
      channels: {
        fetch: async (id) => ({
          id,
          isTextBased: () => true,
          async send() {
            if (id === 'inscricoes-id') throw new Error('Falha simulada');
            return { id: `mensagem-${id}`, components: [] };
          }
        })
      }
    };
    const campeonato = {
      _id: 'campeonato-id',
      nome: 'Ômega #42 - OURO',
      rank: 'ouro',
      modo: '3v3',
      status: 'INSCRICOES_ABERTAS',
      baseadoEmInscricoes: true,
      canais: {
        inscricoes: ids[0],
        organizador: ids[1],
        avisos: ids[2]
      },
      save: async () => {}
    };
    const logAnterior = console.error;
    console.error = () => {};
    try {
      const resultado = await publicarPaineisCampeonato(guild, campeonato);
      assert.deepEqual(resultado, { inscricoes: false, organizador: true, avisos: true });
      assert.equal(campeonato.painelInscricaoErro, true);
    } finally {
      console.error = logAnterior;
    }
  });
});

test('atualizarPainelOrganizadorCampeonato edita a mensagem persistida', async () => {
  await comEnv({}, async () => {
    const interactions = require('../src/features/campeonato/interactions');
    const Campeonato = require('../src/db/models/campeonato');
    const Time = require('../src/db/models/time');
    const Partida = require('../src/db/models/partida');
    const campeonato = {
      _id: 'campeonato-id',
      nome: 'Copa Ômega',
      rank: 'ouro',
      status: 'INSCRICOES_ABERTAS',
      baseadoEmInscricoes: true,
      canais: { organizador: 'organizador-id' },
      painelOrganizador: { fixaMessageId: 'painel-id' }
    };
    const time = { _id: 'time-id', nome: 'Time atualizado', jogadores: [] };
    const mensagem = {
      id: 'painel-id',
      async edit(payload) { this.payload = payload; }
    };
    const originais = {
      campeonatoFindById: Campeonato.findById,
      timeFind: Time.find,
      partidaFind: Partida.find
    };
    Campeonato.findById = () => ({ lean: async () => campeonato });
    Time.find = () => ({ lean: async () => [time] });
    Partida.find = () => ({
      sort() { return this; },
      lean: async () => []
    });
    interactions.setCampeonatoClient({
      channels: {
        fetch: async () => ({
          isTextBased: () => true,
          messages: { fetch: async () => mensagem }
        })
      }
    });

    try {
      const atualizado = await interactions.atualizarPainelOrganizadorCampeonato('campeonato-id');
      assert.equal(atualizado, true);
      assert.match(mensagem.payload.embeds[1].description, /Time atualizado/);
      assert.equal(mensagem.payload.embeds.length, 4);
    } finally {
      interactions.setCampeonatoClient(null);
      Campeonato.findById = originais.campeonatoFindById;
      Time.find = originais.timeFind;
      Partida.find = originais.partidaFind;
    }
  });
});

test('finalizacao.podio - ordenação', async (t) => {
  await t.test('_posicionarSemifinalistas ordena por pontos, vitorias, menos wo', () => {
    comEnv({}, () => {
      const { _posicionarSemifinalistas } = require('../src/features/campeonato/services/finalizacao');
      const perfis = [
        { _id: 'a', pontos: 3, vitorias: 1, woTomados: 0 },
        { _id: 'b', pontos: 6, vitorias: 2, woTomados: 0 },
        { _id: 'c', pontos: 6, vitorias: 2, woTomados: 1 }
      ];
      const r = _posicionarSemifinalistas(perfis);
      assert.equal(r[0]._id, 'b');
      assert.equal(r[1]._id, 'c');
      assert.equal(r[2]._id, 'a');
    });
  });

  await t.test('desclassificados sao ignorados na ordenação', () => {
    comEnv({}, () => {
      const { _posicionarSemifinalistas } = require('../src/features/campeonato/services/finalizacao');
      const perfis = [
        { _id: 'a', pontos: 99, vitorias: 9, woTomados: 0, desclassificado: true },
        { _id: 'b', pontos: 3, vitorias: 1, woTomados: 0 }
      ];
      const r = _posicionarSemifinalistas(perfis);
      assert.equal(r[0]._id, 'b');
    });
  });
});

test('admin.AjustarPlacarValidacao', async (t) => {
  await t.test('parsePlacar para ajuste deve validar formato', () => {
    comEnv({}, () => {
      const { parsePlacar } = require('../src/features/campeonato/validators/placar');
      assert.deepEqual(parsePlacar('3x2'), { golsA: 3, golsB: 2 });
      assert.equal(parsePlacar('abc'), null);
    });
  });
});

test('notificacoes.notificarCampeao - sem client', async (t) => {
  await t.test('retorna CLIENT_INDISPONIVEL quando nao ha client', async () => {
    comEnv({}, async () => {
      const { notificarCampeao, _setClient } = require('../src/features/campeonato/services/notificacoes');
      _setClient(null);
      const r = await notificarCampeao({
        campeonatoId: 'c1',
        vencedor: { capitaoId: 'u1', nome: 'Time A' },
        podio: [{ posicao: 1, nome: 'Time A' }, { posicao: 2, nome: 'Time B' }]
      });
      assert.equal(r.ok, false);
      assert.equal(r.motivo, 'CLIENT_INDISPONIVEL');
    });
  });

  await t.test('lança quando vencedor sem capitaoId', async () => {
    comEnv({}, async () => {
      const { notificarCampeao, NotificacaoError } = require('../src/features/campeonato/services/notificacoes');
      await assert.rejects(
        () => notificarCampeao({ campeonatoId: 'c1', vencedor: { nome: 'A' } }),
        (err) => err instanceof NotificacaoError && err.code === 'VENCEDOR_SEM_CAPITAO'
      );
    });
  });

  await t.test('com client mockado envia DM com sucesso', async () => {
    comEnv({}, async () => {
      const { notificarCampeao, _setClient } = require('../src/features/campeonato/services/notificacoes');
      let enviado = null;
      const fakeClient = {
        users: {
          fetch: async (id) => ({
            send: async (msg) => { enviado = { id, msg }; }
          })
        }
      };
      _setClient(fakeClient);
      const r = await notificarCampeao({
        campeonatoId: 'c1',
        vencedor: { capitaoId: 'u1', nome: 'Time A' },
        podio: [{ posicao: 1, nome: 'Time A' }, { posicao: 2, nome: 'Time B' }]
      });
      assert.equal(r.ok, true);
      assert.equal(enviado.id, 'u1');
      assert.match(enviado.msg.embeds[0].title, /campeão/i);
      assert.match(enviado.msg.embeds[0].description, /Time A/);
    });
  });
});

test('embeds novos da Fase 3 existem', () => {
  comEnv({}, () => {
    const embeds = require('../src/features/campeonato/embeds');
    assert.equal(typeof embeds.embedCampeaoDefinido, 'function');
    assert.equal(typeof embeds.embedPainelAdmin, 'function');
    assert.equal(typeof embeds.embedCancelamentoConfirmado, 'function');
    assert.equal(typeof embeds.embedReaberturaConfirmada, 'function');
    assert.equal(typeof embeds.embedTimeDesclassificado, 'function');
    assert.equal(typeof embeds.embedPlacarAjustado, 'function');
  });
});
