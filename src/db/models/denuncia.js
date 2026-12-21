const mongoose = require('mongoose');

// Denúncia anônima (desenho V1 aprovado por Alex em 20/12/2026).
//
// ANONIMATO: quem denuncia NUNCA é gravado em claro. Só existe
// `denuncianteHash` (HMAC com segredo de ambiente) — serve para contar
// pessoas diferentes e travar 1 denúncia ativa por par, sem permitir
// voltar à identidade. Nenhuma tela mostra esse hash, nem à direção:
// exibir o hash permitiria correlacionar denúncias da mesma pessoa.
// Sem segredo configurado, a denúncia fica desligada (nunca gravar ID puro).
//
// `origem` é o ponto de extensão do pareamento: hoje só 'discord';
// quem é só WhatsApp entra depois com a mesma mecânica de hash, sem
// travar o lançamento nem tratar só-Discord como decisão final.
const denunciaSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  origem: { type: String, default: 'discord' },
  denuncianteHash: { type: String, required: true, index: true },
  // Alvo: nick como digitado + userId quando resolvido (perfil/servidor).
  // alvoChave agrupa a contagem mesmo sem resolução ('nick:...').
  alvoNick: { type: String, required: true },
  alvoUserId: { type: String, default: null, index: true },
  alvoChave: { type: String, required: true, index: true },
  categoria: { type: String, required: true },
  severidade: { type: String, enum: ['leve', 'media', 'grave'], required: true },
  texto: { type: String, required: true, maxlength: 1000 },
  textoHash: { type: String, required: true, index: true },
  riscoAgora: { type: Boolean, default: false },
  status: { type: String, enum: ['ativa', 'arquivada'], default: 'ativa', index: true },
  // Alerta à direção: se o canal privado não estiver configurado, fica
  // pendente aqui (nunca postar em lugar errado) e a direção confere
  // pela lista do /denuncias.
  alertaEnviadoEm: { type: Date, default: null },
  alertaPendente: { type: Boolean, default: false }
}, { timestamps: true });

// 1 denúncia ativa por par (denunciante x alvo) — trava no banco além
// da checagem no serviço.
denunciaSchema.index(
  { guildId: 1, denuncianteHash: 1, alvoChave: 1 },
  { unique: true, partialFilterExpression: { status: 'ativa' } }
);

module.exports = mongoose.models.Denuncia
  || mongoose.model('Denuncia', denunciaSchema);
