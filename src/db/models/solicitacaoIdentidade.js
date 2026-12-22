const mongoose = require('mongoose');
// Pedido privado de troca de conta / reivindicação de histórico /
// código de verificação da conta antiga. Nunca exibido a membros.
const s = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  tipo: { type: String, enum: ['troca-aprovacao', 'reivindicacao', 'codigo-troca'], required: true },
  solicitanteDiscordId: { type: String, required: true },
  pessoaId: { type: String, default: null, index: true },
  pessoaAlvoId: { type: String, default: null },
  nickHistorico: { type: String, default: null },
  nickAtualJogo: { type: String, default: null },
  evidencias: { type: [String], default: [] },
  prova: { type: String, default: null },
  codigoHash: { type: String, default: null },
  status: { type: String, enum: ['pendente', 'aprovada', 'recusada', 'usada', 'expirada'], default: 'pendente', index: true },
  decididoPor: { type: String, default: null },
  decididoEm: { type: Date, default: null },
  expiraEm: { type: Date, default: null }
}, { timestamps: true });
module.exports = mongoose.models.SolicitacaoIdentidade || mongoose.model('SolicitacaoIdentidade', s);
