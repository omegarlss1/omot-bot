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

function carregar() {
  const snapshot = { ...process.env };
  Object.entries(ENV_BASE).forEach(([k, v]) => { process.env[k] = v; });
  try { return require('../src/features/campeonato/interactions'); }
  finally { Object.assign(process.env, snapshot); }
}
const { buildConfigPanel } = carregar();
const base = {
  nome: 'Teste', dataInicio: new Date('2026-12-20T00:00:00'),
  dataLimiteInscricoes: new Date('2026-12-20T10:00:00'),
  horarioInicio: '11:00', descricao: '', etapa: 'geral'
};

test('etapa 1/2 mostra resumo vivo e o que falta', () => {
  const painel = buildConfigPanel('org', { ...base, modo: '2v2', ranksSelecionados: ['grand_champion'], simultaneo: true, baseadoEmInscricoes: null });
  const desc = painel.embeds[0].description;
  assert.match(desc, /Modo: Duplas \(x2\)/);
  assert.match(desc, /Ranks: 🏆 Grand Champion/);
  assert.match(desc, /Partidas: simultâneas · semifinal e final sequenciais/);
  assert.match(desc, /Duração estimada por rank.*8 times ~1h35 · 16 times ~1h55 · 32 times ~2h15/);
  assert.match(desc, /Falta escolher: limite de times\./);
});

test('etapa 1/2 completa libera a mensagem de continuar', () => {
  const painel = buildConfigPanel('org', { ...base, modo: '2v2', ranksSelecionados: ['grand_champion'], simultaneo: false, baseadoEmInscricoes: false });
  assert.match(painel.embeds[0].description, /Tudo escolhido — pode continuar\./);
  const botoes = painel.components.at(-1).toJSON().components;
  assert.equal(botoes[0].disabled, false);
});

test('etapa 1/2 sequencial avisa que estoura 4h e etapa 2/2 mostra estimativa exata', () => {
  const sequencial = buildConfigPanel('org', { ...base, modo: '2v2', ranksSelecionados: ['grand_champion'], simultaneo: false, baseadoEmInscricoes: true });
  assert.match(sequencial.embeds[0].description, /16 times ~5h15/);
  assert.match(sequencial.embeds[0].description, /passa do máximo de 4h/);
  assert.match(sequencial.embeds[0].description, /ao fechar as inscrições/);

  const etapa2 = buildConfigPanel('org', {
    ...base, etapa: 'avancado', modo: '2v2', ranksSelecionados: ['grand_champion'],
    simultaneo: false, baseadoEmInscricoes: false, limiteInscricoes: 16, formato: 'single', tipoDupla: 'FIXA'
  });
  const campo = etapa2.embeds[0].fields.find((f) => f.name.includes('Duração estimada'));
  assert.match(campo.value, /🔴 Duração estimada: \*\*~5h15\*\*/);
  assert.match(campo.value, /Limitar a 12 times por rank para caber em 4h/);
});
