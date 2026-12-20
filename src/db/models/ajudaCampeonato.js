const mongoose = require('mongoose');

const ajudaCampeonatoSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  campeonatoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campeonato', required: true, index: true },
  partidaId: { type: mongoose.Schema.Types.ObjectId, ref: 'Partida', default: null },
  solicitanteId: { type: String, required: true },
  categoria: { type: String, default: 'outro' },
  resumo: { type: String, default: '' },
  status: { type: String, enum: ['ABERTA', 'RESOLVIDA'], default: 'ABERTA', index: true },
  threadDiscordId: { type: String, default: null },
  resolvidoPor: { type: String, default: null },
  resolvidoEm: { type: Date, default: null },
  criadoEm: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.models.AjudaCampeonato || mongoose.model('AjudaCampeonato', ajudaCampeonatoSchema);
