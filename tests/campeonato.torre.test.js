const test = require('node:test');
const assert = require('node:assert/strict');
const { decidirCheckInVencido, filaAtencao, resumoTorre, paginar, mascararTelefone } = require('../src/features/campeonato/services/torreControle');

const timeDiscord = { _id: 'a', nome: 'Ana', capitaoId: '111', jogadores: [{ userId: '111', nickSnapshot: 'Ana', isCapitao: true, origem: 'DISCORD' }] };
const timeWhats = { _id: 'b', nome: 'Bruno', capitaoId: 'MANUAL_WHATSAPP_5511999999999', jogadores: [{ userId: 'MANUAL_WHATSAPP_5511999999999', nickSnapshot: 'Bruno', isCapitao: true, origem: 'WHATSAPP' }] };
const vencida = { _id: 'p1', status: 'AGUARDANDO_CHECKIN', timeA: 'a', timeB: 'b', janelaCheckIn: { inicio: new Date(Date.now() - 3600e3), fim: new Date(Date.now() - 60e3) }, checkIns: { timeA: { fez: true }, timeB: { fez: false } } };

test('x1 WhatsApp ausente não vira W.O. automático', () => {
  const d = decidirCheckInVencido({ campeonato: { maxJogadoresPorTime: 1 }, partida: vencida, timeA: timeDiscord, timeB: timeWhats });
  assert.equal(d.acao, 'revisao_manual');
});

test('x1 Discord ausente vira W.O. automático', () => {
  const partida = { ...vencida, checkIns: { timeA: { fez: false }, timeB: { fez: true } } };
  const d = decidirCheckInVencido({ campeonato: { maxJogadoresPorTime: 1 }, partida, timeA: timeDiscord, timeB: timeWhats });
  assert.equal(d.acao, 'wo_automatico');
  assert.equal(d.vencedorLado, 'B');
});

test('dupla ausência vai para revisão', () => {
  const partida = { ...vencida, checkIns: { timeA: { fez: false }, timeB: { fez: false } } };
  assert.equal(decidirCheckInVencido({ campeonato: { maxJogadoresPorTime: 1 }, partida, timeA: timeDiscord, timeB: timeWhats }).acao, 'revisao_dupla');
});

test('2x2 capitão ausente é revisão, não W.O. automático', () => {
  const d = decidirCheckInVencido({ campeonato: { maxJogadoresPorTime: 2 }, partida: vencida, timeA: timeDiscord, timeB: { ...timeDiscord, _id: 'b' } });
  assert.equal(d.acao, 'revisao_manual');
});

test('fila ordena disputa antes de check-in e resumo conta progresso', () => {
  const partidas = [
    { ...vencida, _id: 'p2', status: 'EM_DISPUTA_ORGANIZADOR' },
    vencida,
    { _id: 'p3', status: 'FINALIZADA', timeA: 'a', timeB: 'b' }
  ];
  const fila = filaAtencao({ campeonato: { maxJogadoresPorTime: 1 }, times: [timeDiscord, timeWhats], partidas });
  assert.equal(fila[0].tipo, 'disputa');
  const resumo = resumoTorre({ campeonato: { maxJogadoresPorTime: 1, status: 'EM_ANDAMENTO' }, times: [timeDiscord, timeWhats], partidas });
  assert.equal(resumo.progresso.concluidas, 1);
  assert.ok(resumo.alertas.length >= 2);
});

test('paginar não trunca silenciosamente e mascara telefone', () => {
  const pagina = paginar(Array.from({ length: 25 }, (_, i) => i), 3, 10);
  assert.deepEqual([pagina.itens.length, pagina.totalPaginas, pagina.total], [5, 3, 25]);
  assert.equal(mascararTelefone('5511999999999'), '••• ••••-9999');
});

test('duplicidade manual por telefone e nick', () => {
  process.env.TOKEN = process.env.TOKEN || 't';
  process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/test';
  const { detectarDuplicidadeManual } = require('../src/features/campeonato/services/torreControle');
  const times = [{ _id: 't1', jogadores: [{ nickSnapshot: 'Ána', telefone: '5511999999999' }] }];
  assert.equal(detectarDuplicidadeManual(times, { telefone: '+55 11 99999-9999', nick: 'Outra' }).tipo, 'telefone');
  assert.equal(detectarDuplicidadeManual(times, { telefone: '5511888888888', nick: 'ana' }).tipo, 'nick');
  assert.equal(detectarDuplicidadeManual(times, { telefone: '5511888888888', nick: 'Bia' }), null);
});

test('jornada mostra caminho mesmo com adversário a definir', () => {
  const { buildJornada } = require('../src/features/campeonato/services/jornada');
  const time = { _id: 'a', nome: 'Azul', capitaoId: '111', jogadores: [{ userId: '111', nickSnapshot: 'Ana', isCapitao: true }] };
  const jornada = buildJornada({
    campeonato: { _id: '507f1f77bcf86cd799439011', nome: 'Ômega #21', rank: 'bronze', modo: '2v2' },
    time,
    partidas: [{ _id: 'p1', fase: 'Semifinal', rodada: 2, timeA: 'a', timeB: null, status: 'AGUARDANDO_CHECKIN', bracketMeta: { sourceB: { descricao: 'vencedor de Roxo x Preto' } } }],
    times: [time]
  });
  assert.match(jornada.embeds[0].description, /vencedor de Roxo x Preto/);
  assert.match(jornada.embeds[0].description, /Minha jornada|Caminho na chave/);
});
