const mongoose = require('mongoose');
// Vínculo externo -> Pessoa Ômega. Um idExterno pertence a uma única
// pessoa para sempre (unique abaixo); conflito é manual, nunca transfere.
const vinculoIdentidadeSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  pessoaId: { type: String, required: true, index: true },
  provedor: { type: String, enum: ['discord', 'whatsapp', 'jogo', 'copafacil'], required: true },
  idExterno: { type: String, required: true },
  principal: { type: Boolean, default: false },
  status: { type: String, enum: ['ativa', 'secundaria', 'substituida', 'revogada'], default: 'ativa', index: true },
  metodoVerificacao: { type: String, default: null },
  vinculadoEm: { type: Date, default: Date.now },
  desvinculadoEm: { type: Date, default: null }
}, { timestamps: true });
vinculoIdentidadeSchema.index({ guildId: 1, provedor: 1, idExterno: 1 }, { unique: true });
module.exports = mongoose.models.VinculoIdentidade || mongoose.model('VinculoIdentidade', vinculoIdentidadeSchema);
