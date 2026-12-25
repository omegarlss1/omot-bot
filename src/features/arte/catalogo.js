// Galeria da arte de membro: 32 artes aprovadas por Alex (25/12/2026),
// escolha livre de qualquer membro 8+, SEM escada/bloqueio por nível.
// Templates recortados do catálogo aprovado (grade 8x4) em
// assets/arte-membro/arte-NN.jpg.b64. Categorias = fileiras do catálogo.
const CATEGORIAS = [
  { id: 'classicos', nome: 'Clássicos do Olimpo', emoji: '🏛️' },
  { id: 'dourados', nome: 'Dourados & Mármore', emoji: '👑' },
  { id: 'natureza', nome: 'Natureza & Cores', emoji: '🌿' },
  { id: 'dark-gelo', nome: 'Dark & Gelo', emoji: '❄️' }
];
const NOMES = [
  'Pedra Clara','Roxo Neon','Mármore Egeu','Bronze Pôr do Sol','Vermelho Forja','Violeta Profundo','Turquesa Mar','Azul Elétrico',
  'Âmbar Crepúsculo','Ouro do Olimpo','Mármore Branco','Colunata Azul','Gelo Neon','Mármore Claro','Roxo Relâmpago','Costa Egeia',
  'Crepúsculo Violeta','Templo Verde','Campo de Oliveiras','Selva Esmeralda','Ouro Antigo','Bronze Real','Rosa Aurora','Preto & Ouro',
  'Azul Tempestade','Carvão Branco','Violeta Neon','Rosa Neon','Gelo Profundo','Glaciar Cristal','Templo de Gelo','Aurora Boreal'
];
const ARTES = NOMES.map((nome, i) => ({
  id: `arte-${String(i + 1).padStart(2, '0')}`,
  numero: i + 1,
  nome,
  categoria: CATEGORIAS[Math.floor(i / 8)].id,
  arquivo: `arte-${String(i + 1).padStart(2, '0')}.jpg.b64`
}));
function artePorId(id) { return ARTES.find((a) => a.id === id) || null; }
function artesDaCategoria(catId) { return ARTES.filter((a) => a.categoria === catId); }
// Navegação circular dentro da categoria (anterior/próxima).
function vizinha(id, delta) {
  const atual = artePorId(id) || ARTES[0];
  const lista = artesDaCategoria(atual.categoria);
  const idx = lista.findIndex((a) => a.id === atual.id);
  return lista[(idx + delta + lista.length) % lista.length];
}
module.exports = { CATEGORIAS, ARTES, artePorId, artesDaCategoria, vizinha };
