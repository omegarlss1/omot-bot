const mongoose = require('mongoose');

// Limitação de participação oficial (desenho V1 aprovado por Alex em
// 20/12/2026): pausa sem exposição — sem campeonato oficial, sem
// destaque, progressão congelada (frente Níveis). Não remove do grupo
// geral, não anuncia em canal nenhum, não tira nível/selo/história.
//
// Aplicada e desbloqueada pela direção no lançamento (comando
// /denuncias). Caminho de volta: cumprir o prazo + 1 ação restaurativa
// registrada; o desbloqueio fica registrado aqui. Defesa por texto em
// até 7 dias, lida pela direção sem nenhum dado de denunciante.
const limitacaoParticipacaoSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  pessoaId: { type: String, default: null, index: true },
  userId: { type: String, required: true, index: true },
  categoria: { type: String, required: true },
  severidade: { type: String, enum: ['leve', 'media', 'grave'], required: true },
  inicioEm: { type: Date, default: Date.now },
  fimEm: { type: Date, required: true },
  prazoDias: { type: Number, required: true },
  reincidencia: { type: Boolean, default: false },
  status: { type: String, enum: ['ativa', 'encerrada'], default: 'ativa', index: true },
  aplicadaPor: { type: String, default: null },
  dmEnviada: { type: Boolean, default: false },
  defesaTexto: { type: String, default: null, maxlength: 1000 },
  defesaEm: { type: Date, default: null },
  defesaPrazoEm: { type: Date, required: true },
  restaurativa: {
    descricao: { type: String, default: null },
    em: { type: Date, default: null },
    registradaPor: { type: String, default: null }
  },
  desbloqueio: {
    em: { type: Date, default: null },
    por: { type: String, default: null },
    motivo: { type: String, default: null }
  }
}, { timestamps: true });

// Uma limitação ativa por pessoa.
limitacaoParticipacaoSchema.index(
  { guildId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { status: 'ativa' } }
);

module.exports = mongoose.models.LimitacaoParticipacao
  || mongoose.model('LimitacaoParticipacao', limitacaoParticipacaoSchema);
