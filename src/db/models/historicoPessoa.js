const mongoose = require('mongoose');
// Feito histórico importado (ex.: CopaFácil) ligado à Pessoa Ômega.
// chaveImportacao torna a importação idempotente.
const s = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  pessoaId: { type: String, required: true, index: true },
  fonte: { type: String, required: true },
  chaveImportacao: { type: String, required: true, unique: true },
  edicao: { type: String, default: null },
  dataEdicao: { type: String, default: null },
  colocacao: { type: Number, default: null },
  equipe: { type: String, default: null },
  estatisticas: { type: mongoose.Schema.Types.Mixed, default: {} }
}, { timestamps: true });
module.exports = mongoose.models.HistoricoPessoa || mongoose.model('HistoricoPessoa', s);
