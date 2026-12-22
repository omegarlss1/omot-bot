const mongoose = require('mongoose');
// Pessoa Ômega: chave primária do membro (aprovado 21/12/2026).
// pessoaId é interno, imutável e opaco — nunca exibido publicamente.
const pessoaOmegaSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  pessoaId: { type: String, required: true, unique: true, index: true },
  nomeExibicao: { type: String, default: null },
  status: { type: String, enum: ['ativa', 'historica', 'arquivada'], default: 'ativa', index: true },
  saidaEscolha: { type: String, default: null },
  saidaEscolhaEm: { type: Date, default: null },
  aliases: { type: [{ nome: String, fonte: String, periodo: String }], default: [] }
}, { timestamps: true });
module.exports = mongoose.models.PessoaOmega || mongoose.model('PessoaOmega', pessoaOmegaSchema);
