const Time = require('../../../db/models/time');
const Campeonato = require('../../../db/models/campeonato');
const PerfilMembro = require('../../../db/models/perfilMembro');
const { validarInscricao, InscricaoError } = require('../validators/inscricao');
const { executarCorteCompleto } = require('../validators/corte');
const { emitir, EVENTOS } = require('../events');
const { criarCanaisTime } = require('../permissions');
const { minimoTimesFormato } = require('./formatos');
const { detectarDuplicidadeManual } = require('./torreControle');
const { limitacaoAtivaDe, formatarDataBR } = require('../../denuncias/service');
const { idsEquivalentesDiscord } = require('../../identidade/service');

// Limitação de participação oficial (denúncias/toxicidade): pausa a
// inscrição em campeonato oficial sem exposição. Para o próprio
// membro, a mensagem diz o prazo; para terceiros, é neutra e não
// revela que existe limitação. Inscrição manual/WhatsApp (sem conta
// Discord) fica fora até o pareamento — pendência registrada.
async function garantirSemLimitacao(guildId, userIds, { proprioId = null, modelo = undefined } = {}) {
  for (const userId of userIds || []) {
    const limitacao = await limitacaoAtivaDe(guildId, userId, modelo ? { modelo } : {});
    if (!limitacao) continue;
    if (proprioId && String(userId) === String(proprioId)) {
      throw new InscricaoError(
        `⏸️ Sua participação em campeonatos oficiais está pausada até ${formatarDataBR(limitacao.fimEm)}. Veja a DM do Ômot para defesa e caminho de volta.`,
        'INSCRICAO_LIMITACAO_ATIVA'
      );
    }
    throw new InscricaoError(
      'Um dos jogadores não pode ser inscrito em campeonato oficial agora. Fala com a direção no privado.',
      'INSCRICAO_LIMITACAO_ATIVA'
    );
  }
}

async function findCampeonatoPorCanalInscricao(canalId) {
  const campeonato = await Campeonato.findOne({ 'canais.inscricoes': canalId });
  await fecharPorPrazo(campeonato);
  return campeonato;
}

async function fecharPorPrazo(campeonato) {
  if (campeonato?.status !== 'INSCRICOES_ABERTAS' || !campeonato.dataLimiteInscricoes || new Date() <= campeonato.dataLimiteInscricoes) return campeonato;
  if (campeonato.baseadoEmInscricoes === false) {
    const minimo = minimoTimesFormato(campeonato.modalidade || campeonato.formato);
    if (!Number.isSafeInteger(campeonato.limiteInscricoes) || campeonato.limiteInscricoes < minimo) return campeonato;
  }
  const quantidadeTimes = await Time.countDocuments({ campeonatoId: campeonato._id });
  if (quantidadeTimes < minimoTimesFormato(campeonato.modalidade || campeonato.formato)) {
    return campeonato;
  }
  campeonato.status = 'INSCRICOES_FECHADAS';
  await campeonato.save();
  emitir(EVENTOS.INSCRICOES_FECHADAS, { campeonatoId: campeonato._id, motivo: 'PRAZO_ENCERRADO' });
  return campeonato;
}

async function findCampeonatoPorCanal(canalId) {
  const campeonato = await Campeonato.findOne({
    $or: [
      { 'canais.inscricoes': canalId },
      { 'canais.partidas': canalId },
      { 'canais.prints': canalId },
      { 'canais.organizador': canalId },
      { 'canais.avisos': canalId },
      { 'canais.fases.groups': canalId },
      { 'canais.fases.mata-mata': canalId },
      { 'canais.fases.winners': canalId },
      { 'canais.fases.losers': canalId },
      { 'canais.fases.final': canalId },
      { 'canais.fases.round-robin': canalId },
      { 'canais.fases.classificatorias': canalId },
      { 'canais.fases.quartas': canalId },
      { 'canais.fases.semis': canalId }
    ]
  });
  return fecharPorPrazo(campeonato);
}

async function listarInscricoes(campeonatoId) {
  return Time.find({ campeonatoId }).sort({ criadoEm: 1 });
}

// Inscrição enxerga a Pessoa Ômega: conta secundária/trocada da
// mesma pessoa não duplica inscrição. Sem vínculo, userId como antes.
async function jogadorJaInscrito(campeonatoId, userId, guildId = null) {
  let ids = [String(userId)];
  if (guildId) ids = await idsEquivalentesDiscord({ guildId, discordId: userId }).catch(() => ids);
  const time = await Time.findOne({
    campeonatoId,
    $or: [
      { capitaoId: { $in: ids } },
      { 'jogadores.userId': { $in: ids } }
    ]
  }).lean();
  return Boolean(time);
}

async function buscarNicks(guildId, termo = '') {
  const filtro = String(termo || '').trim();
  const regex = filtro ? new RegExp(filtro.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : /.*/;
  return PerfilMembro.find({ guildId, $or: [{ nick_principal: regex }, { nicks_secundarios: regex }] })
    .select('userId nick_principal nicks_secundarios')
    .limit(25)
    .lean();
}

async function adicionarJogadorAoTime({ guild, campeonato, time, capitaoId, member }) {
  if (!campeonato || !time || !member) throw new InscricaoError('Dados do jogador incompletos.', 'INSCRICAO_DADOS_INVALIDOS');
  if (time.capitaoId !== capitaoId) throw new InscricaoError('Apenas o capitão pode adicionar jogadores.', 'INSCRICAO_NAO_CAPITAO');
  if (time.jogadores.length >= campeonato.maxJogadoresPorTime) throw new InscricaoError('O time já está completo.', 'TIME_COMPLETO');
  if (await jogadorJaInscrito(campeonato._id, member.id, guild?.id || campeonato.guildId)) throw new InscricaoError('Este jogador já está inscrito neste campeonato.', 'INSCRICAO_DUPLICADA');
  await garantirSemLimitacao(guild.id, [member.id]);
  const perfil = await PerfilMembro.findOne({ guildId: guild.id, userId: member.id });
  const dados = validarInscricao({ member, perfil, ranksDisponiveis: [campeonato.rank], modo: campeonato.modo });
  time.jogadores.push({
    userId: member.id,
    rankSnapshot: dados.capitaoRankSnapshot,
    nickSnapshot: dados.capitaoNick,
    isSubstituto: false,
    isCapitao: false,
    partidasJogadas: 0
  });
  await time.save();
  emitir(EVENTOS.TIME_ATUALIZADO, {
    timeId: time._id,
    campeonatoId: campeonato._id,
    jogadorId: member.id
  });
  return time;
}

async function obterCapitaoInfo(member, perfil, modo = null) {
  return {
    userId: member.id,
    rankSnapshot: require('../validators/inscricao').rankDoPerfil(perfil, require('../../ranks/cargos').eixoDoModo(modo)),
    nickSnapshot: perfil.nick_principal,
    isSubstituto: false,
    isCapitao: true,
    partidasJogadas: 0
  };
}

function validarLimiteConfigurado(campeonato) {
  if (campeonato.baseadoEmInscricoes !== false) return;
  const minimo = minimoTimesFormato(campeonato.modalidade || campeonato.formato);
  if (!Number.isSafeInteger(campeonato.limiteInscricoes) || campeonato.limiteInscricoes < minimo) {
    throw new InscricaoError(
      `🔴 Defina um limite de pelo menos ${minimo} times para o formato selecionado antes de abrir inscrições.`,
      'LIMITE_TIMES_INVALIDO'
    );
  }
}

async function inscreverCapitao({ guild, member, campeonato, nomeTime }) {
  if (!campeonato) throw new InscricaoError('Campeonato não encontrado.', 'INSCRICAO_CAMP_NAO_ENCONTRADO');
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    throw new InscricaoError('Inscrições não estão abertas.', 'INSCRICAO_FECHADAS');
  }
  validarLimiteConfigurado(campeonato);
  if (await jogadorJaInscrito(campeonato._id, member.id, guild?.id || campeonato.guildId)) {
    throw new InscricaoError('Você já está inscrito neste campeonato.', 'INSCRICAO_DUPLICADA');
  }
  await garantirSemLimitacao(guild.id, [member.id], { proprioId: member.id });
  const perfil = await PerfilMembro.findOne({ guildId: guild.id, userId: member.id });
  const dadosCapitao = validarInscricao({
    member,
    perfil,
    ranksDisponiveis: campeonato.rank ? [campeonato.rank] : (campeonato.ranksSelecionados || []),
    modo: campeonato.modo
  });

  const capitao = await obterCapitaoInfo(member, perfil, campeonato.modo);
  const totalTimes = await Time.countDocuments({ campeonatoId: campeonato._id });
  console.log(`[Limite] totalTimes=${totalTimes} limite=${campeonato.limiteInscricoes} campeonatoId=${campeonato._id}`);
  if (!campeonato.baseadoEmInscricoes && campeonato.limiteInscricoes) {
    if (totalTimes >= campeonato.limiteInscricoes) {
      throw new InscricaoError(`Limite atingido (${campeonato.limiteInscricoes} times). Inscrições fechadas.`, 'INSCRICAO_LIMITE_ATINGIDO');
    }
  }
  const nomeGerado = campeonato.tipoDupla === 'SORTEADA'
    ? `Time-${String(totalTimes + 1).padStart(2, '0')}`
    : (nomeTime?.trim() || `Time de ${perfil.nick_principal}`);
  const time = await Time.create({
    guildId: guild.id,
    campeonatoId: campeonato._id,
    capitaoId: member.id,
    jogadores: [capitao],
    nome: nomeGerado
  });
  if (!campeonato.baseadoEmInscricoes && campeonato.limiteInscricoes && totalTimes + 1 === campeonato.limiteInscricoes) {
    campeonato.status = 'INSCRICOES_FECHADAS';
    await campeonato.save();
    if (campeonato.canais?.geral && guild.channels?.fetch) {
      const canalGeral = await guild.channels.fetch(campeonato.canais.geral).catch(() => null);
      if (canalGeral?.isTextBased?.()) {
        await canalGeral.send({
          content: `🔒 @everyone Campeonato ${campeonato.nome} atingiu o limite de ${campeonato.limiteInscricoes} times! Inscrições encerradas. Organizador já pode gerar a chave em #painel-organizador`
        }).catch(() => {});
      }
    }
  }
  if (campeonato.categoriaId && guild.channels?.create) {
    const canais = await criarCanaisTime(guild, campeonato.categoriaId, time.nome, [member.id], guild.members.me?.id || guild.client?.user?.id, campeonato.modo);
    time.canais = canais;
    await time.save();
  }

  emitir(EVENTOS.INSCRICAO_REALIZADA, {
    timeId: time._id,
    campeonatoId: campeonato._id,
    capitaoId: member.id,
    rank: dadosCapitao.rank
  });

  return { time, dadosCapitao };
}

async function inscreverTimeCompleto({ guild, campeonato, capitao, nickCapitao, nomeTime, jogadores }) {
  if (!campeonato) throw new InscricaoError('Campeonato não encontrado.', 'INSCRICAO_CAMP_NAO_ENCONTRADO');
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    throw new InscricaoError('Inscrições não estão abertas.', 'INSCRICAO_FECHADAS');
  }
  validarLimiteConfigurado(campeonato);
  const quantidadeEsperada = Number(campeonato.maxJogadoresPorTime);
  if (!Number.isInteger(quantidadeEsperada) || !Array.isArray(jogadores) || jogadores.length !== quantidadeEsperada - 1) {
    throw new InscricaoError(`Este modo exige ${quantidadeEsperada} jogador(es) por time, incluindo o capitão.`, 'TIME_QUANTIDADE_INVALIDA');
  }
  const integrantes = [{ member: capitao, nick: nickCapitao }, ...jogadores];
  const ids = integrantes.map(({ member }) => String(member?.id || ''));
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    throw new InscricaoError('Cada jogador deve ser uma conta Discord diferente.', 'TIME_JOGADORES_DUPLICADOS');
  }
  for (const integrante of integrantes) {
    const nick = String(integrante.nick || '').trim();
    if (!nick || nick.length > 20) {
      throw new InscricaoError('Informe um nick válido de até 20 caracteres para cada jogador.', 'TIME_NICK_INVALIDO');
    }
  }
  if (await jogadorJaInscrito(campeonato._id, capitao.id, campeonato.guildId)) {
    throw new InscricaoError('Você já está inscrito neste campeonato.', 'INSCRICAO_DUPLICADA');
  }
  await garantirSemLimitacao(guild.id, ids, { proprioId: capitao.id });

  const perfilCapitao = await PerfilMembro.findOne({ guildId: guild.id, userId: capitao.id });
  const dadosCapitao = validarInscricao({
    member: capitao,
    perfil: perfilCapitao,
    ranksDisponiveis: campeonato.rank ? [campeonato.rank] : (campeonato.ranksSelecionados || []),
    modo: campeonato.modo
  });
  const jogadoresTime = [{
    userId: capitao.id,
    rankSnapshot: dadosCapitao.capitaoRankSnapshot,
    nickSnapshot: String(nickCapitao).trim(),
    isSubstituto: false,
    isCapitao: true,
    partidasJogadas: 0
  }];

  for (const integrante of jogadores) {
    if (await jogadorJaInscrito(campeonato._id, integrante.member.id, campeonato.guildId)) {
      throw new InscricaoError(`<@${integrante.member.id}> já está inscrito neste campeonato.`, 'INSCRICAO_DUPLICADA');
    }
    const perfil = await PerfilMembro.findOne({ guildId: guild.id, userId: integrante.member.id });
    const dados = validarInscricao({
      member: integrante.member,
      perfil,
      ranksDisponiveis: campeonato.rank ? [campeonato.rank] : (campeonato.ranksSelecionados || [])
    });
    jogadoresTime.push({
      userId: integrante.member.id,
      rankSnapshot: dados.capitaoRankSnapshot,
      nickSnapshot: String(integrante.nick).trim(),
      isSubstituto: false,
      isCapitao: false,
      partidasJogadas: 0
    });
  }

  const totalTimes = await Time.countDocuments({ campeonatoId: campeonato._id });
  if (!campeonato.baseadoEmInscricoes && campeonato.limiteInscricoes && totalTimes >= campeonato.limiteInscricoes) {
    throw new InscricaoError(`Limite atingido (${campeonato.limiteInscricoes} times). Inscrições fechadas.`, 'INSCRICAO_LIMITE_ATINGIDO');
  }
  const nomeFinal = String(nomeTime || '').trim();
  if (!nomeFinal || nomeFinal.length > 40) {
    throw new InscricaoError('Informe um nome de time válido (até 40 caracteres).', 'TIME_NOME_INVALIDO');
  }

  const time = await Time.create({
    guildId: guild.id,
    campeonatoId: campeonato._id,
    capitaoId: capitao.id,
    jogadores: jogadoresTime,
    nome: nomeFinal
  });
  if (campeonato.categoriaId && guild.channels?.create) {
    time.canais = await criarCanaisTime(
      guild,
      campeonato.categoriaId,
      time.nome,
      ids,
      guild.members.me?.id || guild.client?.user?.id,
      campeonato.modo
    );
    await time.save();
  }
  if (!campeonato.baseadoEmInscricoes && campeonato.limiteInscricoes
      && totalTimes + 1 === campeonato.limiteInscricoes) {
    campeonato.status = 'INSCRICOES_FECHADAS';
    await campeonato.save();
    emitir(EVENTOS.INSCRICOES_FECHADAS, { campeonatoId: campeonato._id, motivo: 'LIMITE_ATINGIDO' });
    if (campeonato.canais?.geral && guild.channels?.fetch) {
      const canalGeral = await guild.channels.fetch(campeonato.canais.geral).catch(() => null);
      if (canalGeral?.isTextBased?.()) {
        await canalGeral.send({
          content: `🔒 @everyone Campeonato ${campeonato.nome} atingiu o limite de ${campeonato.limiteInscricoes} times! Inscrições encerradas.`
        }).catch(() => {});
      }
    }
  }
  emitir(EVENTOS.INSCRICAO_REALIZADA, {
    timeId: time._id,
    campeonatoId: campeonato._id,
    capitaoId: capitao.id,
    jogadores: ids,
    rank: dadosCapitao.rank
  });
  return { time, dadosCapitao };
}

async function vincularManualAoDiscord({ timeId, telefone, discordUserId, organizadorId }) {
  const tel = String(telefone || '').replace(/\D/g, '');
  const discordId = String(discordUserId || '').trim();
  if (!/^\d{17,20}$/.test(discordId)) {
    throw new InscricaoError('Escolha um usuário válido do Discord para vincular.', 'INSCRICAO_VINCULO_DISCORD_INVALIDO');
  }
  const time = await Time.findById(timeId);
  if (!time) throw new InscricaoError('Time não encontrado.', 'INSCRICAO_TIME_NAO_ENCONTRADO');
  const jogador = (time.jogadores || []).find((j) => (tel && String(j.telefone || '').replace(/\D/g, '') === tel)
    || String(j.userId) === `MANUAL_WHATSAPP_${tel}`
    || String(j.manualIdAnterior || '') === `MANUAL_WHATSAPP_${tel}`);
  if (!jogador) throw new InscricaoError('Jogador manual não encontrado neste time.', 'INSCRICAO_MANUAL_NAO_ENCONTRADO');
  if (jogador.discordVinculadoId && String(jogador.discordVinculadoId) !== discordId) {
    throw new InscricaoError('Este jogador já está vinculado a outra conta do Discord.', 'INSCRICAO_VINCULO_EXISTENTE');
  }
  if (String(jogador.userId) === discordId && jogador.discordVinculadoId) {
    return { time, jogador, jaVinculado: true };
  }
  // Duplicidade: a conta do Discord não pode ocupar duas vagas no mesmo
  // campeonato, nem como jogador direto nem como vínculo de outro manual.
  const timesCampeonato = await Time.find({ campeonatoId: time.campeonatoId }).lean();
  const duplicado = timesCampeonato.some((outroTime) => (outroTime.jogadores || []).some((outro) =>
    outro !== jogador
    && (String(outro.userId) === discordId || String(outro.discordVinculadoId || '') === discordId)
    && !(String(outroTime._id) === String(time._id)
      && String(outro.manualIdAnterior || '') === String(jogador.manualIdAnterior || jogador.userId))));
  if (duplicado) {
    throw new InscricaoError('Esta conta do Discord já está inscrita neste campeonato.', 'INSCRICAO_VINCULO_DUPLICADO');
  }
  const idAnterior = String(jogador.userId);
  jogador.manualIdAnterior = jogador.manualIdAnterior || idAnterior;
  jogador.userId = discordId;
  jogador.discordVinculadoId = discordId;
  jogador.origem = 'DISCORD';
  jogador.vinculadoEm = new Date();
  jogador.procuracaoResponsavelId = String(organizadorId);
  if (String(time.capitaoId) === idAnterior) time.capitaoId = discordId;
  await time.save();
  return { time, jogador, jaVinculado: false };
}

async function inscreverJogadorManual({ guild, campeonato, nomeJogador, nick, telefone, rank, nomeTime }) {
  if (!campeonato) throw new InscricaoError('Campeonato não encontrado.', 'INSCRICAO_CAMP_NAO_ENCONTRADO');
  if (campeonato.status !== 'INSCRICOES_ABERTAS') {
    throw new InscricaoError('Inscrições não estão abertas.', 'INSCRICAO_FECHADAS');
  }
  validarLimiteConfigurado(campeonato);

  const nome = String(nomeJogador || '').trim();
  const nickSnapshot = String(nick || nome).trim();
  const telefoneNormalizado = String(telefone || '').replace(/\D/g, '');
  const rankSnapshot = String(rank || campeonato.rank || '').trim().toLowerCase();
  if (!nome || nome.length > 80 || !nickSnapshot || nickSnapshot.length > 20 || !telefoneNormalizado) {
    throw new InscricaoError('Informe nome, nick (até 20 caracteres) e telefone válidos.', 'INSCRICAO_MANUAL_INVALIDA');
  }
  if (rankSnapshot !== String(campeonato.rank).toLowerCase()) {
    throw new InscricaoError('O rank informado não corresponde ao campeonato.', 'INSCRICAO_RANK_DIVERGENTE');
  }

  const userId = `MANUAL_WHATSAPP_${telefoneNormalizado}`;
  const timesExistentes = await Time.find({ campeonatoId: campeonato._id }).lean();
  const duplicidade = detectarDuplicidadeManual(timesExistentes, { telefone: telefoneNormalizado, nick: nickSnapshot });
  if (duplicidade?.tipo === 'telefone') {
    throw new InscricaoError('Este WhatsApp já está inscrito neste campeonato.', 'INSCRICAO_MANUAL_DUPLICADA');
  }
  const pendenteRevisao = duplicidade?.tipo === 'nick';
  const totalTimes = timesExistentes.filter((time) => time.statusInscricao !== 'PENDENTE_REVISAO' && time.statusInscricao !== 'RECUSADA').length;
  console.log(`[Limite] totalTimes=${totalTimes} limite=${campeonato.limiteInscricoes} campeonatoId=${campeonato._id}`);
  if (!campeonato.baseadoEmInscricoes && campeonato.limiteInscricoes) {
    if (totalTimes >= campeonato.limiteInscricoes) {
      throw new InscricaoError(`Limite atingido (${campeonato.limiteInscricoes} times). Inscrições fechadas.`, 'INSCRICAO_LIMITE_ATINGIDO');
    }
  }
  const nomeFinal = campeonato.tipoDupla === 'SORTEADA'
    ? `Time-${String(totalTimes + 1).padStart(2, '0')}`
    : (String(nomeTime || '').trim() || `Time de ${nickSnapshot}`);
  const jogador = {
    userId,
    rankSnapshot,
    nickSnapshot,
    nome,
    isSubstituto: false,
    isCapitao: true,
    partidasJogadas: 0,
    origem: 'WHATSAPP',
    telefone: telefoneNormalizado
  };
  const jogadoresPorTime = Number(campeonato.maxJogadoresPorTime) || 1;
  let time = null;
  if (jogadoresPorTime > 1 && nomeTime) {
    const incompleto = timesExistentes.find((existente) =>
      String(existente.nome || '').toLowerCase() === String(nomeTime).trim().toLowerCase()
      && (existente.jogadores || []).filter((j) => !j.isSubstituto).length < jogadoresPorTime
      && existente.statusInscricao !== 'RECUSADA');
    if (incompleto) {
      jogador.isCapitao = false;
      time = await Time.findByIdAndUpdate(incompleto._id, { $push: { jogadores: jogador } }, { new: true });
    }
  }
  if (!time) {
    time = await Time.create({
      guildId: guild.id,
      campeonatoId: campeonato._id,
      capitaoId: userId,
      jogadores: [jogador],
      nome: nomeFinal,
      statusInscricao: pendenteRevisao ? 'PENDENTE_REVISAO' : 'CONFIRMADA',
      revisaoMotivo: pendenteRevisao ? `Nick parecido com inscrição existente (${duplicidade.nick}).` : null
    });
  }
  if (!campeonato.baseadoEmInscricoes && campeonato.limiteInscricoes && totalTimes + 1 === campeonato.limiteInscricoes) {
    campeonato.status = 'INSCRICOES_FECHADAS';
    await campeonato.save();
    if (campeonato.canais?.geral && guild.channels?.fetch) {
      const canalGeral = await guild.channels.fetch(campeonato.canais.geral).catch(() => null);
      if (canalGeral?.isTextBased?.()) {
        await canalGeral.send({
          content: `🔒 @everyone Campeonato ${campeonato.nome} atingiu o limite de ${campeonato.limiteInscricoes} times! Inscrições encerradas. Organizador já pode gerar a chave em #painel-organizador`
        }).catch(() => {});
      }
    }
  }
  if (campeonato.categoriaId && guild.channels?.create) {
    const canais = await criarCanaisTime(guild, campeonato.categoriaId, time.nome, [], guild.members.me?.id || guild.client?.user?.id, campeonato.modo);
    time.canais = canais;
    await time.save();
  }

  emitir(EVENTOS.INSCRICAO_REALIZADA, {
    timeId: time._id,
    campeonatoId: campeonato._id,
    capitaoId: userId,
    rank: campeonato.rank,
    origem: 'manual'
  });

  return { time, jogador, pendenteRevisao, formacaoCompleta: (time.jogadores || []).filter((j) => !j.isSubstituto).length >= jogadoresPorTime };
}

async function inscreverTimeManual({ guild, campeonato, nome, jogadores, solicitanteId }) {
  if (!campeonato) throw new InscricaoError('Campeonato não encontrado.', 'INSCRICAO_CAMP_NAO_ENCONTRADO');
  if (campeonato.status !== 'INSCRICOES_ABERTAS') throw new InscricaoError('Inscrições não estão abertas.', 'INSCRICAO_FECHADAS');
  const esperado = Number(campeonato.maxJogadoresPorTime) || 1;
  if (!Array.isArray(jogadores) || jogadores.length !== esperado) {
    throw new InscricaoError(`Este modo exige exatamente ${esperado} jogador(es) por time.`, 'INSCRICAO_FORMACAO_INVALIDA');
  }
  const existentes = await Time.find({ campeonatoId: campeonato._id }).lean();
  const montados = jogadores.map((entrada, indice) => {
    const nick = String(entrada.nickSnapshot || entrada.nick || '').trim().slice(0, 20);
    const contato = String(entrada.contato || '').trim();
    const discordId = contato.match(/(\d{17,20})/)?.[1] && !/^\+?[\d\s()-]+$/.test(contato.replace(/<@!?(\d+)>/, '$1'))
      ? contato.match(/(\d{17,20})/)[1]
      : (contato.match(/^<@!?(\d{17,20})>$/)?.[1] || null);
    const telefone = contato.replace(/\D/g, '');
    if (!nick) throw new InscricaoError('Informe o nick de todos os jogadores.', 'INSCRICAO_MANUAL_INVALIDA');
    if (discordId) {
      return {
        userId: discordId, rankSnapshot: campeonato.rank, nickSnapshot: nick,
        isSubstituto: false, isCapitao: indice === 0, partidasJogadas: 0,
        origem: 'DISCORD', telefone: null, inscritoPorDiscordId: solicitanteId || null
      };
    }
    if (telefone.length >= 10 && telefone.length <= 13) {
      return {
        userId: `MANUAL_WHATSAPP_${telefone}`, rankSnapshot: campeonato.rank, nickSnapshot: nick,
        nome: nick, isSubstituto: false, isCapitao: indice === 0, partidasJogadas: 0,
        origem: 'WHATSAPP', telefone, inscritoPorDiscordId: solicitanteId || null,
        procuracaoResponsavelId: solicitanteId || null
      };
    }
    throw new InscricaoError(
      `Contato de ${nick} inválido: informe WhatsApp com DDD ou menção/ID do Discord.`,
      'INSCRICAO_CONTATO_INVALIDO'
    );
  });
  if (new Set(montados.map((j) => j.userId)).size !== montados.length) {
    throw new InscricaoError('Jogadores repetidos no mesmo time.', 'INSCRICAO_DUPLICADA');
  }
  let pendenteRevisao = false;
  for (const jogador of montados) {
    const dup = detectarDuplicidadeManual(existentes, { telefone: jogador.telefone, nick: jogador.nickSnapshot });
    if (dup?.tipo === 'telefone') throw new InscricaoError(`O WhatsApp de ${jogador.nickSnapshot} já está inscrito.`, 'INSCRICAO_MANUAL_DUPLICADA');
    if (dup?.tipo === 'nick') pendenteRevisao = true;
    if (existentes.some((time) => (time.jogadores || []).some((j) => String(j.userId) === String(jogador.userId)))) {
      throw new InscricaoError(`${jogador.nickSnapshot} já está inscrito neste campeonato.`, 'INSCRICAO_DUPLICADA');
    }
  }
  const time = await Time.create({
    guildId: guild.id,
    campeonatoId: campeonato._id,
    capitaoId: montados[0].userId,
    jogadores: montados,
    nome: String(nome || montados[0].nickSnapshot).trim().slice(0, 40),
    statusInscricao: pendenteRevisao ? 'PENDENTE_REVISAO' : 'CONFIRMADA',
    revisaoMotivo: pendenteRevisao ? 'Nick parecido com inscrição existente.' : null
  });
  if (campeonato.categoriaId && guild.channels?.create) {
    const idsDiscord = montados.filter((j) => j.origem === 'DISCORD').map((j) => j.userId);
    time.canais = await criarCanaisTime(guild, campeonato.categoriaId, time.nome, idsDiscord, guild.members.me?.id || guild.client?.user?.id, campeonato.modo);
    await time.save();
  }
  emitir(EVENTOS.INSCRICAO_REALIZADA, {
    timeId: time._id, campeonatoId: campeonato._id, capitaoId: time.capitaoId, origem: 'manual-time'
  });
  return { time, pendenteRevisao, formacaoCompleta: true };
}

async function fecharInscricoes(campeonatoId) {
  const camp = await Campeonato.findById(campeonatoId);
  if (!camp) throw new InscricaoError('Campeonato não encontrado.', 'CAMPEONATO_NAO_ENCONTRADO');
  validarLimiteConfigurado(camp);
  const quantidadeTimes = await Time.countDocuments({ campeonatoId });
  const minimo = minimoTimesFormato(camp.modalidade || camp.formato);
  if (quantidadeTimes < minimo) {
    throw new InscricaoError(
      `🔴 Não é possível encerrar as inscrições: o formato escolhido exige no mínimo ${minimo} times e há ${quantidadeTimes} inscritos.`,
      'FORMATO_QUANTIDADE_INSUFICIENTE'
    );
  }
  camp.status = 'INSCRICOES_FECHADAS';
  await camp.save();
  if (camp) emitir(EVENTOS.INSCRICOES_FECHADAS, { campeonatoId });
  return camp;
}

async function executarCorte({ campeonatoId, tipoDupla = 'SORTEADA' }) {
  const camp = await Campeonato.findById(campeonatoId);
  if (!camp) throw new Error('Campeonato não encontrado para corte.');
  const inscricoes = await listarInscricoes(campeonatoId);
  const totalJogadores = inscricoes.reduce((acc, t) => acc + (t.jogadores?.length || 0), 0);

  const resultado = executarCorteCompleto({
    totalInscritos: totalJogadores,
    modo: camp.modo,
    tipoDupla
  });

  if (resultado.removidos > 0) {
    const todosJogadoresOrdenados = inscricoes
      .flatMap((t) => (t.jogadores || []).map((j) => ({ ...j.toObject(), timeId: t._id })))
      .sort((a, b) => new Date(a.inscritoEm || 0) - new Date(b.inscritoEm || 0));
    const paraRemover = todosJogadoresOrdenados.slice(-resultado.removidos).map((j) => j.userId);
    for (const time of inscricoes) {
      const novoJogadores = time.jogadores.filter((j) => !paraRemover.includes(j.userId));
      if (novoJogadores.length === 0) {
        await Time.deleteOne({ _id: time._id });
      } else if (novoJogadores.length !== time.jogadores.length) {
        time.jogadores = novoJogadores;
        if (!novoJogadores.some((j) => j.userId === time.capitaoId) && novoJogadores.length > 0) {
          time.capitaoId = novoJogadores[0].userId;
          novoJogadores[0].isCapitao = true;
        }
        await time.save();
      }
    }
    emitir(EVENTOS.CORTE_REALIZADO, {
      campeonatoId,
      removidos: paraRemover,
      motivo: resultado.motivoCorte
    });
  }

  return {
    ...resultado,
    totalJogadoresAntes: totalJogadores,
    totalJogadoresDepois: totalJogadores - resultado.removidos,
    precisaEscolherFormato: resultado.menuFormatoNecessario
  };
}

async function definirFormato(campeonatoId, formato) {
  const camp = await Campeonato.findByIdAndUpdate(
    campeonatoId,
    { $set: { formato } },
    { new: true }
  );
  if (camp) emitir(EVENTOS.FORMATO_ESCOLHIDO, { campeonatoId, formato });
  return camp;
}

module.exports = {
  InscricaoError,
  findCampeonatoPorCanalInscricao,
  findCampeonatoPorCanal,
  fecharPorPrazo,
  listarInscricoes,
  jogadorJaInscrito,
  buscarNicks,
  adicionarJogadorAoTime,
  garantirSemLimitacao,
  inscreverCapitao,
  inscreverTimeCompleto,
  inscreverJogadorManual,
  inscreverTimeManual,
  detectarDuplicidadeManual,
  vincularManualAoDiscord,
  fecharInscricoes,
  executarCorte,
  definirFormato
};
