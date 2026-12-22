const mongoose = require('mongoose');
const auditoriaIdentidadeSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  pessoaId: { type: String, default: null, index: true },
  acao: { type: String, required: true },
  detalhe: { type: String, default: null },
  atorId: { type: String, default: null }
}, { timestamps: true });
module.exports = mongoose.models.AuditoriaIdentidade || mongoose.model('AuditoriaIdentidade', auditoriaIdentidadeSchema);
