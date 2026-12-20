const test = require('node:test');
const assert = require('node:assert/strict');

const ENV_BASE = {
  TOKEN: 'token-teste',
  MONGODB_URI: 'mongodb://localhost:27017/teste',
  CARGO_RLSIDESWIPE_ID: '1', CARGO_JOGOSDIVERSOS_ID: '2',
  CARGO_ORGANIZADORCAMPS_ID: '3',
  CARGO_BRONZE_ID: '4', CARGO_PRATA_ID: '5', CARGO_OURO_ID: '6',
  CARGO_PLATINA_ID: '7', CARGO_DIAMANTE_ID: '8', CARGO_CHAMPION_ID: '9',
  CARGO_GRAND_CHAMPION_ID: '10', CARGO_OMEGA_CHAMPION_ID: '11'
};

function comEnv(fn) {
  const snapshot = { ...process.env };
  Object.entries(ENV_BASE).forEach(([k, v]) => { process.env[k] = v; });
  try { return fn(); } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in snapshot)) delete process.env[k];
    }
    Object.assign(process.env, snapshot);
  }
}

const extras = () => require('../src/features/campeonato/services/organizadorExtras');

test('paginação: páginas, limites e contagem total', () => {
  const { paginarLista } = extras();
  const itens = Array.from({ length: 25 }, (_, i) => i + 1);
  const pagina2 = paginarLista(itens, 2, 10);
  assert.deepEqual(pagina2.itens, [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
  assert.equal(pagina2.total, 25);
  assert.equal(pagina2.totalPaginas, 3);
  assert.equal(pagina2.temAnterior, true);
  assert.equal(pagina2.temProxima, true);
  // página além do fim volta para a última, nunca lista vazia com total > 0
  const alem = paginarLista(itens, 99, 10);
  assert.equal(alem.pagina, 3);
  assert.deepEqual(alem.itens, [21, 22, 23, 24, 25]);
  const vazia = paginarLista([], 5, 10);
  assert.equal(vazia.total, 0);
  assert.equal(vazia.pagina, 1);
});

test('busca: ignora acento/caixa e filtra por nome ou nick', () => {
  const { filtrarPorTermo } = extras();
  const times = [
    { nome: 'Ômega Prime', jogadores: [{ nickSnapshot: 'Alex' }] },
    { nome: 'Falcões', jogadores: [{ nickSnapshot: 'Bruno' }] }
  ];
  const texto = (time) => [time.nome, ...time.jogadores.map((j) => j.nickSnapshot)].join(' ');
  assert.equal(filtrarPorTermo(times, 'omega', texto).length, 1);
  assert.equal(filtrarPorTermo(times, 'BRUNO', texto)[0].nome, 'Falcões');
  assert.equal(filtrarPorTermo(times, '', texto).length, 2);
  assert.equal(filtrarPorTermo(times, 'ninguem', texto).length, 0);
});

test('check-in: validação sã da janela 30+5 e limites', () => {
  const { validarCheckinConfig, janelaCheckInDe, deveRecalcularJanela } = extras();
  assert.deepEqual(validarCheckinConfig('30', '5'), { ok: true, antesMin: 30, toleranciaMin: 5 });
  assert.equal(validarCheckinConfig('-1', '5').ok, false);
  assert.equal(validarCheckinConfig('121', '5').ok, false);
  assert.equal(validarCheckinConfig('30', '0').ok, false);
  assert.equal(validarCheckinConfig('30', '61').ok, false);
  assert.equal(validarCheckinConfig('abc', '5').ok, false);
  assert.equal(validarCheckinConfig('120', '60').ok, true);
  const janela = janelaCheckInDe(new Date('2026-12-20T19:00:00-03:00'), { antesMin: 30, toleranciaMin: 5 });
  assert.equal(janela.inicio.toISOString(), new Date('2026-12-20T18:30:00-03:00').toISOString());
  assert.equal(janela.fim.toISOString(), new Date('2026-12-20T19:05:00-03:00').toISOString());
  const agora = new Date('2026-12-20T12:00:00-03:00');
  const futura = {
    status: 'AGUARDANDO_CHECKIN',
    estimatedStartAt: new Date('2026-12-20T19:00:00-03:00'),
    janelaCheckIn: janela,
    checkIns: { timeA: { fez: false }, timeB: { fez: false } }
  };
  assert.equal(deveRecalcularJanela(futura, agora), true);
  // janela já aberta não muda no meio do check-in
  assert.equal(deveRecalcularJanela(futura, new Date('2026-12-20T18:45:00-03:00')), false);
  assert.equal(deveRecalcularJanela({ ...futura, checkIns: { timeA: { fez: true }, timeB: { fez: false } } }, agora), false);
});

test('sessão de criação: expira após o prazo e renova com uso', () => {
  const { tocarSessao, sessaoExpirada, SESSAO_CRIACAO_TTL_MS } = extras();
  const inicio = new Date('2026-12-20T12:00:00-03:00');
  const sessao = tocarSessao({}, inicio);
  assert.equal(sessaoExpirada(sessao, new Date(inicio.getTime() + SESSAO_CRIACAO_TTL_MS - 1000)), false);
  assert.equal(sessaoExpirada(sessao, new Date(inicio.getTime() + SESSAO_CRIACAO_TTL_MS + 1000)), true);
  assert.equal(sessaoExpirada(null), true);
  comEnv(() => {
    const { buildConfigPanel } = require('../src/features/campeonato/interactions');
    const expirada = buildConfigPanel('usuario-qualquer', {
      nome: 'Teste', expiraEm: new Date(Date.now() - 1000)
    });
    assert.match(expirada.content, /expirou/);
    const botoes = expirada.components.flatMap((row) => row.toJSON().components);
    assert.equal(botoes[0].custom_id, 'btn_novo_campeonato');
    const semSessao = buildConfigPanel('usuario-sem-sessao');
    assert.match(semSessao.content, /expirou/);
  });
});

test('broadcast: prévia monta público, quantidade, menções e texto exato', () => {
  const { montarBroadcast } = extras();
  const campeonato = { rank: 'bronze' };
  const times = [
    { _id: 'a', nome: 'Alfa', capitaoId: '111111111111111111', jogadores: [{ userId: '111111111111111111', nickSnapshot: 'Ana', isCapitao: true, origem: 'DISCORD' }] },
    { _id: 'b', nome: 'Beta', capitaoId: 'MANUAL_WHATSAPP_5511999999999', jogadores: [{ userId: 'MANUAL_WHATSAPP_5511999999999', nickSnapshot: 'Bruno', isCapitao: true, origem: 'WHATSAPP' }] },
    { _id: 'c', nome: 'Gama', capitaoId: 'MANUAL_WHATSAPP_5511888888888', jogadores: [{ userId: 'MANUAL_WHATSAPP_5511888888888', nickSnapshot: 'Caio', isCapitao: true, origem: 'WHATSAPP', discordVinculadoId: '222222222222222222' }] }
  ];
  const todos = montarBroadcast({ campeonato, times, publico: 'todos', mensagem: 'Começou!' });
  assert.equal(todos.quantidade, 3);
  assert.deepEqual(todos.mencoesIds, ['111111111111111111', '222222222222222222']);
  assert.match(todos.conteudo, /<@111111111111111111> <@222222222222222222>\nComeçou!/);
  assert.doesNotMatch(todos.conteudo, /5511999999999/);

  const partidas = [{
    status: 'AGUARDANDO_CHECKIN', timeA: 'a', timeB: 'b',
    checkIns: { timeA: { fez: true }, timeB: { fez: false } }
  }];
  const semCheckin = montarBroadcast({ campeonato, times, partidas, publico: 'sem_checkin', mensagem: 'Check-in!' });
  assert.equal(semCheckin.quantidade, 1);
  assert.equal(semCheckin.mencoesIds.length, 0);
  assert.deepEqual(semCheckin.manuais.map((m) => m.nick), ['Bruno']);

  const manuais = montarBroadcast({ campeonato, times, publico: 'manuais', mensagem: 'Oi!' });
  assert.equal(manuais.quantidade, 1); // Caio já vinculado não é manual
  assert.match(manuais.textosWhatsApp, /Bruno: Oi!/);
  assert.doesNotMatch(manuais.textosWhatsApp, /5511/);
});

test('auditoria: sanitiza telefone/ID manual e formata quem/o quê/quando', () => {
  const { sanitizarDetalhesAuditoria, formatarLinhaAuditoria } = extras();
  const limpo = sanitizarDetalhesAuditoria('vinculou MANUAL_WHATSAPP_5511999999999 tel +55 11 99999-9999');
  assert.doesNotMatch(limpo, /5511999999999|99999/);
  const linha = formatarLinhaAuditoria({
    atorId: '123', acao: 'registrar_wo', detalhes: 'Alfa x Beta',
    criadoEm: new Date('2026-12-20T15:00:00-03:00')
  });
  assert.match(linha, /<@123>/);
  assert.match(linha, /Registrou W\.O\./);
  assert.match(linha, /Alfa x Beta/);
  assert.match(linha, /<t:\d+:g>/);
});

test('painel do organizador ganha Ferramentas sem passar de 5 fileiras', () => {
  comEnv(() => {
    const { embedPainelAdmin } = require('../src/features/campeonato/embeds');
    const painel = embedPainelAdmin({
      campeonato: {
        _id: 'a'.repeat(24), rank: 'bronze', status: 'INSCRICOES_ABERTAS',
        limiteInscricoes: 8, baseadoEmInscricoes: true, modalidade: null
      },
      totalTimes: 2
    });
    assert.ok(painel.components.length <= 5);
    const ids = painel.components.flat().map((botao) => botao.custom_id);
    assert.ok(ids.includes(`btn_camp_ferramentas_${'a'.repeat(24)}`));
    assert.ok(ids.includes(`btn_camp_gerenciar_times_${'a'.repeat(24)}`));
  });
});

test('vínculo manual: recusa duplicidade e promove preservando histórico', async () => {
  await comEnv(async () => {
    const Time = require('../src/db/models/time');
    const { vincularManualAoDiscord } = require('../src/features/campeonato/services/inscricao');
    const jogadorManual = {
      userId: 'MANUAL_WHATSAPP_5511999999999', nickSnapshot: 'Bruno', nome: 'Bruno Silva',
      origem: 'WHATSAPP', telefone: '5511999999999', isCapitao: true, partidasJogadas: 3
    };
    const time = {
      _id: 'time-b', campeonatoId: 'camp-1', nome: 'Beta',
      capitaoId: 'MANUAL_WHATSAPP_5511999999999', jogadores: [jogadorManual],
      save: async function salvar() { return this; }
    };
    const originalFindById = Time.findById;
    const originalFind = Time.find;
    try {
      Time.findById = async () => time;
      Time.find = () => ({
        lean: async () => [
          { _id: 'time-b', jogadores: [jogadorManual] },
          { _id: 'time-a', jogadores: [{ userId: '333333333333333333', nickSnapshot: 'Ana' }] }
        ]
      });
      // conta já inscrita em outro time: recusa
      await assert.rejects(
        vincularManualAoDiscord({
          timeId: 'time-b', telefone: '5511999999999',
          discordUserId: '333333333333333333', organizadorId: 'org-1'
        }),
        /já está inscrita/
      );
      const { jaVinculado } = await vincularManualAoDiscord({
        timeId: 'time-b', telefone: '5511999999999',
        discordUserId: '444444444444444444', organizadorId: 'org-1'
      });
      assert.equal(jaVinculado, false);
      assert.equal(jogadorManual.userId, '444444444444444444');
      assert.equal(jogadorManual.discordVinculadoId, '444444444444444444');
      assert.equal(jogadorManual.manualIdAnterior, 'MANUAL_WHATSAPP_5511999999999');
      assert.equal(jogadorManual.telefone, '5511999999999');
      assert.equal(jogadorManual.partidasJogadas, 3);
      assert.equal(time.capitaoId, '444444444444444444');
      const deNovo = await vincularManualAoDiscord({
        timeId: 'time-b', telefone: '5511999999999',
        discordUserId: '444444444444444444', organizadorId: 'org-1'
      });
      assert.equal(deNovo.jaVinculado, true);
      await assert.rejects(
        vincularManualAoDiscord({
          timeId: 'time-b', telefone: '5511999999999',
          discordUserId: '555555555555555555', organizadorId: 'org-1'
        }),
        /outra conta/
      );
    } finally {
      Time.findById = originalFindById;
      Time.find = originalFind;
    }
  });
});
