const mongoose = require('mongoose');

// Auditoria das ações do organizador: quem fez, o quê e quando. Nunca
// guarda telefone nem texto livre longo — detalhes passam por sanitização
// em services/organizadorExtras.js antes de chegar aqui.
const auditoriaOrganizadorSchema = new mongoose.Schema({
  guildId: { type: String, default: null, index: true },
  campeonatoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campeonato', default: null, index: true },
  atorId: { type: String, required: true, index: true },
  acao: { type: String, required: true, index: true },
  alvoTipo: { type: String, default: null },
  alvoId: { type: String, default: null },
  detalhes: { type: String, default: null },
  criadoEm: { type: Date, default: Date.now, index: true }
}, { timestamps: false });

auditoriaOrganizadorSchema.index({ campeonatoId: 1, criadoEm: -1 });

module.exports = mongoose.models.AuditoriaOrganizador
  || mongoose.model('AuditoriaOrganizador', auditoriaOrganizadorSchema);
