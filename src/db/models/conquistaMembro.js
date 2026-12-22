const mongoose = require('mongoose');

// Registro do Álbum de Conquistas por membro: uma linha por conquista
// acesa. Repetíveis somam no contador (Paredão x2); únicas ficam em 1.
// Apagada = sem linha. Evidência guarda o link/print validado quando houver.
const conquistaMembroSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  pessoaId: { type: String, default: null, index: true },
  userId: { type: String, required: true, index: true },
  conquistaId: { type: String, required: true, index: true },
  contador: { type: Number, default: 1, min: 0 },
  primeiraVezEm: { type: Date, default: Date.now },
  ultimaVezEm: { type: Date, default: Date.now },
  evidencia: { type: String, default: null },
  origem: { type: String, default: 'automatico' }
}, { timestamps: true });

conquistaMembroSchema.index({ guildId: 1, userId: 1, conquistaId: 1 }, { unique: true });

module.exports = mongoose.models.ConquistaMembro
  || mongoose.model('ConquistaMembro', conquistaMembroSchema);
