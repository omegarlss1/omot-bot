// Migração Pessoa Ômega na subida: idempotente, best-effort, só
// adiciona coleções/campos novos (reversível). Nunca posta nada.
const { migrarIdentidades } = require('./service');

const MODELOS_LEGADOS = [
  '../../db/models/perfilMembro',
  '../../db/models/avaliacaoPerfil',
  '../../db/models/conquistaMembro',
  '../../db/models/jornadaMembro',
  '../../db/models/limitacaoParticipacao',
  '../../db/models/contadorMembro'
];

function adaptador(Modelo) {
  return {
    async distinctPares() {
      const docs = await Modelo.find({}, { guildId: 1, userId: 1 }).lean();
      const vistos = new Map();
      for (const d of docs) vistos.set(`${d.guildId}:${d.userId}`, { guildId: d.guildId, userId: d.userId });
      return [...vistos.values()];
    },
    async carimbar({ guildId, userId, pessoaId }) {
      const r = await Modelo.updateMany(
        { guildId, userId, $or: [{ pessoaId: null }, { pessoaId: { $exists: false } }] },
        { $set: { pessoaId } }
      );
      return r.modifiedCount || 0;
    }
  };
}

async function executarMigracaoIdentidade() {
  const colecoes = MODELOS_LEGADOS.map((caminho) => adaptador(require(caminho)));
  const resultado = await migrarIdentidades({ colecoes });
  console.log('[identidade] migração Pessoa Ômega:', JSON.stringify(resultado));
  return resultado;
}

module.exports = { executarMigracaoIdentidade };
