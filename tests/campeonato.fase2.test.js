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

test('placar.parsePlacar / placarEhValido', async (t) => {
  await t.test('aceita formatos 2x1, 3x0, 10x10', () => {
    comEnv({}, () => {
      const { parsePlacar } = require('../src/features/campeonato/validators/placar');
      assert.deepEqual(parsePlacar('2x1'), { golsA: 2, golsB: 1 });
      assert.deepEqual(parsePlacar('3X0'), { golsA: 3, golsB: 0 });
      assert.deepEqual(parsePlacar('10 x 10'), { golsA: 10, golsB: 10 });
    });
  });

  await t.test('rejeita formatos invalidos', () => {
    comEnv({}, () => {
      const { parsePlacar, placarEhValido } = require('../src/features/campeonato/validators/placar');
      assert.equal(parsePlacar('2-1'), null);
      assert.equal(parsePlacar('2'), null);
      assert.equal(parsePlacar('abc'), null);
      assert.equal(parsePlacar(''), null);
      assert.equal(placarEhValido('1x1'), true);
      assert.equal(placarEhValido('1-1'), false);
    });
  });
});

test('bracket.parearChaves', async (t) => {
  await t.test('4 times → R1=2, FINAL=1 (total 3)', () => {
    comEnv({}, () => {
      const { parearChaves } = require('../src/features/campeonato/services/bracket');
      const t4 = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }, { _id: 'd' }];
      const c4 = parearChaves(t4, () => 0.5);
      // 4 times (power of 2): R1=2, FINAL=1 = 3 total (N-1)
      assert.equal(c4.length, 3);
      const r1 = c4.filter(p => p.fase === 'R1');
      assert.equal(r1.length, 2);
      assert.equal(r1[0].fase, 'R1');
    });
  });

  await t.test('3 times → R1=1, FINAL=1 (total 2, no BYE vs BYE)', () => {
    comEnv({}, () => {
      const { parearChaves } = require('../src/features/campeonato/services/bracket');
      const t3 = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }];
      const c = parearChaves(t3, () => 0.5);
      // 3 times: nextPow2=4, BYEs=1, R1=1 match, FINAL=1 match = 2 total (N-1)
      assert.equal(c.length, 2);
      const r1 = c.filter(p => p.fase === 'R1');
      assert.equal(r1.length, 1);
      // No R1/R2 match should have both teams null (BYE vs BYE)
      const byeVsBye = c.filter(p => (p.fase === 'R1' || p.fase === 'R2') && !p.timeA && !p.timeB);
      assert.equal(byeVsBye.length, 0);
    });
  });

  await t.test('5 times → R1=1, R2=2, FINAL=1 (total 4, no BYE vs BYE)', () => {
    comEnv({}, () => {
      const { parearChaves, proximaPotenciaDe2 } = require('../src/features/campeonato/services/bracket');
      assert.equal(proximaPotenciaDe2(5), 8);
      const t5 = Array.from({ length: 5 }, (_, i) => ({ _id: 't' + i }));
      const c = parearChaves(t5, () => 0.5);
      // 5 times: nextPow2=8, BYEs=3, R1=1, R2=2, FINAL=1 = 4 total (N-1)
      assert.equal(c.length, 4);
      const r1 = c.filter(p => p.fase === 'R1');
      assert.equal(r1.length, 1);
      const r2 = c.filter(p => p.fase === 'R2');
      assert.equal(r2.length, 2);
      // No R1/R2 match should have both teams null (BYE vs BYE)
      const byeVsBye = c.filter(p => (p.fase === 'R1' || p.fase === 'R2') && !p.timeA && !p.timeB);
      assert.equal(byeVsBye.length, 0);
    });
  });
});

test('bracket preview e geração exigem ao menos quatro times', async () => {
  await comEnv({}, async () => {
    const Campeonato = require('../src/db/models/campeonato');
    const Time = require('../src/db/models/time');
    const { gerarBracket, previewBracket, BracketError } = require('../src/features/campeonato/services/bracket');
    const originais = { findById: Campeonato.findById, find: Time.find };
    Campeonato.findById = () => ({ lean: async () => ({ guildId: 'guild-id' }) });
    Time.find = () => ({ lean: async () => [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }] });

    try {
      await assert.rejects(
        () => gerarBracket('campeonato-id'),
        (error) => error instanceof BracketError && error.code === 'BRACKET_MIN_TIMES' && /4 times/.test(error.message)
      );
      await assert.rejects(
        () => previewBracket('campeonato-id'),
        (error) => error instanceof BracketError && error.code === 'BRACKET_MIN_TIMES' && /4 times/.test(error.message)
      );
    } finally {
      Campeonato.findById = originais.findById;
      Time.find = originais.find;
    }
  });
});

test('geradores locais cobrem formatos, BYEs e contagens sem máximo por formato', () => {
  const {
    gerarPlanoFormato,
    fasesEliminatoria,
    validarQuantidadeTimes
  } = require('../src/features/campeonato/services/formatos');

  for (const quantidade of [4, 5, 8, 17]) {
    const times = Array.from({ length: quantidade }, (_, i) => ({ _id: `time-${i}` }));
    assert.equal(gerarPlanoFormato('single', times).length, quantidade - 1);
    assert.equal(gerarPlanoFormato('double', times).length, 2 * quantidade - 2);
    assert.equal(gerarPlanoFormato('round-robin', times).length, quantidade * (quantidade - 1) / 2);
  }
  const chaveDeCinco = gerarPlanoFormato(
    'single',
    Array.from({ length: 5 }, (_, i) => ({ _id: `bye-${i}` }))
  );
  assert.equal(chaveDeCinco.filter((partida) => partida.rodada === 1).length, 1);
  assert.equal(chaveDeCinco.filter((partida) => partida.rodada === 2).length, 2);

  const times = Array.from({ length: 8 }, (_, i) => ({ _id: `group-${i}` }));
  const grupos = gerarPlanoFormato('grupos-mata-mata', times);
  assert.equal(grupos.length, 4);
  assert.ok(grupos.every((partida) => partida.fase.startsWith('GRUPO_')));
  assert.equal(validarQuantidadeTimes('grupos-mata-mata', 7), false);
  assert.equal(validarQuantidadeTimes('grupos-mata-mata', 8), true);
  assert.equal(validarQuantidadeTimes('single', 3), false);
  assert.deepEqual(fasesEliminatoria(4).map((fase) => fase.key), ['semis', 'final']);
  assert.deepEqual(fasesEliminatoria(8).map((fase) => fase.key), ['quartas', 'semis', 'final']);
  assert.deepEqual(fasesEliminatoria(32).map((fase) => fase.key), ['classificatorias', 'quartas', 'semis', 'final']);
});

test('avança vencedores e perdedores para os lados corretos na dupla eliminação', async () => {
  await comEnv({}, async () => {
    const Partida = require('../src/db/models/partida');
    const { gerarPlanoFormato } = require('../src/features/campeonato/services/formatos');
    const { persistirPlano, propagarResultadoPartida } = require('../src/features/campeonato/services/bracket');
    const originais = {
      create: Partida.create,
      findById: Partida.findById
    };
    const documentos = new Map();
    let sequencia = 0;
    Partida.create = async (dados) => {
      const documento = {
        ...dados,
        _id: `partida-${++sequencia}`,
        markModified() {},
        async save() { documentos.set(String(this._id), this); return this; }
      };
      documentos.set(String(documento._id), documento);
      return documento;
    };
    Partida.findById = async (id) => documentos.get(String(id)) || null;

    try {
      const nodes = gerarPlanoFormato('double', Array.from({ length: 8 }, (_, i) => ({ _id: `time-${i}` })));
      const partidas = await persistirPlano({
        campeonato: { _id: 'camp', dataEvento: new Date() },
        guildId: 'guild',
        nodes,
        formato: 'double'
      });
      const primeiraRodada = partidas.filter((partida) => partida.fase === 'WINNERS_R1');
      for (const partida of primeiraRodada) {
        partida.status = 'FINALIZADA';
        partida.vencedorId = partida.timeA;
        await propagarResultadoPartida(partida._id);
      }

      const winnersRoundTwo = partidas.filter((partida) => partida.fase === 'WINNERS_R2');
      const losersRoundOne = partidas.filter((partida) => partida.fase === 'LOSERS_R1');
      assert.equal(winnersRoundTwo.length, 2);
      assert.ok(winnersRoundTwo.every((partida) => partida.timeA && partida.timeB));
      assert.equal(losersRoundOne.length, 2);
      assert.ok(losersRoundOne.every((partida) => partida.timeA && partida.timeB));
      const intervaloLower = losersRoundOne[0].estimatedStartAt - primeiraRodada[0].estimatedStartAt;
      assert.equal(Math.round(intervaloLower / 60000), 20);
    } finally {
      Partida.create = originais.create;
      Partida.findById = originais.findById;
    }
  });
});

test('grupos criam mata-mata automaticamente uma única vez quando todas as partidas terminam', async () => {
  await comEnv({}, async () => {
    const Partida = require('../src/db/models/partida');
    const Campeonato = require('../src/db/models/campeonato');
    const { gerarPlanoFormato } = require('../src/features/campeonato/services/formatos');
    const { persistirPlano, propagarResultadoPartida } = require('../src/features/campeonato/services/bracket');
    const originais = {
      create: Partida.create,
      find: Partida.find,
      findById: Partida.findById,
      findOne: Partida.findOne,
      updateOne: Campeonato.updateOne,
      findByIdCampeonato: Campeonato.findById
    };
    const documentos = new Map();
    const estadoBracket = { gruposAvancados: false, gruposAvancando: false };
    let sequencia = 0;
    Partida.create = async (dados) => {
      const documento = {
        ...dados,
        _id: `grupo-partida-${++sequencia}`,
        markModified() {},
        async save() { documentos.set(String(this._id), this); return this; }
      };
      documentos.set(String(documento._id), documento);
      return documento;
    };
    Partida.findById = async (id) => documentos.get(String(id)) || null;
    Partida.findOne = async () => null;
    Partida.find = (filtro) => ({
      lean: async () => [...documentos.values()].filter((partida) =>
        String(partida.campeonatoId) === String(filtro.campeonatoId)
        && (filtro.fase instanceof RegExp ? filtro.fase.test(partida.fase) : true))
    });
    Campeonato.findById = () => ({ lean: async () => ({ _id: 'camp', intervaloPartidasMin: 20 }) });
    Campeonato.updateOne = async (_filtro, atualizacao) => {
      const set = atualizacao.$set || {};
      if (set['bracket.gruposAvancando'] === true) {
        if (estadoBracket.gruposAvancados || estadoBracket.gruposAvancando) return { modifiedCount: 0 };
        estadoBracket.gruposAvancando = true;
      }
      if (set['bracket.gruposAvancados'] === true) estadoBracket.gruposAvancados = true;
      if (set['bracket.gruposAvancando'] === false) estadoBracket.gruposAvancando = false;
      return { modifiedCount: 1 };
    };

    try {
      const times = Array.from({ length: 8 }, (_, i) => ({ _id: `time-${i}` }));
      const grupos = await persistirPlano({
        campeonato: { _id: 'camp', dataEvento: new Date() },
        guildId: 'guild',
        nodes: gerarPlanoFormato('grupos-mata-mata', times),
        formato: 'grupos-mata-mata'
      });
      for (const partida of grupos) {
        partida.status = 'FINALIZADA';
        partida.vencedorId = partida.timeA;
        partida.placarEnviado = { timeA: { placar: '2x0' } };
      }

      await propagarResultadoPartida(grupos[grupos.length - 1]._id);
      const mataMata = [...documentos.values()].filter((partida) => partida.fase.startsWith('KNOCKOUT_'));
      assert.equal(mataMata.length, 7);
      assert.equal(mataMata.filter((partida) => partida.rodada === 1).length, 4);
      const primeiraRodadaMataMata = mataMata.filter((partida) => partida.fase === 'KNOCKOUT_R1');
      assert.ok(primeiraRodadaMataMata.every((partida) =>
        Number(String(partida.timeA).split('-')[1]) % 4 !== Number(String(partida.timeB).split('-')[1]) % 4
      ));
      assert.equal(estadoBracket.gruposAvancados, true);

      await propagarResultadoPartida(grupos[grupos.length - 1]._id);
      assert.equal([...documentos.values()].filter((partida) => partida.fase.startsWith('KNOCKOUT_')).length, 7);
    } finally {
      Partida.create = originais.create;
      Partida.find = originais.find;
      Partida.findById = originais.findById;
      Partida.findOne = originais.findOne;
      Campeonato.updateOne = originais.updateOne;
      Campeonato.findById = originais.findByIdCampeonato;
    }
  });
});

test('classificação dos grupos desempata por pontos, saldo e gols', () => {
  const { calcularClassificacaoGrupos } = require('../src/features/campeonato/services/bracket');
  const partidas = [
    { fase: 'GRUPO_A', timeA: 'a', timeB: 'b', status: 'FINALIZADA', vencedorId: 'a', placarEnviado: { timeA: { placar: '3x0' } } },
    { fase: 'GRUPO_A', timeA: 'a', timeB: 'c', status: 'FINALIZADA', vencedorId: 'a', placarEnviado: { timeA: { placar: '1x0' } } },
    { fase: 'GRUPO_A', timeA: 'b', timeB: 'c', status: 'FINALIZADA', vencedorId: 'b', placarEnviado: { timeA: { placar: '2x0' } } }
  ];
  const tabela = calcularClassificacaoGrupos(partidas);
  assert.deepEqual(tabela.A.map((time) => time.timeId), ['a', 'b', 'c']);
  assert.equal(tabela.A[0].pontos, 6);
});

test('desempate do grupo prioriza o confronto direto antes do saldo de gols', () => {
  const { calcularClassificacaoGrupos } = require('../src/features/campeonato/services/bracket');
  const placar = (timeA, timeB, resultado) => ({
    fase: 'GRUPO_A',
    timeA,
    timeB,
    status: 'FINALIZADA',
    placarEnviado: { timeA: { placar: resultado } }
  });
  const tabela = calcularClassificacaoGrupos([
    placar('time-1', 'time-2', '2x0'),
    placar('time-1', 'time-3', '0x5'),
    placar('time-1', 'time-4', '2x0'),
    placar('time-2', 'time-3', '1x0'),
    placar('time-2', 'time-4', '1x0'),
    placar('time-3', 'time-4', '0x1')
  ]);
  assert.deepEqual(tabela.A.map((time) => time.timeId), ['time-1', 'time-2', 'time-4', 'time-3']);
});

test('canvasBracket.renderSingleBracketPng retorna PNG válido', async (t) => {
  await t.test('4 times geram buffer com header PNG', async () => {
    comEnv({}, async () => {
      const { renderSingleBracketPng } = require('../src/features/campeonato/services/canvasBracket');
      const times = [
        { nome: 'Time-01' },
        { nome: 'Time-02' },
        { nome: 'Time-03' },
        { nome: 'Time-04' }
      ];
      const png = await renderSingleBracketPng({ times, incluirTerceiroLugar: true });
      assert.ok(Buffer.isBuffer(png));
      assert.ok(png.length > 100);
      assert.deepEqual(png.subarray(0, 4), Buffer.from([0x89, 0x50, 0x4E, 0x47]));
    });
  });
});

test('TwoTeamsTiebreaker - Regra 11.2', async (t) => {
  await t.test('2 times com mesmo pontos e vitorias → MD3', () => {
    comEnv({}, () => {
      const TwoTeamsTiebreaker = require('../src/features/campeonato/strategies/TwoTeamsTiebreaker');
      const regulamento = require('../src/config/regulamento');
      const strategy = new TwoTeamsTiebreaker({ partidaService: {}, regulamento });
      const grupo = [
        { timeId: 't1', pontos: 6, vitorias: 2, woTomados: 1, woDados: 1 },
        { timeId: 't2', pontos: 6, vitorias: 2, woTomados: 1, woDados: 1 }
      ];
      const r = strategy.resolver(grupo);
      assert.equal(r.precisaMD3, true);
    });
  });

  await t.test('2 times, vitorias desempatam → vencedor definido', () => {
    comEnv({}, () => {
      const TwoTeamsTiebreaker = require('../src/features/campeonato/strategies/TwoTeamsTiebreaker');
      const regulamento = require('../src/config/regulamento');
      const strategy = new TwoTeamsTiebreaker({ partidaService: {}, regulamento });
      const grupo = [
        { timeId: 't1', pontos: 6, vitorias: 3, woTomados: 0, woDados: 0 },
        { timeId: 't2', pontos: 6, vitorias: 2, woTomados: 0, woDados: 0 }
      ];
      const r = strategy.resolver(grupo);
      assert.equal(r.desempate, true);
      assert.equal(r.criterio, 'vitorias');
      assert.equal(r.vencedorId, 't1');
    });
  });

  await t.test('2 times, mesmo pontos+vitorias, quem tem MENOS WO vence', () => {
    comEnv({}, () => {
      const TwoTeamsTiebreaker = require('../src/features/campeonato/strategies/TwoTeamsTiebreaker');
      const regulamento = require('../src/config/regulamento');
      const strategy = new TwoTeamsTiebreaker({ partidaService: {}, regulamento });
      const grupo = [
        { timeId: 't1', pontos: 6, vitorias: 2, woTomados: 2, woDados: 0 },
        { timeId: 't2', pontos: 6, vitorias: 2, woTomados: 0, woDados: 1 }
      ];
      const r = strategy.resolver(grupo);
      assert.equal(r.desempate, true);
      assert.equal(r.criterio, 'menor-wo-e-penalidades');
      assert.equal(r.vencedorId, 't2');
    });
  });

  await t.test('1 time sozinho não aplica', () => {
    comEnv({}, () => {
      const TwoTeamsTiebreaker = require('../src/features/campeonato/strategies/TwoTeamsTiebreaker');
      const regulamento = require('../src/config/regulamento');
      const strategy = new TwoTeamsTiebreaker({ partidaService: {}, regulamento });
      assert.equal(strategy.podeAplicar([{ timeId: 't1' }]), false);
    });
  });
});

test('ThreePlusTeamsTiebreaker - Regra 11.3', async (t) => {
  await t.test('3 times com mesmos pontos → TRIANGULAR_MD1', () => {
    comEnv({}, () => {
      const ThreePlus = require('../src/features/campeonato/strategies/ThreePlusTeamsTiebreaker');
      const regulamento = require('../src/config/regulamento');
      const strategy = new ThreePlus({ partidaService: {}, regulamento });
      const grupo = [
        { timeId: 't1', pontos: 6, vitorias: 2, woTomados: 0, woDados: 0 },
        { timeId: 't2', pontos: 6, vitorias: 2, woTomados: 0, woDados: 0 },
        { timeId: 't3', pontos: 6, vitorias: 2, woTomados: 0, woDados: 0 }
      ];
      const r = strategy.resolver(grupo);
      assert.equal(r.precisaTriangular, true);
      assert.equal(r.tipo, 'MD1');
      assert.equal(r.times.length, 3);
    });
  });

  await t.test('3 times, 1 com pontos maiores → vencedor definido', () => {
    comEnv({}, () => {
      const ThreePlus = require('../src/features/campeonato/strategies/ThreePlusTeamsTiebreaker');
      const regulamento = require('../src/config/regulamento');
      const strategy = new ThreePlus({ partidaService: {}, regulamento });
      const grupo = [
        { timeId: 't1', pontos: 9, vitorias: 3, woTomados: 0, woDados: 0 },
        { timeId: 't2', pontos: 6, vitorias: 2, woTomados: 0, woDados: 0 },
        { timeId: 't3', pontos: 3, vitorias: 1, woTomados: 0, woDados: 0 }
      ];
      const r = strategy.resolver(grupo);
      assert.equal(r.desempate, true);
      assert.equal(r.criterio, 'mini-tabela');
    });
  });
});

test('classificacao.construirPontuacaoBase (puro)', async (t) => {
  await t.test('3 times com diferentes pontos, vitorias, wo', () => {
    comEnv({}, () => {
      const { construirPontuacaoBase } = require('../src/features/campeonato/services/classificacao');
      const times = [
        { _id: 't1', nome: 'A' },
        { _id: 't2', nome: 'B' },
        { _id: 't3', nome: 'C' }
      ];
      const partidas = [
        { status: 'FINALIZADA', timeA: 't1', timeB: 't2', vencedorId: 't1' },
        { status: 'FINALIZADA', timeA: 't2', timeB: 't3', vencedorId: 't3' },
        { status: 'WO', timeA: 't1', timeB: 't3', vencedorId: 't1' }
      ];
      const r = construirPontuacaoBase(times, partidas);
      const t1 = r.find((x) => x.timeId === 't1');
      const t2 = r.find((x) => x.timeId === 't2');
      const t3 = r.find((x) => x.timeId === 't3');
      assert.equal(t1.pontos, 6);
      assert.equal(t1.vitorias, 2);
      assert.equal(t2.pontos, 0);
      assert.equal(t2.derrotas, 2);
      assert.equal(t3.pontos, 3);
      assert.equal(t3.vitorias, 1);
      assert.equal(t3.woTomados, 1);
    });
  });

  await t.test('partidas nao finalizadas sao ignoradas', () => {
    comEnv({}, () => {
      const { construirPontuacaoBase } = require('../src/features/campeonato/services/classificacao');
      const times = [{ _id: 't1' }, { _id: 't2' }];
      const partidas = [
        { status: 'AGUARDANDO_PLACAR', timeA: 't1', timeB: 't2' },
        { status: 'FINALIZADA', timeA: 't1', timeB: 't2', vencedorId: 't1' }
      ];
      const r = construirPontuacaoBase(times, partidas);
      const t1 = r.find((x) => x.timeId === 't1');
      assert.equal(t1.pontos, 3);
      assert.equal(t1.vitorias, 1);
    });
  });
});

test('classificacao.detectarEmpates', async (t) => {
  await t.test('detecta grupos de 2 e 3+ com mesmos pontos/vitorias', () => {
    comEnv({}, () => {
      const { detectarEmpates } = require('../src/features/campeonato/services/classificacao');
      const ranking = [
        { timeId: 't1', pontos: 9, vitorias: 3 },
        { timeId: 't2', pontos: 6, vitorias: 2 },
        { timeId: 't3', pontos: 6, vitorias: 2 },
        { timeId: 't4', pontos: 3, vitorias: 1 }
      ];
      const grupos = detectarEmpates(ranking);
      assert.equal(grupos.length, 1);
      assert.equal(grupos[0].length, 2);
      assert.equal(grupos[0][0].timeId, 't2');
    });
  });

  await t.test('sem empates retorna array vazio', () => {
    comEnv({}, () => {
      const { detectarEmpates } = require('../src/features/campeonato/services/classificacao');
      const ranking = [
        { timeId: 't1', pontos: 9, vitorias: 3 },
        { timeId: 't2', pontos: 6, vitorias: 2 }
      ];
      assert.deepEqual(detectarEmpates(ranking), []);
    });
  });
});

test('handlers da Fase 2 registrados', async (t) => {
  await t.test('registra os botões, selects e modais de campeonato', () => {
    comEnv({}, () => {
      const { InteractionRegistry } = require('../src/interactions/registry');
      const interactions = require('../src/features/campeonato/interactions');
      const r = new InteractionRegistry();
      interactions.register(r);
      assert.equal(r.buttons.length, 107);
      assert.equal(r.selects.length, 32);
      assert.equal(r.modals.length, 23);
      assert.ok(r.buttons.some(({ pattern }) => pattern === 'btn_config_simultaneo'));
      assert.ok(r.buttons.some(({ pattern }) => pattern === 'btn_config_tipo_dupla'));
      assert.ok(r.selects.some(({ pattern }) => pattern === 'select_config_tipo_dupla'));
      assert.ok(r.selects.some(({ pattern }) => pattern === 'select_config_ranks'));
      assert.ok(r.selects.some(({ pattern }) => pattern === 'select_config_simultaneo'));
      assert.ok(r.selects.some(({ pattern }) => pattern === 'select_config_entrada'));
      assert.ok(r.buttons.some(({ pattern }) => pattern === 'btn_config_continuar'));
      assert.ok(r.buttons.some(({ pattern }) => pattern === 'continuar_etapa1'));
      assert.ok(r.buttons.some(({ pattern }) => pattern === 'cancelar_camp'));
      assert.ok(r.selects.some(({ pattern }) => pattern === 'modo_jogo'));
      assert.ok(r.selects.some(({ pattern }) => pattern === 'ranks_selecao'));
      assert.ok(r.selects.some(({ pattern }) => pattern === 'simultaneidade'));
      assert.ok(r.selects.some(({ pattern }) => pattern === 'modo_entrada'));
      assert.ok(r.buttons.some(({ pattern }) =>
        pattern instanceof RegExp && pattern.test(`btn_camp_ver_bracket_${'a'.repeat(24)}`)
      ));
    });
  });
});
