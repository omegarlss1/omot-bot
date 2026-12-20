const Partida = require('../../../db/models/partida');
const Time = require('../../../db/models/time');
const { emitir, EVENTOS } = require('../events');

class CheckinError extends Error {
  constructor(mensagem, code) {
    super(mensagem);
    this.name = 'CheckinError';
    this.code = code || 'CHECKIN_ERROR';
  }
}

function dentroDaJanela(partida, agora = new Date()) {
  const inicio = new Date(partida.janelaCheckIn.inicio);
  const fim = new Date(partida.janelaCheckIn.fim);
  return agora >= inicio && agora <= fim;
}

async function registrarCheckIn(partidaId, timeId, userId, ehOrganizador = false, opcoes = {}) {
  const partida = await Partida.findById(partidaId);
  if (!partida) throw new CheckinError('Partida não encontrada.', 'CHECKIN_PARTIDA_NAO_ENCONTRADA');
  if (!partida.timeA || !partida.timeB) {
    throw new CheckinError('Esta partida ainda aguarda a definição dos dois times.', 'CHECKIN_TIMES_INDEFINIDOS');
  }
  if (partida.status !== 'AGUARDANDO_CHECKIN') {
    throw new CheckinError('Partida não está aguardando check-in.', 'CHECKIN_STATUS_INCORRETO');
  }
  if (!dentroDaJanela(partida)) {
    throw new CheckinError('Fora da janela de check-in.', 'CHECKIN_FORA_JANELA');
  }
  let time = null;
  if (timeId) {
    time = await Time.findById(timeId);
    if (!time) throw new CheckinError('Time não encontrado.', 'CHECKIN_TIME_NAO_ENCONTRADO');
    const ehTimeA = String(partida.timeA) === String(timeId);
    const ehTimeB = String(partida.timeB) === String(timeId);
    if (!ehTimeA && !ehTimeB) {
      throw new CheckinError('Seu time não está nesta partida.', 'CHECKIN_TIME_INVALIDO');
    }
  } else if (!ehOrganizador) {
    throw new CheckinError('Time não informado.', 'CHECKIN_TIME_INVALIDO');
  }
  const ehTimeA = time ? String(partida.timeA) === String(timeId) : false;
  const lado = time ? (ehTimeA ? 'A' : 'B') : null;
  const campo = lado ? (ehTimeA ? 'checkIns.timeA' : 'checkIns.timeB') : null;
  const atualizacao = {};
  if (campo) atualizacao[campo] = {
    fez: true, timestamp: new Date(), porUserId: userId,
    modo: opcoes.modo || (ehOrganizador ? 'ORGANIZADOR' : 'CAPITAO'),
    procuracao: Boolean(opcoes.procuracao)
  };
  const outroCampo = lado === 'A' ? partida.checkIns?.timeB : partida.checkIns?.timeA;
  if (outroCampo?.fez) atualizacao.status = 'AGUARDANDO_PLACAR';
  await Partida.updateOne(
    { _id: partidaId },
    { $set: atualizacao }
  );
  emitir(EVENTOS.CHECKIN_REALIZADO, {
    partidaId,
    timeId,
    lado,
    porUserId: userId,
    partidaIniciada: Boolean(outroCampo?.fez)
  });
  return { ok: true, lado, partidaIniciada: Boolean(outroCampo?.fez) };
}

async function registrarCheckInOrganizador(partidaId, lado, organizadorId, opcoes = {}) {
  const partida = await Partida.findById(partidaId);
  if (!partida) throw new CheckinError('Partida não encontrada.', 'CHECKIN_PARTIDA_NAO_ENCONTRADA');
  if (!partida.timeA || !partida.timeB) {
    throw new CheckinError('Esta partida ainda aguarda a definição dos dois times.', 'CHECKIN_TIMES_INDEFINIDOS');
  }
  if (partida.status !== 'AGUARDANDO_CHECKIN') throw new CheckinError('Partida não está aguardando check-in.', 'CHECKIN_STATUS_INCORRETO');
  if (!['A', 'B'].includes(lado)) throw new CheckinError('Lado inválido.', 'CHECKIN_LADO_INVALIDO');
  const campo = lado === 'A' ? 'checkIns.timeA' : 'checkIns.timeB';
  const outroCampo = lado === 'A' ? partida.checkIns?.timeB : partida.checkIns?.timeA;
  const atualizacao = { [campo]: {
    fez: true, timestamp: new Date(), porUserId: organizadorId,
    modo: opcoes.procuracao ? 'PROCURACAO' : 'ORGANIZADOR',
    procuracao: Boolean(opcoes.procuracao)
  } };
  if (outroCampo?.fez) atualizacao.status = 'AGUARDANDO_PLACAR';
  await Partida.updateOne({ _id: partidaId }, { $set: atualizacao });
  emitir(EVENTOS.CHECKIN_REALIZADO, { partidaId, lado, porOrganizador: organizadorId, partidaIniciada: Boolean(outroCampo?.fez) });
  return { ok: true, partidaIniciada: Boolean(outroCampo?.fez) };
}

async function verificarAdversarioFaltou(partidaId, timeReclamanteId, userId, ehOrganizador = false) {
  const partida = await Partida.findById(partidaId);
  if (!partida) throw new CheckinError('Partida não encontrada.', 'CHECKIN_PARTIDA_NAO_ENCONTRADA');
  if (!partida.timeA || !partida.timeB) {
    throw new CheckinError('Esta partida ainda aguarda a definição dos dois times.', 'CHECKIN_TIMES_INDEFINIDOS');
  }
  const time = await Time.findById(timeReclamanteId);
  if (!time) throw new CheckinError('Time não encontrado.', 'CHECKIN_TIME_NAO_ENCONTRADO');
  if (!ehOrganizador && time.capitaoId !== userId) {
    throw new CheckinError('Apenas o capitão pode declarar adversário ausente.', 'CHECKIN_NAO_CAPITAO');
  }
  const campo = String(partida.timeA) === String(timeReclamanteId) ? 'timeB' : 'timeA';
  const checkinAdversario = partida.checkIns?.[campo];
  if (checkinAdversario?.fez) {
    throw new CheckinError('O adversário já fez check-in.', 'CHECKIN_ADVERSARIO_PRESENTE');
  }
  return { partida, campoAdversario: campo };
}

async function registrarWO({ partidaId, timeVencedorId, motivo, declaranteId, juiz = false }) {
  const partida = await Partida.findById(partidaId);
  if (!partida) throw new CheckinError('Partida não encontrada.', 'CHECKIN_PARTIDA_NAO_ENCONTRADA');
  if (!partida.timeA || !partida.timeB) {
    throw new CheckinError('Esta partida ainda aguarda a definição dos dois times.', 'CHECKIN_TIMES_INDEFINIDOS');
  }
  if (['FINALIZADA', 'WO', 'CANCELADA'].includes(partida.status)) {
    throw new CheckinError('Partida já finalizada.', 'CHECKIN_JA_FINALIZADA');
  }
  const ehTimeA = String(partida.timeA) === String(timeVencedorId);
  const ehTimeB = String(partida.timeB) === String(timeVencedorId);
  if (!ehTimeA && !ehTimeB) {
    throw new CheckinError('Time vencedor não está nesta partida.', 'CHECKIN_TIME_INVALIDO');
  }
  const atualizacao = {
    status: 'WO',
    isWO: true,
    vencedorId: timeVencedorId,
    woDeclarado: { por: declaranteId, motivo, timestamp: new Date() }
  };
  const claim = await Partida.updateOne(
    { _id: partidaId, status: { $nin: ['FINALIZADA', 'WO', 'CANCELADA'] } },
    { $set: atualizacao, $push: { historico: { tipo: 'WO', por: declaranteId, motivo, em: new Date() } } }
  );
  if (!claim.modifiedCount) throw new CheckinError('Partida já finalizada.', 'CHECKIN_JA_FINALIZADA');
  await Time.updateOne(
    { _id: timeVencedorId },
    { $inc: { vitorias: 1, pontuacao: 3, woDados: 1 } }
  );
  const perdedorId = ehTimeA ? partida.timeB : partida.timeA;
  await Time.updateOne(
    { _id: perdedorId },
    { $inc: { derrotas: 1, woTomados: 1 } }
  );
  emitir(EVENTOS.WO_REGISTRADO, { partidaId, vencedorId: timeVencedorId, motivo, juiz });
  emitir(EVENTOS.PARTIDA_FINALIZADA, { partidaId, vencedorId: timeVencedorId, porWO: true });
  return { ok: true };
}

async function abrirRevisaoWO(partidaId, motivo) {
  const claim = await Partida.updateOne(
    { _id: partidaId, status: 'AGUARDANDO_CHECKIN' },
    { $set: { status: 'AGUARDANDO_REVISAO_WO', woRevisao: { motivo, solicitadoEm: new Date() } }, $push: { historico: { tipo: 'REVISAO_WO', motivo, em: new Date() } } }
  );
  return { ok: Boolean(claim.modifiedCount) };
}

module.exports = {
  abrirRevisaoWO,
  registrarCheckIn,
  registrarCheckInOrganizador,
  verificarAdversarioFaltou,
  registrarWO,
  dentroDaJanela,
  CheckinError
};
