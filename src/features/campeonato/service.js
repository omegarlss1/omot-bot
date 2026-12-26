const Evento = require('../../db/models/evento');
const Campeonato = require('../../db/models/campeonato');
const config = require('../../config');
const { criarCategoriaEvento, criarCanalGeral, criarCanaisRank } = require('./permissions');
const CampeonatoFactory = require('./factory/CampeonatoFactory');
const { emitir, EVENTOS } = require('./events');
const { gerarDescricaoEvento } = require('./services/duracao');

class EventoError extends Error {
  constructor(mensagem, code) {
    super(mensagem);
    this.name = 'EventoError';
    this.code = code || 'EVENTO_ERROR';
  }
}

function validarParametros({ guildId, nome, ranksSelecionados, dataInicio, dataFim, organizadorId }) {
  if (!guildId) throw new EventoError('guildId obrigatório.', 'EVENTO_GUILD_MISSING');
  if (!nome || nome.trim().length < 3) throw new EventoError('Nome deve ter ao menos 3 caracteres.', 'EVENTO_NOME_INVALIDO');
  if (!Array.isArray(ranksSelecionados) || ranksSelecionados.length === 0) {
    throw new EventoError('Selecione ao menos 1 rank.', 'EVENTO_RANKS_VAZIO');
  }
  const ranksValidos = new Set(config.ranks.map((r) => r.key));
  const invalidos = ranksSelecionados.filter((r) => !ranksValidos.has(r));
  if (invalidos.length) {
    throw new EventoError(`Ranks inválidos: ${invalidos.join(', ')}`, 'EVENTO_RANK_INVALIDO');
  }
  if (new Set(ranksSelecionados).size !== ranksSelecionados.length) {
    throw new EventoError('Ranks duplicados.', 'EVENTO_RANKS_DUPLICADOS');
  }
  const inicio = dataInicio instanceof Date ? dataInicio : new Date(dataInicio);
  const fim = dataFim instanceof Date ? dataFim : new Date(dataFim);
  if (Number.isNaN(inicio.getTime()) || Number.isNaN(fim.getTime())) {
    throw new EventoError('Datas inválidas.', 'EVENTO_DATAS_INVALIDAS');
  }
  if (fim <= inicio) {
    throw new EventoError('Data fim deve ser maior que data início.', 'EVENTO_DATAS_ORDEM');
  }
  if (!organizadorId) throw new EventoError('organizadorId obrigatório.', 'EVENTO_ORG_MISSING');
  return { nome: nome.trim(), dataInicio: inicio, dataFim: fim };
}

async function criarEvento(guild, parametros) {
  if (!guild) throw new EventoError('guild obrigatória.', 'EVENTO_GUILD_MISSING');
  const params = validarParametros({ ...parametros, guildId: guild.id });
  const botUserId = guild.members.me?.id || guild.client?.user?.id;
  if (!botUserId) throw new EventoError('Não foi possível identificar o userId do bot.', 'EVENTO_BOT_MISSING');

  const descricaoEvento = gerarDescricaoEvento({
    dataInicio: params.dataInicio,
    duracaoMin: parametros.duracaoMin || 180,
    numTimes: 0,
    modo: parametros.modo || 'simples',
    simultaneo: parametros.simultaneo !== false,
    fasesFinaisSequenciais: parametros.fasesFinaisSequenciais,
    horarioInicio: parametros.horarioInicio
  });

  const evento = await Evento.create({
    guildId: guild.id,
    nome: params.nome,
    ranksSelecionados: parametros.ranksSelecionados,
    dataInicio: params.dataInicio,
    dataFim: params.dataFim,
    dataLimiteInscricoes: parametros.dataLimiteInscricoes || null,
    organizadorId: parametros.organizadorId,
    descricao: descricaoEvento.descricao,
    duracaoMin: parametros.duracaoMin || 180,
    simultaneo: parametros.simultaneo !== false,
    fasesFinaisSequenciais: parametros.fasesFinaisSequenciais || 'semi-final',
    temTerceiroLugar: parametros.temTerceiroLugar !== false
  });
  emitir(EVENTOS.EVENTO_CRIADO, { eventoId: evento._id, guildId: guild.id });

  const sufixo = CampeonatoFactory.sufixoDoEvento(evento);
  const categoria = await criarCategoriaEvento(guild, { nome: evento.nome, sufixoNumero: sufixo }, botUserId);
  evento.categoriaId = categoria.id;
  await evento.save();

  const canalGeral = await criarCanalGeral(guild, categoria, parametros.ranksSelecionados, { nome: evento.nome, sufixoNumero: sufixo }, botUserId, parametros.modo);

  const campeonatos = [];
  for (const rank of parametros.ranksSelecionados) {
    console.log(`[Criacao] limite=${parametros.limiteInscricoes} baseado=${parametros.baseadoEmInscricoes} rank=${rank}`);
    const camp = await CampeonatoFactory.criar({
      eventoId: evento._id,
      guildId: guild.id,
      rank,
      sufixoNumero: sufixo,
      modo: parametros.modo,
      tipoDupla: parametros.tipoDupla,
      baseadoEmInscricoes: parametros.baseadoEmInscricoes,
      limiteInscricoes: parametros.limiteInscricoes || null,
      modalidade: parametros.modalidade || null,
      temTerceiroLugar: parametros.temTerceiroLugar !== false,
      dataEvento: params.dataInicio,
      dataLimiteInscricoes: parametros.dataLimiteInscricoes || null,
      intervaloPartidasMin: parametros.intervaloPartidasMin || 20,
      simultaneo: parametros.simultaneo !== false,
      fasesFinaisSequenciais: parametros.fasesFinaisSequenciais || 'semi-final'
    });
    const canais = await criarCanaisRank(guild, categoria, rank, { nome: evento.nome, sufixoNumero: sufixo }, botUserId, parametros.modo);
    camp.canais = {
      inscricoes: canais.inscricoes.id,
      organizador: canais.organizador.id,
      avisos: canais.avisos.id,
      geral: canalGeral.id
    };
    camp.categoriaId = categoria.id;
    await camp.save();
    campeonatos.push(camp);
    emitir(EVENTOS.CAMPEONATO_CRIADO, { campeonatoId: camp._id, eventoId: evento._id, rank });
  }

  return { evento, categoria, campeonatos };
}

module.exports = { criarEvento, validarParametros, EventoError };
