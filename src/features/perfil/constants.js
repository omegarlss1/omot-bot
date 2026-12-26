const { TextInputStyle } = require('discord.js');

const CATEGORIAS_META = {
  inteligencia_leitura: { emoji: '🧠', label: 'Inteligência e leitura de jogo' },
  conhecimento_evolucao: { emoji: '📚', label: 'Conhecimento e evolução' },
  controle_mecanica: { emoji: '⚙', label: 'Controle e mecânica' },
  ataque: { emoji: '⚔', label: 'Ataque' },
  defesa: { emoji: '🛡', label: 'Defesa' },
  equipe: { emoji: '🤝', label: 'Jogo em equipe' },
  criatividade: { emoji: '🎨', label: 'Criatividade e personalidade' },
  regularidade: { emoji: '📈', label: 'Regularidade e desempenho' }
};

const VALORES_INPUT_PERMITIDOS = ['Touch', 'Controle', 'Híbrido'];
const VALORES_PLATAFORMA_PERMITIDAS = ['Android', 'iOS'];
const VALORES_RANK_PERMITIDOS = ['Bronze', 'Prata', 'Ouro', 'Platina', 'Diamante', 'Champion', 'Grand Champion'];
const OBRIGATORIOS = ['input', 'rank_x1', 'rank_x2'];
// Ômega Champion não existe no jogo: só a staff define no seletor de conferência.
const VALORES_RANK_STAFF = [...VALORES_RANK_PERMITIDOS, 'Ômega Champion'];
const TITULOS_ETAPAS_PERFIL = [
  '1. Nome / Mês-Ano / Estado / País',
  '2. Rank x1 / Rank x2 / Controle',
  '3. Nick / Bio / Especificar controle',
  '4. Clã atual / Clãs anteriores',
  '5. Prints de comprovação de rank'
];
const NICK_PATTERN = /^[^\p{C}\r\n]+$/u;

const FICHA_MODAL_STEPS = [
  [
    { id: 'nome_comum_input', label: 'Nome', style: TextInputStyle.Short, required: false },
    { id: 'mes_ano_nascimento_input', label: 'Mês/Ano de nascimento (MM/AAAA)', style: TextInputStyle.Short, required: false, placeholder: 'MM/AAAA — sem o dia' },
    { id: 'estado_input', label: 'Estado', style: TextInputStyle.Short, required: false },
    { id: 'pais_input', label: 'País', style: TextInputStyle.Short, required: false }
  ],
  // Etapa 2 é tela de selects (Rank x1, Rank x2, Controle) com botão
  // Confirmar — sem campos de modal. Correção Alex 26/12/2026.
  [],
  [
    { id: 'nick_principal_input', label: 'Nick principal', style: TextInputStyle.Short, required: true, placeholder: 'Ex: Omotzin' },
    { id: 'bio_input', label: 'Bio — sem telefone/endereço', style: TextInputStyle.Paragraph, required: false },
    { id: 'controle_tipo_input', label: 'Especificar controle', style: TextInputStyle.Short, required: false, placeholder: 'Ex: Touch 3 dedos, Teclado + Controle' }
  ],
  [
    { id: 'cla_atual_input', label: 'Clã atual', style: TextInputStyle.Short, required: false },
    { id: 'clas_anteriores_input', label: 'Clãs anteriores (separados por ,)', style: TextInputStyle.Short, required: false }
  ]
];

module.exports = {
  CATEGORIAS_META,
  VALORES_INPUT_PERMITIDOS,
  VALORES_PLATAFORMA_PERMITIDAS,
  VALORES_RANK_PERMITIDOS,
  VALORES_RANK_STAFF,
  TITULOS_ETAPAS_PERFIL,
  OBRIGATORIOS,
  NICK_PATTERN,
  FICHA_MODAL_STEPS
};

