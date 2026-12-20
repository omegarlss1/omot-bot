// Página do ÁLBUM DE FIGURINHAS do Mural de Conquistas (visual aprovado
// por Alex em 20/12/2026, estilo álbum da Copa): categoria vira página,
// conquista acesa é figurinha colada com arte própria, apagada é o espaço
// vazio com "conquista não feita", repetível mostra xN e rara brilha
// dourado. A página é montada por código (SVG -> Sharp -> JPEG); todo o
// texto é exato, nunca gerado por IA na montagem.
//
// Artes: assets/conquistas/<id>.jpg.b64 (base64, mesmo padrão dos áudios
// da voz, porque a publicação só aceita texto). Trocar/adicionar arte de
// uma conquista = soltar o .b64 com o id dela; sem asset, entra a cena
// placeholder no clima da categoria até a leva de arte chegar.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { CONQUISTAS, CATEGORIAS, conquistasDaCategoria } = require('./catalogo');

const PASTA_ARTES = path.join(__dirname, '..', '..', '..', 'assets', 'conquistas');
const LARGURA = 1080;
const CACHE_MAX = 24;
const cachePaginas = new Map(); // chave -> Buffer JPEG (LRU simples)
const cacheArtes = new Map(); // id -> data URI | null

// Clima visual por categoria (placeholder até a arte própria chegar):
// [céu topo, céu base, neon]
const CLIMAS = {
  1: ['#1b2a6b', '#7a2e5e', '#7fd4ff'], 2: ['#2a1b5e', '#5e2e7a', '#ffb3e2'],
  3: ['#0b3b5e', '#1b7a6b', '#a8ff7f'], 4: ['#123a6b', '#2e5e7a', '#7fd4ff'],
  5: ['#1b1b4b', '#3b2e7a', '#c3b3ff'], 6: ['#4b1b3b', '#7a2e3b', '#ffd77f'],
  7: ['#0b2e4b', '#1b5e7a', '#7fffe2'], 8: ['#1b4b2e', '#5e7a2e', '#d4ff7f'],
  9: ['#3b0b4b', '#7a1b5e', '#ff7fd4'], 10: ['#0b1b4b', '#2e3b8b', '#7fb3ff'],
  11: ['#10101e', '#3b3b5e', '#ff7fa8'], 12: ['#4b0b1b', '#8b2e3b', '#ffb37f'],
  13: ['#2e1b4b', '#6b2e8b', '#e2b3ff'], 14: ['#0b3b3b', '#1b7a5e', '#7fffd4'],
  15: ['#1b2e1b', '#4b6b2e', '#ffe27f'], 16: ['#2e2e4b', '#5e5e8b', '#b3c3ff'],
  17: ['#3b2e0b', '#7a5e1b', '#ffd77f'], 18: ['#0b2e3b', '#1b6b7a', '#7fe2ff'],
  19: ['#4b2e0b', '#8b5e1b', '#ffcf7f'], 20: ['#1b1b3b', '#4b2e6b', '#f5d76e']
};

function escaparXml(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Rara = degrau alto da escada (limiar >= 3) ou fecho de categoria:
// ganha borda/brilho dourado de figurinha especial.
function ehRara(def, totalCategoria) {
  const posicao = conquistasDaCategoria(def.categoriaNumero).findIndex((c) => c.id === def.id);
  return Number(def.limiar) >= 3 || posicao === totalCategoria - 1;
}

function arteDaConquista(id) {
  if (cacheArtes.has(id)) return cacheArtes.get(id);
  let uri = null;
  try {
    const b64 = fs.readFileSync(path.join(PASTA_ARTES, `${id}.jpg.b64`), 'utf8').replace(/\s+/g, '');
    if (b64) uri = `data:image/jpeg;base64,${b64}`;
  } catch (_) { uri = null; }
  cacheArtes.set(id, uri);
  return uri;
}

function quebrarNome(nome, max = 16) {
  const quebrar = (limite) => {
    const palavras = String(nome).split(/\s+/);
    const linhas = [];
    let atual = '';
    for (const p of palavras) {
      if (atual && (atual + ' ' + p).length > limite) { linhas.push(atual); atual = p; }
      else atual = atual ? `${atual} ${p}` : p;
    }
    if (atual) linhas.push(atual);
    return linhas;
  };
  // Nome longo nunca é cortado: primeiro tenta caber em 3 linhas com
  // linhas um pouco mais largas; se ainda passar, devolve todas as
  // linhas e a figurinha reduz a fonte/área da arte para acomodar.
  const linhas = quebrar(max);
  return linhas.length > 3 ? quebrar(19) : linhas;
}

function cenaPlaceholder(def, x, y, w, h) {
  const [topo, base, neon] = CLIMAS[def.categoriaNumero] || CLIMAS[1];
  const cx = x + w / 2;
  const colunas = [0.18, 0.34, 0.5, 0.66, 0.82]
    .map((f) => `<rect x="${x + w * f - 5}" y="${y + h * 0.62}" width="10" height="${h * 0.26}" fill="#e8dcc0" opacity="0.9"/>`)
    .join('');
  return `
    <defs><linearGradient id="ceu${def.numero}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${topo}"/><stop offset="1" stop-color="${base}"/>
    </linearGradient></defs>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#ceu${def.numero})"/>
    <circle cx="${cx}" cy="${y + h * 0.3}" r="${w * 0.24}" fill="${neon}" opacity="0.25"/>
    <circle cx="${cx}" cy="${y + h * 0.3}" r="${w * 0.15}" fill="#f4f8ff" stroke="${neon}" stroke-width="3"/>
    <text x="${cx}" y="${y + h * 0.3 + 12}" font-family="Georgia,serif" font-size="34" fill="#2a2a5e" text-anchor="middle">Ω</text>
    <rect x="${x + 10}" y="${y + h * 0.56}" width="${w - 20}" height="9" fill="#e8dcc0"/>
    ${colunas}
    <rect x="${x + 10}" y="${y + h * 0.88}" width="${w - 20}" height="8" fill="#d4af37"/>`;
}

function figurinha(def, registro, x, y, w, h, totalCategoria) {
  const numero = String(def.numero).padStart(2, '0');
  const linhas = quebrarNome(def.nome);
  const fonteNome = linhas.length >= 5 ? 13
    : linhas.length === 4 ? 14
    : linhas.length === 3 ? 16
    : (linhas.some((l) => l.length > 14) ? 19 : 22);
  const alturaLinha = fonteNome + 3;
  // Ancora pela última linha, sempre dentro da figurinha: nome de
  // 3+ linhas cresce para cima, nunca vaza pela borda de baixo.
  const ultimaLinhaY = registro ? y + h - 18 : y + h - 24;
  const nomeBaseY = ultimaLinhaY - (linhas.length - 1) * alturaLinha;
  const nomeSvg = linhas.map((l, i) =>
    `<text x="${x + w / 2}" y="${nomeBaseY + i * alturaLinha}" font-family="Verdana,sans-serif" font-weight="bold" font-size="${fonteNome}" fill="${registro ? '#f5eeda' : '#8b93b8'}" text-anchor="middle">${escaparXml(l.toUpperCase())}</text>`
  ).join('');

  if (!registro) {
    return `
    <g>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="#14142e" fill-opacity="0.55" stroke="#6b74a8" stroke-width="2" stroke-dasharray="7 6"/>
      <text x="${x + w / 2}" y="${y + h * 0.42}" font-family="Georgia,serif" font-size="86" fill="#565f8f" fill-opacity="0.55" text-anchor="middle">Ω</text>
      <text x="${x + w / 2}" y="${y + h * 0.58}" font-family="Georgia,serif" font-style="italic" font-size="19" fill="#9aa3c8" text-anchor="middle">conquista não feita</text>
      <circle cx="${x + 30}" cy="${y + 30}" r="21" fill="none" stroke="#6b74a8" stroke-width="2"/>
      <text x="${x + 30}" y="${y + 37}" font-family="Verdana,sans-serif" font-weight="bold" font-size="17" fill="#9aa3c8" text-anchor="middle">${numero}</text>
      ${nomeSvg}
    </g>`;
  }

  const rara = ehRara(def, totalCategoria);
  const arte = arteDaConquista(def.id);
  // Nome de 4+ linhas ganha caixa maior e a arte encolhe um pouco,
  // em vez de o texto invadir a cena ou vazar da figurinha.
  const alturaCaixaNome = Math.max(73, linhas.length * alturaLinha + 12);
  const cenaH = h - 23 - alturaCaixaNome;
  const clipId = `clip${def.numero}`;
  const cena = arte
    ? `<image href="${arte}" x="${x + 9}" y="${y + 9}" width="${w - 18}" height="${cenaH}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"/>`
    : `<g clip-path="url(#${clipId})">${cenaPlaceholder(def, x + 9, y + 9, w - 18, cenaH)}</g>`;
  const estrelas = linhas.length >= 3 ? '' : '★'.repeat(Math.min(5, Math.max(1, Number(def.limiar) || 1)));
  // Selo de repetidas: pill dourado padronizado no canto inferior
  // direito da arte, logo acima da caixa do nome — nunca cobre nome
  // nem o selo numerado. Repetível acesa sempre mostra o total
  // (x1, x2, x12), para ficar claro onde o número mora.
  const totalRepetidas = Number(registro.contador) || 1;
  const textoSelo = `x${totalRepetidas}`;
  const larguraSelo = 34 + textoSelo.length * 13;
  const repetida = def.repetivel
    ? `<g><rect x="${x + w - 16 - larguraSelo}" y="${y + cenaH - 30}" width="${larguraSelo}" height="34" rx="17" fill="#b8860b" stroke="#ffe9a8" stroke-width="2"/>
       <text x="${x + w - 16 - larguraSelo / 2}" y="${y + cenaH - 7}" font-family="Verdana,sans-serif" font-weight="bold" font-size="19" fill="#fff8e0" text-anchor="middle">${textoSelo}</text></g>`
    : '';
  const brilho = rara
    ? `<rect x="${x + 3}" y="${y + 3}" width="${w - 6}" height="${h - 6}" rx="15" fill="none" stroke="url(#ouro)" stroke-width="5"/>
       <text x="${x + 14}" y="${y + cenaH - 4}" font-size="26" fill="#ffe9a8">✦</text>
       <text x="${x + 12}" y="${y + 66}" font-size="20" fill="#ffe9a8">✦</text>`
    : '';

  return `
  <g>
    <defs><clipPath id="${clipId}"><rect x="${x + 9}" y="${y + 9}" width="${w - 18}" height="${cenaH}" rx="10"/></clipPath></defs>
    <rect x="${x + 5}" y="${y + 7}" width="${w}" height="${h}" rx="16" fill="#000000" fill-opacity="0.45"/>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="#faf8f0"/>
    ${cena}
    <rect x="${x + 9}" y="${y + cenaH + 14}" width="${w - 18}" height="${h - cenaH - 23}" rx="8" fill="#14142e"/>
    <text x="${x + w / 2}" y="${y + h - 82 + 18}" font-size="15" fill="#d4af37" text-anchor="middle">${estrelas}</text>
    ${nomeSvg}
    <circle cx="${x + 30}" cy="${y + 30}" r="22" fill="#b8860b" stroke="#ffe9a8" stroke-width="2"/>
    <text x="${x + 30}" y="${y + 38}" font-family="Verdana,sans-serif" font-weight="bold" font-size="17" fill="#fff8e0" text-anchor="middle">${numero}</text>
    ${repetida}${brilho}
  </g>`;
}

// Quebra texto corrido em linhas de até `limite` caracteres (resumo).
function quebrarTexto(texto, limite = 92) {
  const linhas = [];
  let atual = '';
  for (const p of String(texto).split(/\s+/)) {
    if (atual && (atual + ' ' + p).length > limite) { linhas.push(atual); atual = p; }
    else atual = atual ? `${atual} ${p}` : p;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

// Faixa de resumo no rodapé da página: conquista tocada mostra nome,
// resumo legível e, se repetível, o total xN — dentro da própria
// imagem, sem depender de campo de embed escondido embaixo dela.
function faixaResumo(def, registro, y) {
  const status = registro
    ? (def.repetivel ? `★ acesa · x${Number(registro.contador) || 1} no total` : '★ acesa')
    : 'conquista não feita ainda';
  const linhas = quebrarTexto(def.resumo).slice(0, 2);
  return `
  <g>
    <rect x="44" y="${y}" width="${LARGURA - 88}" height="104" rx="14" fill="#14142e" fill-opacity="0.85" stroke="#d4af37" stroke-width="2"/>
    <text x="68" y="${y + 36}" font-family="Verdana,sans-serif" font-weight="bold" font-size="24" fill="#f5d76e">${escaparXml(def.nome)}</text>
    <text x="${LARGURA - 68}" y="${y + 36}" font-family="Verdana,sans-serif" font-size="19" fill="#c3c9e8" text-anchor="end">${status}</text>
    ${linhas.map((l, i) => `<text x="68" y="${y + 66 + i * 26}" font-family="Verdana,sans-serif" font-size="20" fill="#f5eeda">${escaparXml(l)}</text>`).join('')}
  </g>`;
}

function montarSvgPagina({ nick, registros, categoriaNumero = 1, conquistaId = null }) {
  const categoria = CATEGORIAS.find((c) => c.numero === Number(categoriaNumero)) || CATEGORIAS[0];
  const daCategoria = conquistasDaCategoria(categoria.numero);
  const acesasTotal = CONQUISTAS.filter((c) => registros.has(c.id)).length;
  const acesasPagina = daCategoria.filter((c) => registros.has(c.id)).length;

  const cols = 4;
  const cardW = 240; const cardH = 332; const gap = 18;
  const margem = (LARGURA - (cols * cardW + (cols - 1) * gap)) / 2;
  const topo = 216;
  const linhasGrade = Math.ceil(daCategoria.length / cols);
  const selecionada = conquistaId
    ? daCategoria.find((c) => c.id === conquistaId) || null : null;
  const alturaResumo = selecionada ? 118 : 0;
  const altura = topo + linhasGrade * cardH + (linhasGrade - 1) * gap + 44 + alturaResumo;

  const cards = daCategoria.map((def, i) => {
    const linha = Math.floor(i / cols);
    const naLinha = Math.min(cols, daCategoria.length - linha * cols);
    const inicioLinha = (LARGURA - (naLinha * cardW + (naLinha - 1) * gap)) / 2;
    const x = inicioLinha + (i % cols) * (cardW + gap);
    const y = topo + linha * (cardH + gap);
    return figurinha(def, registros.get(def.id), x, y, cardW, cardH, daCategoria.length);
  }).join('');

  // Moldura de meandro simplificada: dupla linha dourada + cantos Ω.
  const pct = Math.round((acesasTotal / CONQUISTAS.length) * 100);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${LARGURA}" height="${altura}" viewBox="0 0 ${LARGURA} ${altura}">
  <defs>
    <linearGradient id="fundo" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#101736"/><stop offset="1" stop-color="#1d1440"/>
    </linearGradient>
    <linearGradient id="ouro" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f5d76e"/><stop offset="0.5" stop-color="#fff3c4"/><stop offset="1" stop-color="#b8860b"/>
    </linearGradient>
  </defs>
  <rect width="${LARGURA}" height="${altura}" fill="url(#fundo)"/>
  <rect x="14" y="14" width="${LARGURA - 28}" height="${altura - 28}" fill="none" stroke="#d4af37" stroke-width="3"/>
  <rect x="24" y="24" width="${LARGURA - 48}" height="${altura - 48}" fill="none" stroke="#d4af37" stroke-width="1" stroke-dasharray="10 6" opacity="0.7"/>
  <text x="${LARGURA / 2}" y="82" font-family="Georgia,serif" font-weight="bold" font-size="52" fill="url(#ouro)" text-anchor="middle">Ω ÔMEGA</text>
  <text x="${LARGURA / 2}" y="122" font-family="Verdana,sans-serif" font-weight="bold" font-size="25" fill="#f5eeda" text-anchor="middle">ÁLBUM DE CONQUISTAS • ${escaparXml(String(nick || 'Jogador').toUpperCase())}</text>
  <text x="${LARGURA / 2}" y="156" font-family="Verdana,sans-serif" font-size="21" fill="#c3c9e8" text-anchor="middle">Página ${categoria.numero} — ${escaparXml(categoria.nome)} • ${acesasPagina} de ${daCategoria.length} nesta página • ${acesasTotal}/${CONQUISTAS.length} no álbum (${pct}%)</text>
  <rect x="290" y="176" width="500" height="12" rx="6" fill="#ffffff" fill-opacity="0.16"/>
  <rect x="290" y="176" width="${Math.max(12, 500 * acesasTotal / CONQUISTAS.length)}" height="12" rx="6" fill="url(#ouro)"/>
  ${cards}
  ${selecionada ? faixaResumo(selecionada, registros.get(selecionada.id), altura - alturaResumo - 30) : ''}
</svg>`;
}

function chavePagina({ nick, registros, categoriaNumero, conquistaId = null }) {
  const estado = [...registros.entries()]
    .map(([id, r]) => `${id}:${Number(r?.contador) || 1}`).sort().join(',');
  return crypto.createHash('sha256')
    .update(`${nick}|${categoriaNumero}|${conquistaId || ''}|${estado}`).digest('hex');
}

// Monta (ou reaproveita do cache) o JPEG da página. Nunca lança para a
// interação: quem chama trata null como fallback textual.
async function montarPaginaAlbum({ nick, registros, categoriaNumero = 1, conquistaId = null }) {
  const chave = chavePagina({ nick, registros, categoriaNumero, conquistaId });
  if (cachePaginas.has(chave)) {
    const buffer = cachePaginas.get(chave);
    cachePaginas.delete(chave);
    cachePaginas.set(chave, buffer); // LRU: marca como recente
    return { buffer, chave, doCache: true };
  }
  const svg = montarSvgPagina({ nick, registros, categoriaNumero, conquistaId });
  const buffer = await sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
  cachePaginas.set(chave, buffer);
  while (cachePaginas.size > CACHE_MAX) {
    cachePaginas.delete(cachePaginas.keys().next().value);
  }
  return { buffer, chave, doCache: false };
}

module.exports = {
  montarPaginaAlbum,
  montarSvgPagina,
  chavePagina,
  ehRara,
  arteDaConquista,
  _cachePaginas: cachePaginas
};
