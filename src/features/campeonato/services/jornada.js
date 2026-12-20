// Canal do time como casa do time: mensagem fixa viva "Minha jornada".
const Time = require('../../../db/models/time');
const Partida = require('../../../db/models/partida');
const Campeonato = require('../../../db/models/campeonato');
const { origemLado, nomeTime } = require('./torreControle');

function rotuloAdversario(partida, ladoMeu, timesPorId) {
  const outroId = ladoMeu === 'A' ? partida.timeB : partida.timeA;
  const outro = timesPorId.get(String(outroId || ''));
  if (outro) return nomeTime(outro);
  const source = partida.bracketMeta?.[ladoMeu === 'A' ? 'sourceB' : 'sourceA'];
  if (source?.descricao) return source.descricao;
  return 'vencedor de confronto anterior (a definir)';
}

function buildJornada({ campeonato, time, partidas = [], times = [] }) {
  const timesPorId = new Map(times.map((t) => [String(t._id), t]));
  const minhas = partidas
    .filter((p) => String(p.timeA) === String(time._id) || String(p.timeB) === String(time._id))
    .sort((a, b) => (a.rodada || 1) - (b.rodada || 1));
  const jogadores = (time.jogadores || []).map((j) =>
    origemLado({ jogadores: [j], capitaoId: j.userId }) === 'WHATSAPP'
      ? `${j.nickSnapshot} (via WhatsApp)`
      : `<@${j.userId}>`).join(' · ') || '—';
  const atual = minhas.find((p) => !['FINALIZADA', 'WO', 'CANCELADA'].includes(p.status));
  const linhas = [
    `🎮 **${nomeTime(time)}** — ${campeonato.nome} · ${String(campeonato.rank || '').toUpperCase()} ${campeonato.modo}`,
    `Jogadores: ${jogadores}`,
    '',
    '**Agora**'
  ];
  if (atual) {
    const lado = String(atual.timeA) === String(time._id) ? 'A' : 'B';
    const horario = atual.estimatedStartAt ? `<t:${Math.floor(new Date(atual.estimatedStartAt) / 1000)}:F>` : 'horário a definir';
    const meuCheckin = lado === 'A' ? atual.checkIns?.timeA?.fez : atual.checkIns?.timeB?.fez;
    linhas.push(`${atual.fase || 'Partida'} — vs ${rotuloAdversario(atual, lado, timesPorId)} · ${horario}`);
    linhas.push(atual.status === 'AGUARDANDO_CHECKIN'
      ? (meuCheckin ? 'Check-in: ✅ capitão já confirmou pelo time.' : 'Check-in: aguardando o capitão confirmar pelo time.')
      : `Status: ${String(atual.status).replace(/_/g, ' ').toLowerCase()}`);
  } else {
    linhas.push(minhas.length ? 'Sem partida pendente no momento.' : 'Aguardando a chave ser gerada.');
  }
  linhas.push('', '**Caminho na chave**');
  if (!minhas.length) linhas.push('Os confrontos aparecem aqui assim que a chave sair, mesmo com adversário a definir.');
  for (const partida of minhas) {
    const lado = String(partida.timeA) === String(time._id) ? 'A' : 'B';
    const placar = partida.placarEnviado?.timeA?.placar || partida.placarEnviado?.timeB?.placar || '';
    const icone = ['FINALIZADA', 'WO'].includes(partida.status)
      ? (String(partida.vencedorId) === String(time._id) ? '✅' : '❌')
      : partida === atual ? '🟡' : '🔒';
    linhas.push(`${icone} ${partida.fase || `Rodada ${partida.rodada || 1}`} — vs ${rotuloAdversario(partida, lado, timesPorId)}${placar ? ` · ${placar}` : ''}`);
  }
  return {
    embeds: [{ title: '🧭 Minha jornada', description: linhas.join('\n').slice(0, 3900), color: 0x00C2FF }],
    components: [[
      { type: 2, style: 1, label: '📣 Chamar meu time', custom_id: `btn_camp_chamar_time_${time._id}` },
      { type: 2, style: 2, label: '🆘 Preciso de ajuda', custom_id: `btn_camp_ajuda_${campeonato._id}` }
    ]]
  };
}

async function atualizarJornadaTime(client, timeId) {
  if (!client || !timeId) return false;
  const time = await Time.findById(timeId).lean();
  if (!time?.canais?.texto) return false;
  const [campeonato, partidas, times] = await Promise.all([
    Campeonato.findById(time.campeonatoId).lean(),
    Partida.find({ campeonatoId: time.campeonatoId }).lean(),
    Time.find({ campeonatoId: time.campeonatoId }).lean()
  ]);
  if (!campeonato) return false;
  const canal = await client.channels.fetch(time.canais.texto).catch(() => null);
  if (!canal?.isTextBased?.()) return false;
  const payload = buildJornada({ campeonato, time, partidas, times });
  const { toActionRows } = require('../embeds');
  const mensagemPayload = { embeds: payload.embeds, components: toActionRows(payload.components) };
  let mensagem = time.canaisJornadaMessageId
    ? await canal.messages.fetch(time.canaisJornadaMessageId).catch(() => null)
    : null;
  if (mensagem) await mensagem.edit(mensagemPayload);
  else {
    mensagem = await canal.send(mensagemPayload);
    await mensagem.pin().catch(() => {});
    await Time.updateOne({ _id: time._id }, { $set: { canaisJornadaMessageId: mensagem.id } });
  }
  return true;
}

async function atualizarJornadasCampeonato(client, campeonatoId) {
  const times = await Time.find({ campeonatoId, 'canais.texto': { $ne: null } }).select('_id').lean();
  for (const time of times) await atualizarJornadaTime(client, time._id).catch(() => {});
}

module.exports = { buildJornada, atualizarJornadaTime, atualizarJornadasCampeonato };
