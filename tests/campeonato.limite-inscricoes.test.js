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
const { parseDataHoraBR, limiteInscricoesPadrao } = carregar();

test('parseDataHoraBR aceita data com hora', () => {
  const d = parseDataHoraBR('20/12/2026 10:30');
  assert.equal(d.getHours(), 10);
  assert.equal(d.getMinutes(), 30);
});

test('parseDataHoraBR sem hora fecha no fim do dia', () => {
  const d = parseDataHoraBR('20/12/2026');
  assert.equal(d.getHours(), 23);
  assert.equal(d.getMinutes(), 59);
});

test('padrao fecha inscricoes 1h antes do inicio', () => {
  const inicio = new Date(2026, 11, 20, 23, 59, 59);
  const limite = limiteInscricoesPadrao(inicio, '11:00');
  assert.equal(limite.getHours(), 10);
  assert.equal(limite.getMinutes(), 0);
});
