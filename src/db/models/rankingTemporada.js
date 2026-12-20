const mongoose = require('mongoose');

// Snapshot de ranking por temporada (ano Ômega 07/01–06/01).
// Temporada aberta é calculada ao vivo dos dados reais; temporada
// encerrada pode ser arquivada aqui como histórico. Só feitos
// reais (vitórias/títulos/vices/confrontos), sem pontos ponderados
// — decisão de Alex em 20/12/2026.
const linhaRankingSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  nick: { type: String, default: null },
  vitorias: { type: Number, default: 0 },
  participacoes: { type: Number, default: 0 },
  titulos: { type: Number, default: 0 },
  vices: { type: Number, default: 0 },
  posicao: { type: Number, required: true }
}, { _id: false });

const rankingTemporadaSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  temporada: { type: Number, required: true, index: true },
  linhas: { type: [linhaRankingSchema], default: [] },
  arquivadoEm: { type: Date, default: Date.now }
}, { timestamps: true });

rankingTemporadaSchema.index({ guildId: 1, temporada: 1 }, { unique: true });

module.exports = mongoose.models.RankingTemporada
  || mongoose.model('RankingTemporada', rankingTemporadaSchema);
