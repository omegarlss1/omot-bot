// Arte de membro em stand-by (Alex, 25/12/2026): rascunho salvo a cada
// resposta, retomada sem recomeçar, no máximo dois lembretes gentis e
// depois stand-by silencioso. Pausar nunca bloqueia nível/benefícios.
const crypto = require('crypto');

const MAX_LEMBRETES = 2;
// 1º lembrete após 3 dias parado; 2º após mais 7. Depois, silêncio.
const LEMBRETE_DIAS = [3, 10];
const DIA_MS = 24 * 60 * 60 * 1000;

const ROTULOS_ESTADO = {
  'aguardando-dados': 'aguardando seus dados',
  'aguardando-foto': 'aguardando a foto (ou alternativa)',
  'aguardando-arte': 'escolhendo sua arte na galeria',
  'aguardando-musica': 'aguardando a música',
  'aguardando-aprovacao': 'aguardando sua aprovação da prévia',
  'aprovada-na-fila': 'aprovada, na fila de publicação',
  publicada: 'publicada',
  pausada: 'pausada por você',
  'precisa-correcao': 'precisa de correção'
};

function musicaPreenchida(m) {
  return Boolean(m?.nome?.trim() && m?.artista?.trim());
}

// Próxima pergunta pendente, na ordem dados -> foto -> música -> prévia.
function proximoPasso(rascunho) {
  const r = rascunho?.respostas || {};
  if (r.exibirIdade === null || r.exibirIdade === undefined) return 'dados';
  if (!r.fotoEscolha) return 'foto';
  if (!r.arteEscolhida) return 'galeria';
  if (!r.semMusica && !musicaPreenchida(r.musica)) return 'musica';
  return 'previa';
}

function estadoPeloPasso(passo) {
  return {
    dados: 'aguardando-dados',
    foto: 'aguardando-foto',
    galeria: 'aguardando-arte',
    musica: 'aguardando-musica',
    previa: 'aguardando-aprovacao'
  }[passo];
}

// Hash dos dados que aparecem na arte: mudou, prévia nova e aprovação
// nova — nunca publica versão diferente da aprovada.
function hashDadosArte(rascunho, perfil) {
  const r = rascunho?.respostas || {};
  const base = JSON.stringify({
    nick: perfil?.nick_principal || null,
    estado: perfil?.estado || null,
    pais: perfil?.pais || null,
    exibirIdade: r.exibirIdade ?? null,
    idadeNaArte: r.exibirIdade ? (r.idadeNaArte ?? null) : null,
    fotoEscolha: r.fotoEscolha || null,
    arteEscolhida: r.arteEscolhida || null,
    fotoAjuste: r.fotoAjuste || null,
    fotoUrl: r.fotoUrl || null,
    musica: r.semMusica ? null : (r.musica || null),
    musicaAlternativa: r.musicaAlternativa || null
  });
  return crypto.createHash('sha256').update(base).digest('hex').slice(0, 16);
}

// Aplica uma resposta e salva na hora (rascunho nunca se perde).
// Editar depois de aprovar invalida a aprovação e volta para a prévia.
function aplicarResposta(rascunho, patch, agora = new Date()) {
  // Campo a campo, nunca reatribuir `respostas` espalhado: num documento
  // Mongoose o spread perde o subobjeto fotoAjuste e o save quebra com
  // Cast to Object failed for value "undefined" (bug 25/12/2026 18h58,
  // botão de idade). Atribuir cada chave preserva os demais caminhos.
  if (!rascunho.respostas) rascunho.respostas = {};
  for (const [chave, valor] of Object.entries(patch || {})) {
    rascunho.respostas[chave] = valor;
  }
  rascunho.ultimaRespostaEm = agora;
  if (rascunho.estado === 'publicada') return rascunho;
  const estavaAprovada = rascunho.estado === 'aprovada-na-fila';
  if (estavaAprovada) {
    rascunho.previa = { ...(rascunho.previa || {}), aprovadaEm: null, aprovadaVersao: null };
    rascunho.fila = { entrouEm: null };
    rascunho.instagram = { legenda: null, musicaTexto: null, prontaEm: null, publicadaEm: null, publicadaPor: null };
  }
  if (rascunho.estado !== 'pausada') {
    rascunho.estado = estadoPeloPasso(proximoPasso(rascunho));
    rascunho.correcaoMotivo = null;
  }
  return rascunho;
}

function pausar(rascunho) {
  if (['publicada', 'pausada'].includes(rascunho.estado)) return rascunho;
  rascunho.estadoAntesPausa = rascunho.estado;
  rascunho.estado = 'pausada';
  return rascunho;
}

function retomar(rascunho) {
  if (rascunho.estado !== 'pausada') return rascunho;
  rascunho.estado = rascunho.estadoAntesPausa && rascunho.estadoAntesPausa !== 'pausada'
    ? rascunho.estadoAntesPausa
    : estadoPeloPasso(proximoPasso(rascunho));
  rascunho.estadoAntesPausa = null;
  return rascunho;
}

// Gera (ou regenera) a prévia versionada a partir dos dados atuais.
function gerarPrevia(rascunho, perfil, agora = new Date()) {
  const hash = hashDadosArte(rascunho, perfil);
  const previa = rascunho.previa || {};
  if (previa.hashDados !== hash) {
    rascunho.previa = {
      versao: (previa.versao || 0) + 1,
      hashDados: hash,
      geradaEm: agora,
      aprovadaEm: null,
      aprovadaVersao: null
    };
    if (rascunho.estado === 'aprovada-na-fila') {
      rascunho.estado = 'aguardando-aprovacao';
      rascunho.fila = { entrouEm: null };
    }
  }
  return rascunho.previa;
}

function legendaInstagram(rascunho, perfil) {
  const r = rascunho?.respostas || {};
  const nick = perfil?.nick_principal || 'Membro Ômega';
  const local = [perfil?.estado, perfil?.pais].filter(Boolean).join(' • ');
  const idade = r.exibirIdade && r.idadeNaArte ? ` • ${r.idadeNaArte} anos` : '';
  return [
    `Ω ${nick} agora é Membro Ômega`,
    `${local}${idade}`.trim(),
    '',
    'Bem-vindo à casa. 🏛️',
    '#Omega #RocketLeagueSideswipe'
  ].filter((l, i) => l || i === 2).join('\n');
}

function musicaTexto(r) {
  if (r?.semMusica || !musicaPreenchida(r?.musica)) return null;
  const m = r.musica;
  const alt = musicaPreenchida(r.musicaAlternativa)
    ? ` (alternativa: ${r.musicaAlternativa.nome} — ${r.musicaAlternativa.artista})`
    : '';
  return `${m.nome} — ${m.artista}${m.trecho ? ` [trecho: ${m.trecho}]` : ''}${alt}`;
}

// Aprovar a prévia atual coloca na fila e deixa o pacote do Instagram
// pronto para publicação manual no app (foto+música não vai via API).
function aprovarPrevia(rascunho, perfil, agora = new Date()) {
  if (proximoPasso(rascunho) !== 'previa') return { ok: false, motivo: 'incompleta' };
  gerarPrevia(rascunho, perfil, agora);
  rascunho.previa.aprovadaEm = agora;
  rascunho.previa.aprovadaVersao = rascunho.previa.versao;
  rascunho.estado = 'aprovada-na-fila';
  rascunho.fila = { entrouEm: agora };
  rascunho.instagram = {
    legenda: legendaInstagram(rascunho, perfil),
    musicaTexto: musicaTexto(rascunho.respostas),
    prontaEm: agora,
    publicadaEm: null,
    publicadaPor: null
  };
  return { ok: true, versao: rascunho.previa.versao };
}

function pedirCorrecao(rascunho, motivo) {
  rascunho.estado = 'precisa-correcao';
  rascunho.correcaoMotivo = String(motivo || '').slice(0, 300) || null;
  rascunho.previa = { ...(rascunho.previa || {}), aprovadaEm: null, aprovadaVersao: null };
  rascunho.fila = { entrouEm: null };
  return rascunho;
}

// Posição na fila espaçada (1 = próxima), só entre aprovadas.
function posicaoNaFila(rascunho, aprovadasOrdenadas) {
  if (rascunho?.estado !== 'aprovada-na-fila') return null;
  const idx = aprovadasOrdenadas.findIndex((a) => String(a.userId) === String(rascunho.userId));
  return idx >= 0 ? idx + 1 : null;
}

// Lembrete devido? No máximo dois, nunca pausada/publicada/aprovada.
function lembreteDevido(rascunho, agora = new Date()) {
  if (!rascunho || !String(rascunho.estado).startsWith('aguardando')) return false;
  const enviados = rascunho.lembretes?.enviados || 0;
  if (enviados >= MAX_LEMBRETES) return false;
  const base = rascunho.ultimaRespostaEm || rascunho.createdAt;
  if (!base) return false;
  return agora.getTime() - new Date(base).getTime() >= LEMBRETE_DIAS[enviados] * DIA_MS;
}

// Visão da organização: contagem por estado + fila, sem dado privado
// (sem foto, música, idade ou qualquer resposta do rascunho).
function visaoOrganizacao(rascunhos) {
  const contagem = {};
  for (const r of rascunhos) contagem[r.estado] = (contagem[r.estado] || 0) + 1;
  const fila = rascunhos
    .filter((r) => r.estado === 'aprovada-na-fila')
    .sort((a, b) => new Date(a.fila?.entrouEm || 0) - new Date(b.fila?.entrouEm || 0))
    .map((r, i) => ({
      posicao: i + 1,
      userId: r.userId,
      previaVersao: r.previa?.aprovadaVersao ?? null,
      instagramPronto: Boolean(r.instagram?.prontaEm),
      temMusica: Boolean(r.instagram?.musicaTexto)
    }));
  return { contagem, fila };
}

module.exports = {
  MAX_LEMBRETES, LEMBRETE_DIAS, ROTULOS_ESTADO,
  musicaPreenchida, proximoPasso, estadoPeloPasso, hashDadosArte,
  aplicarResposta, pausar, retomar, gerarPrevia, aprovarPrevia,
  pedirCorrecao, posicaoNaFila, lembreteDevido, visaoOrganizacao,
  legendaInstagram, musicaTexto
};
