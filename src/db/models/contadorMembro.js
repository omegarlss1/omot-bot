const mongoose = require('mongoose');

// Contadores persistentes por membro que alimentam conquistas de
// engajamento (chamadas LFG, calls temporárias, pedidos atendidos).
// ultimoEm também sustenta o cooldown do LFG entre restarts do bot —
// antes ele vivia só em memória e zerava a cada deploy.
const contadorMembroSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  pessoaId: { type: String, default: null, index: true },
  userId: { type: String, required: true, index: true },
  tipo: { type: String, required: true, index: true },
  total: { type: Number, default: 0, min: 0 },
  ultimoEm: { type: Date, default: null }
}, { timestamps: true });

contadorMembroSchema.index({ guildId: 1, userId: 1, tipo: 1 }, { unique: true });

module.exports = mongoose.models.ContadorMembro
  || mongoose.model('ContadorMembro', contadorMembroSchema);
