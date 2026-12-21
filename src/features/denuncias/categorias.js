// Categorias de denúncia em linguagem simples de membro (desenho V1
// aprovado por Alex em 20/12/2026). O texto descreve o comportamento e o
// efeito, nunca rotula a pessoa. Severidade alimenta limiar e prazo:
// grave 4 / média 6 / leve 8 pessoas diferentes em 90 dias.

const CATEGORIAS = [
  {
    id: 'provocacao-repetida',
    rotulo: 'Provocação repetida',
    descricao: 'Pediu para parar e a pessoa continuou',
    severidade: 'leve'
  },
  {
    id: 'se-coloca-acima',
    rotulo: 'Se coloca acima dos outros',
    descricao: 'Diminui, intimida ou usa popularidade, rank ou fama para se impor',
    severidade: 'leve'
  },
  {
    id: 'ofensa',
    rotulo: 'Ofensa ou humilhação',
    descricao: 'Ofendeu alguém no jogo, no duo ou nos grupos',
    severidade: 'media'
  },
  {
    id: 'anti-jogo',
    rotulo: 'Anti-jogo',
    descricao: 'Gol contra de propósito, ficou parado ou abandonou a partida',
    severidade: 'media'
  },
  {
    id: 'varias-contra-uma',
    rotulo: 'Várias pessoas contra uma',
    descricao: 'Um grupo pesando, zoando ou marcando a mesma pessoa repetidamente',
    severidade: 'media',
    revisaoRapida: true
  },
  {
    id: 'ameaca-perseguicao-dados',
    rotulo: 'Ameaça, perseguição ou exposição de dados',
    descricao: 'Ameaçou, perseguiu fora do jogo ou expôs dados de alguém',
    severidade: 'grave'
  },
  {
    id: 'preconceito',
    rotulo: 'Preconceito ou discriminação',
    descricao: 'Atacou alguém por quem a pessoa é',
    severidade: 'grave'
  },
  {
    id: 'retaliacao',
    rotulo: 'Perseguição por ter denunciado',
    descricao: 'Tentou descobrir ou punir quem fez uma denúncia',
    severidade: 'grave'
  }
];

const LIMIARES = { grave: 4, media: 6, leve: 8 };
const PRAZOS_DIAS = { leve: 7, media: 14, grave: 30 };
const JANELA_DIAS = 90;
const REINCIDENCIA_DIAS = 180;
const DEFESA_DIAS = 7;

function categoriaPorId(id) {
  return CATEGORIAS.find((c) => c.id === id) || null;
}

module.exports = {
  CATEGORIAS,
  LIMIARES,
  PRAZOS_DIAS,
  JANELA_DIAS,
  REINCIDENCIA_DIAS,
  DEFESA_DIAS,
  categoriaPorId
};
