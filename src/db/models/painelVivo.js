const mongoose = require('mongoose');

// Painel vivo: uma mensagem-painel registrada por canal/tipo. Republicar
// edita a registrada; em canal conversável, o bot reposta embaixo quando a
// conversa empurra (limiar + cooldown), apagando só o próprio painel antigo.
const painelVivoSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  canalId: { type: String, required: true },
  tipo: { type: String, required: true },
  mensagemId: { type: String, required: true },
  limiarMensagens: { type: Number, default: 15 },
  cooldownMs: { type: Number, default: 10 * 60 * 1000 },
  mensagensDesdePainel: { type: Number, default: 0 },
  ultimoRepostEm: { type: Date, default: null }
}, { timestamps: true });

painelVivoSchema.index({ guildId: 1, canalId: 1, tipo: 1 }, { unique: true });

module.exports = mongoose.models.PainelVivo || mongoose.model('PainelVivo', painelVivoSchema);
