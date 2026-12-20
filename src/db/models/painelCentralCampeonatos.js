const mongoose = require('mongoose');

// Um único painel Central de Campeonatos vivo por servidor: republicar
// edita a mensagem registrada em vez de acumular cópias no canal.
const painelCentralCampeonatosSchema = new mongoose.Schema({
  guildId: { type: String, required: true, unique: true, index: true },
  canalId: { type: String, required: true },
  mensagemId: { type: String, required: true }
}, { timestamps: true });

module.exports = mongoose.models.PainelCentralCampeonatos
  || mongoose.model('PainelCentralCampeonatos', painelCentralCampeonatosSchema);
