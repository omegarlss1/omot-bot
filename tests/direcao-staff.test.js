process.env.TOKEN = process.env.TOKEN || 'x';
process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/x';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ehAdm, ehDirecao, ehStaffConferencia } = require('../src/features/staff/direcao');

const membro = (cargos, admin = false) => ({
  permissions: { has: () => admin },
  roles: { cache: new Map(cargos.map((c, i) => [String(i), c])) }
});

test('Nível 20 · Direção é staff da conferência sem Administrator', () => {
  assert.equal(ehStaffConferencia(membro([{ id: '9', name: 'Nível 20 · Direção' }]), {}), true);
  assert.equal(ehDirecao(membro([{ id: '9', name: 'Nivel 20 - Direcao' }]), {}), true);
});

test('ADM 18/19 conferem perfil sem Administrator (decisão de Alex, 26/12/2026)', () => {
  assert.equal(ehStaffConferencia(membro([{ id: '1', name: 'Nível 18 · ADM' }]), {}), true);
  assert.equal(ehStaffConferencia(membro([{ id: '2', name: 'Nível 19 · ADM' }]), {}), true);
  assert.equal(ehAdm(membro([{ id: '1', name: 'Nivel 18 - ADM' }]), {}), true);
  assert.equal(ehAdm(membro([{ id: '2', name: 'Nível 19 · ADM' }]), {}), true);
  // ADM não vira Direção: os papéis seguem separados fora da conferência.
  assert.equal(ehDirecao(membro([{ id: '1', name: 'Nível 18 · ADM' }]), {}), false);
  assert.equal(ehAdm(membro([{ id: '9', name: 'Nível 20 · Direção' }]), {}), false);
});

test('membro comum e cargos parecidos não entram', () => {
  assert.equal(ehStaffConferencia(membro([{ id: '3', name: 'Nível 8 · Membro' }]), {}), false);
  assert.equal(ehStaffConferencia(membro([{ id: '4', name: 'Direção' }]), {}), false);
  assert.equal(ehStaffConferencia(membro([{ id: '5', name: 'ADM' }]), {}), false);
  assert.equal(ehStaffConferencia(membro([{ id: '6', name: 'Nível 17' }]), {}), false);
  assert.equal(ehStaffConferencia(membro([]), {}), false);
  assert.equal(ehStaffConferencia(null, {}), false);
});

test('Administrator continua aceito e ID por env resolve', () => {
  assert.equal(ehStaffConferencia(membro([], true), {}), true);
  assert.equal(ehDirecao(membro([{ id: '777', name: 'Outro nome' }]), { CARGO_DIRECAO_ID: '777' }), true);
  assert.equal(ehDirecao(membro([{ id: '777', name: 'Outro nome' }]), { CARGO_NIVEL_20_ID: '777' }), true);
  assert.equal(ehAdm(membro([{ id: '888', name: 'Outro nome' }]), { CARGO_ADM_18_ID: '888' }), true);
  assert.equal(ehAdm(membro([{ id: '999', name: 'Outro nome' }]), { CARGO_NIVEL_19_ID: '999' }), true);
  assert.equal(ehStaffConferencia(membro([{ id: '888', name: 'Outro nome' }]), { CARGO_NIVEL_18_ID: '888' }), true);
});
