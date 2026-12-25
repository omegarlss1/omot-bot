const mongoose = require('mongoose');

// Arte de membro em stand-by (aprovado por Alex em 25/12/2026).
// Rascunho salvo a cada resposta, sem expiração enquanto membro.
// Pausar nunca bloqueia nível/benefícios: a arte celebra, não tranca.
const ESTADOS_ARTE = [
  'aguardando-dados', 'aguardando-foto', 'aguardando-arte', 'aguardando-musica',
  'aguardando-aprovacao', 'aprovada-na-fila', 'publicada',
  'pausada', 'precisa-correcao'
];

const musicaSchema = new mongoose.Schema({
  nome: { type: String, default: null, maxlength: 120 },
  artista: { type: String, default: null, maxlength: 120 },
  trecho: { type: String, default: null, maxlength: 60 }
}, { _id: false });

const arteMembroSchema = new mongoose.Schema({
  guildId: { type: String, required: true },
  pessoaId: { type: String, default: null, index: true },
  userId: { type: String, required: true },
  estado: { type: String, enum: ESTADOS_ARTE, default: 'aguardando-dados', index: true },
  estadoAntesPausa: { type: String, enum: [...ESTADOS_ARTE, null], default: null },
  respostas: {
    // Consentimento separado de exibição; null = ainda não perguntado.
    exibirIdade: { type: Boolean, default: null },
    idadeNaArte: { type: Number, default: null },
    // 'foto' (consentida) | 'avatar' | 'sem-foto' | null (não escolheu)
    fotoEscolha: { type: String, enum: ['foto', 'avatar', 'sem-foto', null], default: null },
    fotoConsentimentoEm: { type: Date, default: null },
    // Galeria: arte escolhida livremente (32 aprovadas, sem escada).
    arteEscolhida: { type: String, default: null },
    // Foto enviada pelo membro (URL do anexo Discord) + enquadramento.
    fotoUrl: { type: String, default: null },
    fotoAguardandoAte: { type: Date, default: null },
    fotoAjuste: {
      zoom: { type: Number, default: 1 },
      x: { type: Number, default: 0 },
      y: { type: Number, default: 0 }
    },
    musica: { type: musicaSchema, default: () => ({}) },
    musicaAlternativa: { type: musicaSchema, default: () => ({}) },
    // Membro pode declarar que não quer música (publica sem / espera).
    semMusica: { type: Boolean, default: false }
  },
  previa: {
    versao: { type: Number, default: 0 },
    hashDados: { type: String, default: null },
    geradaEm: { type: Date, default: null },
    aprovadaEm: { type: Date, default: null },
    aprovadaVersao: { type: Number, default: null }
  },
  fila: {
    entrouEm: { type: Date, default: null }
  },
  // Instagram: foto com música não publica via API. Arte/legenda/música
  // ficam prontas aqui para publicação manual no app. Sem credenciais.
  instagram: {
    legenda: { type: String, default: null },
    musicaTexto: { type: String, default: null },
    prontaEm: { type: Date, default: null },
    publicadaEm: { type: Date, default: null },
    publicadaPor: { type: String, default: null }
  },
  correcaoMotivo: { type: String, default: null, maxlength: 300 },
  lembretes: {
    enviados: { type: Number, default: 0, max: 2 },
    ultimoEm: { type: Date, default: null }
  },
  ultimaRespostaEm: { type: Date, default: null }
}, { timestamps: true });

arteMembroSchema.index({ guildId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.models.ArteMembro || mongoose.model('ArteMembro', arteMembroSchema);
module.exports.ESTADOS_ARTE = ESTADOS_ARTE;
