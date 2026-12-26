// Pacote LGPD do perfil (aprovado por Alex em 21/12/2026).
// Minimização, consentimento revogável, autoavaliação com finalidade
// travada e escolha de destino dos dados na saída. Auditoria:
// ~/workspace/omega/perfil/auditoria-lgpd-2026-12-21.md (fora do repo).
const FINALIDADE_AUTOAVALIACAO = 'autoavaliacao-carta-perfil';
const ESCOLHAS_SAIDA = ['apagar-tudo', 'anonimizar-historico', 'manter-historico-nick'];
const ESCOLHA_PADRAO_FORA_DO_BOT = 'anonimizar-historico';

// Aceita "AAAA", "DD/MM/AAAA" ou "AAAA-MM-DD" e devolve só ano + idade.
// A data exata nunca é guardada (minimização).
function minimizarNascimento(valor, agora = new Date()) {
  const texto = String(valor ?? '').trim();
  if (!texto) return { ok: true, anoNascimento: null, idade: 0 };
  let ano = null;
  if (/^\d{4}$/.test(texto)) ano = Number(texto);
  else if (/^\d{2}\/\d{2}\/(\d{4})$/.test(texto)) ano = Number(texto.slice(6));
  else if (/^(\d{4})-\d{2}-\d{2}$/.test(texto)) ano = Number(texto.slice(0, 4));
  const anoAtual = agora.getFullYear();
  if (!ano || ano < anoAtual - 110 || ano > anoAtual) {
    return { ok: false, erro: '❌ Informe só o ano de nascimento (AAAA), ex.: 2001.' };
  }
  const idade = anoAtual - ano;
  if (idade < 13) return { ok: false, erro: '❌ A Ômega é para maiores de 13 anos.' };
  return { ok: true, anoNascimento: ano, idade };
}

// Mês/ano de nascimento (decisão Alex 26/12/2026): aceita MM/AAAA,
// AAAA legado e DD/MM/AAAA descartando o dia — nunca guarda o dia.
function minimizarMesAnoNascimento(valor, agora = new Date()) {
  const texto = String(valor ?? '').trim();
  if (!texto) return { ok: true, mesNascimento: null, anoNascimento: null, idade: 0 };
  let mes = null; let ano = null;
  let m = texto.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) { mes = Number(m[1]); ano = Number(m[2]); }
  else if (/^\d{4}$/.test(texto)) ano = Number(texto);
  else if ((m = texto.match(/^\d{2}\/(\d{2})\/(\d{4})$/))) { mes = Number(m[1]); ano = Number(m[2]); }
  const anoAtual = agora.getFullYear();
  if (!ano || ano < anoAtual - 110 || ano > anoAtual || (mes !== null && (mes < 1 || mes > 12))) {
    return { ok: false, erro: '❌ Informe mês/ano de nascimento (MM/AAAA), ex.: 05/2001. Sem o dia.' };
  }
  let idade = anoAtual - ano;
  if (mes !== null && agora.getMonth() + 1 < mes) idade -= 1;
  if (idade < 13) return { ok: false, erro: '❌ A Ômega é para maiores de 13 anos.' };
  return { ok: true, mesNascimento: mes, anoNascimento: ano, idade };
}

function idadeDoPerfil(perfil, agora = new Date()) {
  if (perfil?.anoNascimento) {
    let idade = agora.getFullYear() - Number(perfil.anoNascimento);
    if (perfil.mesNascimento && agora.getMonth() + 1 < Number(perfil.mesNascimento)) idade -= 1;
    return Math.max(0, idade);
  }
  return Number(perfil?.idade) || 0;
}
function ehMenor(perfil, agora = new Date()) {
  const idade = idadeDoPerfil(perfil, agora);
  return idade > 0 && idade < 18;
}
// Menor 13–17: localização no máximo estado/país (sem cidade/bairro),
// foto nunca obrigatória.
function localizacaoPermitida(perfil) {
  return { estado: perfil?.estado || null, pais: perfil?.pais || null, fotoObrigatoria: false };
}

// Migração idempotente: data exata -> ano/idade e apaga a data exata.
async function migrarPerfisLgpd(PerfilMembro, agora = new Date()) {
  const docs = await PerfilMembro.find({ dataNascimento: { $nin: [null, ''] } }).lean();
  let migrados = 0;
  for (const doc of docs) {
    const min = minimizarNascimento(doc.dataNascimento, agora);
    await PerfilMembro.updateOne(
      { _id: doc._id },
      { $set: { anoNascimento: min.anoNascimento, idade: min.idade || doc.idade || 0 }, $unset: { dataNascimento: '' } }
    );
    migrados += 1;
  }
  return { migrados };
}

// Foto do banner: consentimento explícito e revogável. Apagar a foto
// apaga o arquivo (callback), não só o enquadramento. Sem foto, vale o
// avatar do Discord.
function registrarConsentimentoFoto(perfil, arquivoRef, agora = new Date()) {
  perfil.fotoBanner = { arquivoRef: arquivoRef || null, consentimentoEm: agora, revogadoEm: null, fonte: arquivoRef ? 'foto' : 'avatar-discord' };
  return perfil.fotoBanner;
}
async function apagarFotoBanner(perfil, apagarArquivo) {
  const ref = perfil?.fotoBanner?.arquivoRef;
  if (ref && typeof apagarArquivo === 'function') await apagarArquivo(ref);
  perfil.fotoBanner = { arquivoRef: null, consentimentoEm: null, revogadoEm: new Date(), fonte: 'avatar-discord' };
  return perfil.fotoBanner;
}
function fotoBannerUtilizavel(perfil) {
  const f = perfil?.fotoBanner;
  return Boolean(f?.arquivoRef && f?.consentimentoEm && !f?.revogadoEm);
}

// Autoavaliação 75: finalidade travada. Qualquer outro uso (ex.:
// balanceamento) exige declaração prévia aprovada — aqui, negado.
function usoAutoavaliacaoPermitido(finalidade) {
  return finalidade === FINALIDADE_AUTOAVALIACAO;
}

// Saída: aplica a escolha registrada. Modelos injetáveis p/ teste.
async function aplicarSaida({ guildId, pessoaId, userId, escolha, agora = new Date() }, modelos) {
  const escolhaFinal = ESCOLHAS_SAIDA.includes(escolha) ? escolha : ESCOLHA_PADRAO_FORA_DO_BOT;
  const { Pessoa, Vinculo, Perfil, Avaliacao, Auditoria, Arte } = modelos;
  const perfil = Perfil ? await Perfil.findOne({ guildId, userId }).lean() : null;
  const nickEpoca = perfil?.nick_principal || null;

  if (escolhaFinal === 'apagar-tudo') {
    if (Arte) await Arte.deleteMany({ guildId, userId });
    if (Perfil) await Perfil.deleteMany({ guildId, userId });
    if (Avaliacao) await Avaliacao.deleteMany({ guildId, userId });
    if (Vinculo) await Vinculo.deleteMany({ guildId, pessoaId });
    if (Pessoa) await Pessoa.deleteMany({ guildId, pessoaId });
  } else {
    // Anonimizar ou manter nick: vínculos e dados pessoais saem;
    // histórico (títulos/conquistas na Pessoa) fica. Rascunho de arte
    // é dado pessoal em andamento: apaga; arte já publicada é registro
    // histórico e segue a escolha (nick da época + Ω ou nick mantido).
    if (Arte) {
      await Arte.deleteMany({ guildId, userId, estado: { $ne: 'publicada' } });
      if (escolhaFinal === 'anonimizar-historico') {
        await Arte.updateMany({ guildId, userId }, { $set: {
          'respostas.exibirIdade': false, 'respostas.idadeNaArte': null,
          'respostas.fotoEscolha': 'sem-foto', 'respostas.fotoConsentimentoEm': null,
          'instagram.legenda': null, 'instagram.musicaTexto': null
        } });
      }
    }
    if (Vinculo) await Vinculo.deleteMany({ guildId, pessoaId });
    if (Perfil) {
      await Perfil.updateMany({ guildId, userId }, {
        $set: {
          nomeComum: null, anoNascimento: null, mesNascimento: null, idade: 0, bio: null,
          printsRank: { x1: { url: null, recebidoEm: null, consentimentoEm: null }, x2: { url: null, recebidoEm: null, consentimentoEm: null } },
          conferenciaPerfil: { estado: null, enviadoEm: null, canalId: null, mensagemId: null, conferidoPor: null, conferidoEm: null },
          tiktok: null, instagram: null, estado: null, pais: null,
          nomeRealExibir: false,
          fotoBanner: { arquivoRef: null, consentimentoEm: null, revogadoEm: agora, fonte: 'avatar-discord' },
          ...(escolhaFinal === 'anonimizar-historico' ? { nick_principal: null, nicks_secundarios: [], nickJogo: null } : {})
        },
        $unset: { dataNascimento: '' }
      });
    }
    if (Avaliacao) await Avaliacao.deleteMany({ guildId, userId });
    if (Pessoa) {
      await Pessoa.updateMany({ guildId, pessoaId }, {
        $set: {
          status: 'historica',
          nomeExibicao: escolhaFinal === 'manter-historico-nick' ? nickEpoca : (nickEpoca ? `${nickEpoca} Ω` : null),
          saidaEscolha: escolhaFinal, saidaEscolhaEm: agora
        }
      });
    }
  }
  if (Auditoria && escolhaFinal !== 'apagar-tudo') {
    try { await Auditoria.create({ guildId, pessoaId, acao: 'saida-escolha-dados', detalhe: escolhaFinal }); } catch { /* nunca derruba */ }
  }
  return { escolha: escolhaFinal, registradaEm: agora, podeMudarDeIdeia: true };
}

module.exports = {
  FINALIDADE_AUTOAVALIACAO, ESCOLHAS_SAIDA, ESCOLHA_PADRAO_FORA_DO_BOT,
  minimizarNascimento, minimizarMesAnoNascimento, idadeDoPerfil, ehMenor, localizacaoPermitida,
  migrarPerfisLgpd, registrarConsentimentoFoto, apagarFotoBanner,
  fotoBannerUtilizavel, usoAutoavaliacaoPermitido, aplicarSaida
};
