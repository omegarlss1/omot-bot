const fs = require('fs');
const os = require('os');
const path = require('path');

// Catálogo de frases da voz oficial do Ômot (opção 16 grossinho, aprovada
// por Alex em 20/12/2026). Frases novas: gerar uma vez pela receita
// (voz-omot-receita.md), aprovar, salvar MP3 + OPUS aqui e registrar o id.
// Sem síntese em tempo real: o bot só toca arquivo em cache.
const FRASES = {
  cumprimento: {
    titulo: 'Cumprimento curto',
    mp3: 'cumprimento.mp3',
    opus: 'cumprimento.opus',
    duracaoSeg: 7.3
  },
  'dia-de-campeonato': {
    titulo: 'Dia de campeonato (54s)',
    mp3: 'dia-de-campeonato.mp3',
    opus: 'dia-de-campeonato.opus',
    duracaoSeg: 54.2
  }
};

const PASTA = path.join(__dirname, '..', '..', '..', 'assets', 'voz');

function listarFrases() {
  return Object.entries(FRASES).map(([id, frase]) => ({ id, ...frase }));
}

// Os áudios vão no repo em base64 (.b64) porque o caminho de publicação
// usado nos bastidores só aceita texto UTF-8; na primeira utilização o
// arquivo é materializado numa pasta temporária e reutilizado.
function materializar(nomeArquivo) {
  const direto = path.join(PASTA, nomeArquivo);
  if (fs.existsSync(direto)) return direto;
  const destino = path.join(os.tmpdir(), 'omot-voz', nomeArquivo);
  if (!fs.existsSync(destino)) {
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    const conteudo = fs.readFileSync(`${direto}.b64`, 'utf8');
    fs.writeFileSync(destino, Buffer.from(conteudo, 'base64'));
  }
  return destino;
}

function obterFrase(id) {
  const frase = FRASES[id];
  if (!frase) return null;
  return {
    id,
    ...frase,
    caminhoMp3: materializar(frase.mp3),
    caminhoOpus: materializar(frase.opus)
  };
}

module.exports = { FRASES, listarFrases, obterFrase };
