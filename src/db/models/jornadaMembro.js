const mongoose = require('mongoose');

// Jornada de entrada (desenho V1 aprovado por Alex em 20/12/2026).
// Etapas visíveis: visitante -> curioso -> aspirante -> membro.
// Os níveis internos 3-6 nunca são gravados como rótulo exibido:
// são rotas de atitude, não etapas da pessoa.
const jornadaMembroSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  pessoaId: { type: String, default: null, index: true },
  userId: { type: String, required: true, index: true },
  etapa: {
    type: String,
    enum: ['visitante', 'curioso', 'aspirante', 'membro'],
    default: 'visitante'
  },
  apresentacao: {
    nick: { type: String, default: null },
    rank: { type: String, default: null },
    local: { type: String, default: null },
    quemTrouxe: { type: String, default: null },
    em: { type: Date, default: null }
  },
  // Participações em dias diferentes (YYYY-MM-DD America/Sao_Paulo).
  participacoes: {
    type: [{ dia: String, tipo: String, em: { type: Date, default: Date.now }, _id: false }],
    default: []
  },
  simboloAssumidoEm: { type: Date, default: null },
  dadosMinimosEm: { type: Date, default: null },
  missaoAvaliacao75: { type: Boolean, default: false },
  ultimoRetornoEm: { type: Date, default: null },
  toque48hEnviadoEm: { type: Date, default: null },
  codigoPareamento: { type: String, default: null, index: true },
  whatsappPareadoEm: { type: Date, default: null },
  historico: {
    type: [{ de: String, para: String, em: { type: Date, default: Date.now }, _id: false }],
    default: []
  }
}, { timestamps: true });

jornadaMembroSchema.index({ guildId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.models.JornadaMembro
  || mongoose.model('JornadaMembro', jornadaMembroSchema);
