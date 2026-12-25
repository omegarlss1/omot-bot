// Render da arte de membro em camadas (Sharp): template aprovado +
// foto encaixada no quadrado + textos por código (setas idade/país/
// estado, nick, rank/modalidade/modo, nicks secundários, clã).
// Sem idade: a seta da idade é escondida por clone do fundo acima dela
// e país/estado sobem rebalanceados — nunca folha sem-idade reprovada.
// Limite honesto do Discord: não há arrastar livre na plataforma; o
// ajuste é por botões de zoom/posição com prévia regenerada a cada toque.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { artePorId } = require('./catalogo');

const TAM = 1080;
// Coordenadas normalizadas medidas na referência de setas aprovada.
const FOTO = { x: 0.132, y: 0.082, w: 0.368, h: 0.549 };
const SETAS = { x: 0.545, w: 0.20, centrosY: [0.238, 0.325, 0.412], h: 0.075 };
const cache = new Map();

function templateBuffer(arteId) {
  const arte = artePorId(arteId) || artePorId('arte-01');
  if (!cache.has(arte.id)) {
    const b64 = fs.readFileSync(path.join(__dirname, '../../../assets/arte-membro', arte.arquivo), 'utf8');
    cache.set(arte.id, Buffer.from(b64, 'base64'));
  }
  return cache.get(arte.id);
}

const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
function fonte(texto, larguraPx, base) {
  const n = Math.max(String(texto || '').length, 1);
  return Math.max(18, Math.min(base, Math.floor(larguraPx / (n * 0.58))));
}
function texto(x, y, conteudo, largura, base, ancora = 'middle') {
  if (!conteudo) return '';
  return `<text x="${x}" y="${y}" text-anchor="${ancora}" font-family="DejaVu Sans, Arial, sans-serif" font-weight="bold" font-size="${fonte(conteudo, largura, base)}" fill="#ffffff" stroke="rgba(0,0,0,0.65)" stroke-width="3" paint-order="stroke">${esc(conteudo)}</text>`;
}

// Ajuste de foto: zoom 1–3, posição x/y -1..1 (0 = centro).
function normalizarAjuste(a = {}) {
  const clamp = (v, min, max, padrao) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao;
  };
  return { zoom: clamp(a.zoom, 1, 3, 1), x: clamp(a.x, -1, 1, 0), y: clamp(a.y, -1, 1, 0) };
}

async function fotoEncaixada(fotoBuffer, ajuste) {
  const w = Math.round(FOTO.w * TAM); const h = Math.round(FOTO.h * TAM);
  const meta = await sharp(fotoBuffer).metadata();
  const escala = Math.max(w / meta.width, h / meta.height) * ajuste.zoom;
  const rw = Math.max(w, Math.round(meta.width * escala));
  const rh = Math.max(h, Math.round(meta.height * escala));
  const redimensionada = await sharp(fotoBuffer).resize(rw, rh).toBuffer();
  const left = Math.round(((rw - w) / 2) * (1 + ajuste.x));
  const top = Math.round(((rh - h) / 2) * (1 + ajuste.y));
  return sharp(redimensionada).extract({ left, top, width: w, height: h }).jpeg({ quality: 88 }).toBuffer();
}

// Esconde a seta da idade clonando (espelhado + borrado) o fundo logo
// acima dela; país/estado depois sobem para os dois primeiros centros.
async function esconderSetaIdade(base) {
  const x = Math.round(0.505 * TAM); const w = Math.round(0.27 * TAM);
  const ySeta = Math.round((SETAS.centrosY[0] - SETAS.h / 2 - 0.012) * TAM);
  const h = Math.round((SETAS.h + 0.024) * TAM);
  const fonteY = Math.max(0, ySeta - h);
  const bruto = await sharp(base)
    .extract({ left: x, top: fonteY, width: w, height: h })
    .flop().blur(18).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const dados = bruto.data;
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
    const borda = Math.min(xx, w - xx, yy, h - yy, 28) / 28;
    dados[(yy * w + xx) * 4 + 3] = Math.round(255 * borda);
  }
  const remendo = await sharp(dados, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
  return sharp(base).composite([{ input: remendo, left: x, top: ySeta }]).jpeg({ quality: 90 }).toBuffer();
}

async function montarArte({ arteId, perfil = {}, respostas = {}, fotoBuffer = null }) {
  const r = respostas || {};
  let base = await sharp(templateBuffer(arteId)).resize(TAM, TAM).jpeg({ quality: 90 }).toBuffer();
  const semIdade = !(r.exibirIdade && r.idadeNaArte);
  if (semIdade) base = await esconderSetaIdade(base);

  const camadas = [];
  if (fotoBuffer) {
    camadas.push({
      input: await fotoEncaixada(fotoBuffer, normalizarAjuste(r.fotoAjuste)),
      left: Math.round(FOTO.x * TAM), top: Math.round(FOTO.y * TAM)
    });
  }
  const setas = semIdade
    ? [perfil.pais, perfil.estado]
    : [`${r.idadeNaArte} anos`, perfil.pais, perfil.estado];
  // Sem idade: país/estado ocupam as duas setas restantes, rebalanceados.
  const centros = semIdade ? [SETAS.centrosY[1], SETAS.centrosY[2]] : SETAS.centrosY;
  const nicks = (perfil.nicks_secundarios || []).slice(0, 3);
  const svg = `<svg width="${TAM}" height="${TAM}" xmlns="http://www.w3.org/2000/svg">
    ${setas.map((s, i) => texto((SETAS.x + SETAS.w / 2) * TAM, centros[i] * TAM + 14, s, SETAS.w * TAM, 40)).join('')}
    ${fotoBuffer ? '' : texto((FOTO.x + FOTO.w / 2) * TAM, 0.38 * TAM, `Ω ${perfil.nick_principal || 'Membro Ômega'}`, FOTO.w * TAM, 54)}
    ${texto(0.30 * TAM, 0.695 * TAM, perfil.nick_principal ? `Ω ${perfil.nick_principal}` : '', 0.42 * TAM, 44)}
    ${texto(0.115 * TAM, 0.955 * TAM, perfil.rankX2 || perfil.rankSideSwipe || '', 0.17 * TAM, 30)}
    ${texto(0.295 * TAM, 0.955 * TAM, perfil.modalidade || perfil.modo || '', 0.17 * TAM, 30)}
    ${texto(0.475 * TAM, 0.955 * TAM, perfil.modoFavorito || '', 0.17 * TAM, 30)}
    ${(nicks.length ? nicks : ['Nenhum']).map((n, i) => texto(0.80 * TAM, (0.825 + i * 0.042) * TAM, n, 0.30 * TAM, 28)).join('')}
    ${texto(0.80 * TAM, 0.965 * TAM, perfil.claAtual || 'Sem clã', 0.30 * TAM, 30)}
  </svg>`;
  camadas.push({ input: Buffer.from(svg), left: 0, top: 0 });
  return sharp(base).composite(camadas).jpeg({ quality: 88 }).toBuffer();
}

// Miniatura da galeria: template puro, sem dados do membro.
async function miniatura(arteId) {
  return sharp(templateBuffer(arteId)).resize(540, 540).jpeg({ quality: 82 }).toBuffer();
}

module.exports = { montarArte, miniatura, normalizarAjuste, fotoEncaixada, FOTO, SETAS };
