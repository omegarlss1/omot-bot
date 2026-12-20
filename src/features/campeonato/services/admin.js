const Campeonato = require('../../../db/models/campeonato');
const Time = require('../../../db/models/time');
const Partida = require('../../../db/models/partida');
const Evento = require('../../../db/models/evento');
const { emitir, EVENTOS } = require('../events');

class AdminError extends Error {
  constructor(mensagem, code) {
    super(mensagem);
    this.name = 'AdminError';
    this.code = code || 'ADMIN_ERROR';
  }
}

async function cancelarCampeonato({ campeonatoId, motivo = null, executadoPor = null }) {
  const camp = await Campeonato.findById(campeonatoId);
  if (!camp) throw new AdminError('Campeonato não encontrado.', 'CAMP_NAO_ENCONTRADO');
  if (camp.status === 'CANCELADO') {
    throw new AdminError('Campeonato já cancelado.', 'CAMP_JA_CANCELADO');
  }
  if (camp.status === 'FINALIZADO') {
    throw new AdminError('Campeonato finalizado não pode ser cancelado.', 'CAMP_FINALIZADO');
  }
  await Campeonato.updateOne({ _id: campeonatoId }, { $set: { status: 'CANCELADO' } });
  await Partida.updateMany(
    { campeonatoId, status: { $nin: ['FINALIZADA', 'WO', 'CANCELADA'] } },
    { $set: { status: 'CANCELADA' } }
  );
  emitir(EVENTOS.CAMPEONATO_CANCELADO, { campeonatoId: String(campeonatoId), motivo, executadoPor });
  return { ok: true, status: 'CANCELADO' };
}

async function reabrirCampeonato({ campeonatoId, executadoPor = null }) {
  const camp = await Campeonato.findById(campeonatoId);
  if (!camp) throw new AdminError('Campeonato não encontrado.', 'CAMP_NAO_ENCONTRADO');
  if (camp.status !== 'CANCELADO') {
    throw new AdminError('Apenas campeonatos cancelados podem ser reabertos.', 'CAMP_NAO_CANCELADO');
  }
  await Campeonato.updateOne({ _id: campeonatoId }, { $set: { status: 'EM_ANDAMENTO' } });
  emitir(EVENTOS.CAMPEONATO_REABERTO, { campeonatoId: String(campeonatoId), executadoPor });
  return { ok: true, status: 'EM_ANDAMENTO' };
}

// Arquivar é a ação normal de encerramento/limpeza: preserva histórico,
// canais, partidas e inscrições, e pode ser desfeito. Excluir definitivo
// ficou só como ferramenta de administrador fora da Central.
async function arquivarCampeonato({ campeonatoId, executadoPor = null }) {
  const camp = await Campeonato.findById(campeonatoId);
  if (!camp) throw new AdminError('Campeonato não encontrado.', 'CAMP_NAO_ENCONTRADO');
  if (camp.arquivado) throw new AdminError('Campeonato já arquivado.', 'CAMP_JA_ARQUIVADO');
  await Campeonato.updateOne(
    { _id: campeonatoId },
    { $set: { arquivado: true, arquivadoEm: new Date(), arquivadoPor: executadoPor } }
  );
  emitir(EVENTOS.CAMPEONATO_CANCELADO, { campeonatoId: String(campeonatoId), arquivado: true, executadoPor });
  return { ok: true, status: 'ARQUIVADO' };
}

async function desarquivarCampeonato({ campeonatoId, executadoPor = null }) {
  const camp = await Campeonato.findById(campeonatoId);
  if (!camp) throw new AdminError('Campeonato não encontrado.', 'CAMP_NAO_ENCONTRADO');
  if (!camp.arquivado) throw new AdminError('Campeonato não está arquivado.', 'CAMP_NAO_ARQUIVADO');
  await Campeonato.updateOne(
    { _id: campeonatoId },
    { $set: { arquivado: false, arquivadoEm: null, arquivadoPor: null } }
  );
  emitir(EVENTOS.CAMPEONATO_REABERTO, { campeonatoId: String(campeonatoId), desarquivado: true, executadoPor });
  return { ok: true, status: camp.status };
}

async function excluirCampeonato({ campeonatoId, guild, executadoPor = null }) {
  return excluirCampeonatos({ campeonatoIds: [campeonatoId], guild, executadoPor });
}

async function excluirCampeonatos({ campeonatoIds, guild, executadoPor = null }) {
  const ids = [...new Set((campeonatoIds || []).map(String).filter(Boolean))];
  if (!ids.length) throw new AdminError('Nenhum campeonato selecionado.', 'CAMP_SEM_SELECAO');
  if (!guild) throw new AdminError('Guild não encontrada para excluir os canais.', 'GUILD_NAO_ENCONTRADA');

  const campeonatos = await Campeonato.find({ _id: { $in: ids } });
  if (campeonatos.length !== ids.length) throw new AdminError('Um ou mais campeonatos não foram encontrados.', 'CAMP_NAO_ENCONTRADO');
  const eventoIds = new Set();
  const eventos = new Map();
  for (const camp of campeonatos) {
    const evento = await Evento.findOne({ _id: camp.eventoId, guildId: guild.id }).lean();
    if (!evento) throw new AdminError('Evento do campeonato não encontrado.', 'EVENTO_NAO_ENCONTRADO');
    if (evento.organizadorId !== executadoPor) throw new AdminError('Você só pode excluir campeonatos criados por você.', 'CAMP_SEM_AUTORIA');
    eventoIds.add(String(evento._id));
    eventos.set(String(evento._id), evento);
  }

  for (const camp of campeonatos) {
    for (const canalId of Object.values(camp.canais || {}).filter(Boolean)) {
      const canal = await guild.channels.fetch(canalId).catch(() => null);
      await canal?.delete(`Exclusão do campeonato por ${executadoPor || 'organização'}`).catch(() => {});
    }
    await Partida.deleteMany({ campeonatoId: camp._id });
    await Time.deleteMany({ campeonatoId: camp._id });
    await Campeonato.deleteOne({ _id: camp._id });
    emitir(EVENTOS.CAMPEONATO_CANCELADO, { campeonatoId: String(camp._id), excluido: true, executadoPor });
  }

  for (const eventoId of eventoIds) {
    const restantes = await Campeonato.countDocuments({ eventoId });
    if (restantes > 0) continue;
    const evento = eventos.get(eventoId);
    const categoria = await guild.channels.fetch(evento.categoriaId).catch(() => null);
    if (categoria) {
      const canais = await guild.channels.fetch();
      for (const [, canal] of canais.filter((item) => item.parentId === categoria.id)) {
        await canal.delete('Exclusão do último campeonato do evento').catch(() => {});
      }
      await categoria.delete('Exclusão do último campeonato do evento').catch(() => {});
    }
    await Evento.deleteOne({ _id: eventoId });
  }
  return { ok: true, status: 'EXCLUIDO', total: campeonatos.length };
}

async function desclassificarTime({ timeId, motivo = null, executadoPor = null }) {
  const time = await Time.findById(timeId);
  if (!time) throw new AdminError('Time não encontrado.', 'TIME_NAO_ENCONTRADO');
  if (time.desclassificado) {
    throw new AdminError('Time já desclassificado.', 'TIME_JA_DESCLASSIFICADO');
  }
  await Time.updateOne(
    { _id: timeId },
    { $set: { desclassificado: true, posicaoFinal: 999 } }
  );
  const oponentes = await Partida.find({
    campeonatoId: time.campeonatoId,
    $or: [{ timeA: timeId }, { timeB: timeId }],
    status: { $nin: ['FINALIZADA', 'WO', 'CANCELADA'] }
  });
  for (const p of oponentes) {
    const vencedorId = String(p.timeA) === String(timeId) ? p.timeB : p.timeA;
    await Partida.updateOne(
      { _id: p._id },
      { $set: { status: 'WO', vencedorId } }
    );
    emitir(EVENTOS.PARTIDA_FINALIZADA, { partidaId: String(p._id), vencedorId, porWO: true });
  }
  emitir(EVENTOS.TIME_DESCLASSIFICADO, {
    timeId: String(timeId),
    campeonatoId: String(time.campeonatoId),
    motivo,
    executadoPor
  });
  return { ok: true, partidasAnuladas: oponentes.length };
}

async function ajustarPlacar({ partidaId, novoPlacar, executadoPor = null, motivo = null }) {
  const partida = await Partida.findById(partidaId);
  if (!partida) throw new AdminError('Partida não encontrada.', 'PARTIDA_NAO_ENCONTRADA');
  const match = String(novoPlacar || '').trim().match(/^(\d+)\s*[xX]\s*(\d+)$/);
  if (!match) throw new AdminError('Formato de placar inválido. Use "2x1".', 'PLACAR_FORMATO');
  const golsA = Number(match[1]);
  const golsB = Number(match[2]);
  const vencedorId = golsA > golsB ? partida.timeA : (golsB > golsA ? partida.timeB : null);
  if (!vencedorId) {
    throw new AdminError('Empate não é permitido em mata-mata. Escolha um vencedor.', 'PLACAR_EMPATE');
  }
  await Partida.updateOne(
    { _id: partidaId },
    {
      $set: {
        placarEnviado: {
          timeA: { placar: novoPlacar, por: executadoPor, timestamp: new Date(), ajustadoPorOrg: true },
          timeB: { placar: novoPlacar, por: executadoPor, timestamp: new Date(), ajustadoPorOrg: true }
        },
        status: 'FINALIZADA',
        vencedorId
      }
    }
  );
  await Time.updateOne(
    { _id: partida.timeA },
    { $inc: { vitorias: String(vencedorId) === String(partida.timeA) ? 1 : 0, derrotas: String(vencedorId) === String(partida.timeA) ? 0 : 1, gols: golsA, golsSofridos: golsB, pontos: String(vencedorId) === String(partida.timeA) ? 3 : 0 } }
  );
  await Time.updateOne(
    { _id: partida.timeB },
    { $inc: { vitorias: String(vencedorId) === String(partida.timeB) ? 1 : 0, derrotas: String(vencedorId) === String(partida.timeB) ? 0 : 1, gols: golsB, golsSofridos: golsA, pontos: String(vencedorId) === String(partida.timeB) ? 3 : 0 } }
  );
  emitir(EVENTOS.PLACAR_AJUSTADO, { partidaId: String(partidaId), novoPlacar, vencedorId, executadoPor, motivo });
  emitir(EVENTOS.PARTIDA_FINALIZADA, { partidaId: String(partidaId), vencedorId, porWO: false, ajustado: true });
  return { ok: true, novoPlacar, vencedorId };
}

module.exports = { cancelarCampeonato, reabrirCampeonato, arquivarCampeonato, desarquivarCampeonato, excluirCampeonato, excluirCampeonatos, desclassificarTime, ajustarPlacar, AdminError };
