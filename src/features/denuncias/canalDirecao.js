// Canal privado da direção para alertas de denúncia.
//
// Resolução como na Jornada: env CANAL_DIRECAO_ID tem prioridade; sem
// env, procura por nome exato (bastidores-direcao, direcao) na guild.
// Segurança acima de conveniência: só posta se o canal for de texto E
// comprovadamente privado (@everyone sem ver o canal). Se não der para
// comprovar, NÃO posta em lugar errado — o alerta fica pendente na
// denúncia e a direção confere pela lista do /denuncias.
// Nunca cria canal e nunca posta teste visível.
const { PermissionFlagsBits } = require('discord.js');
const { acharPorNomes } = require('../jornada/estrutura');
const { categoriaPorId, LIMIARES } = require('./categorias');
const { anonimizarTexto, prioridadeDenuncia, denunciaAtiva } = require('./service');

const NOMES_CANAL_DIRECAO = ['bastidores-direcao', 'direcao'];

let ultimoStatus = { segredoConfigurado: denunciaAtiva(), canalResolvido: null, motivo: 'ainda-nao-resolvido' };

function registrarStatusDirecao(status) {
  ultimoStatus = { segredoConfigurado: denunciaAtiva(), ...status };
  return ultimoStatus;
}

// Só booleanos/motivo — nunca segredo, nunca ID de canal em tela pública.
function statusDenuncias() {
  return { ...ultimoStatus, segredoConfigurado: denunciaAtiva() };
}

function canalEhPrivado(guild, canal) {
  if (!guild || !canal) return false;
  try {
    const everyone = guild.roles?.everyone;
    if (everyone && typeof canal.permissionsFor === 'function') {
      const permissoes = canal.permissionsFor(everyone);
      if (permissoes && typeof permissoes.has === 'function') {
        return !permissoes.has(PermissionFlagsBits.ViewChannel);
      }
    }
  } catch { /* cai para os overwrites */ }
  const overwrites = canal.permissionOverwrites?.cache;
  if (overwrites && guild.id) {
    const valores = typeof overwrites.values === 'function'
      ? Array.from(overwrites.values()) : Array.from(overwrites);
    const doEveryone = valores.find((o) => String(o.id) === String(guild.id));
    const deny = doEveryone?.deny;
    if (deny && typeof deny.has === 'function') {
      return deny.has(PermissionFlagsBits.ViewChannel);
    }
    if (typeof deny === 'bigint' || typeof deny === 'number') {
      return (BigInt(deny) & BigInt(PermissionFlagsBits.ViewChannel)) !== 0n;
    }
  }
  return false;
}

async function resolverCanalDirecao(guild, env = process.env) {
  if (!guild) return { canal: null, motivo: 'sem-guild' };
  const idEnv = String(env.CANAL_DIRECAO_ID || '').trim() || null;
  let canal = null;
  let fonte = null;
  if (idEnv) {
    canal = guild.channels?.cache?.get?.(idEnv) || null;
    if (!canal && guild.channels?.fetch) {
      canal = await guild.channels.fetch(idEnv).catch(() => null);
    }
    fonte = 'env';
    if (!canal) return { canal: null, motivo: 'canal-env-nao-encontrado', fonte };
  } else {
    if (guild.channels?.cache?.size === 0 && guild.channels?.fetch) {
      await guild.channels.fetch().catch(() => null);
    }
    canal = acharPorNomes(guild.channels?.cache, NOMES_CANAL_DIRECAO, { contem: true });
    fonte = 'nome';
    if (!canal) return { canal: null, motivo: 'nao-configurado', fonte };
  }
  const ehTexto = typeof canal.isTextBased === 'function' ? canal.isTextBased() : Boolean(canal.send);
  if (!ehTexto || typeof canal.send !== 'function') {
    return { canal: null, motivo: 'canal-nao-e-texto', fonte };
  }
  if (!canalEhPrivado(guild, canal)) {
    return { canal: null, motivo: 'canal-nao-privado', fonte };
  }
  return { canal, motivo: 'ok', fonte };
}

const CABECALHOS = {
  urgente: '🚨 **DENÚNCIA URGENTE — ler agora**',
  'revisao-rapida': '⚠️ **Denúncia para revisão rápida** (várias pessoas contra uma: não esperar limiar)',
  fila: '📥 **Nova denúncia** (fila de leitura da direção)'
};

function montarAlerta(denuncia, contagem = null) {
  const categoria = categoriaPorId(denuncia.categoria);
  const prioridade = prioridadeDenuncia({ categoria, riscoAgora: denuncia.riscoAgora });
  const linhas = [
    CABECALHOS[prioridade],
    `Categoria: **${categoria?.rotulo || denuncia.categoria}** (severidade ${denuncia.severidade})`,
    `Sobre: **${anonimizarTexto(denuncia.alvoNick)}**${denuncia.alvoUserId ? ` (conta ${denuncia.alvoUserId})` : ' (nick não resolvido para uma conta)'}`,
    denuncia.riscoAgora ? 'Alguém está em risco agora: **SIM**' : 'Alguém está em risco agora: não'
  ];
  if (contagem?.severidades?.[denuncia.severidade]) {
    const c = contagem.severidades[denuncia.severidade];
    linhas.push(
      `Pessoas diferentes em 90 dias nesta severidade: **${c.pessoas}/${LIMIARES[denuncia.severidade]}**`
      + (c.fechouLimiar ? ' — **limiar fechado: vira caso para decisão da direção**' : '')
    );
  }
  linhas.push('', `Relato (anonimizado): ${anonimizarTexto(denuncia.texto).slice(0, 900)}`);
  linhas.push('', 'Quem denunciou é anônimo de verdade: nem a direção sabe. Conferir contagem/textos: `/denuncias lista`.');
  return linhas.join('\n');
}

async function enviarAlertaDirecao(guild, denuncia, contagem = null, env = process.env) {
  const { canal, motivo } = await resolverCanalDirecao(guild, env);
  registrarStatusDirecao({ canalResolvido: Boolean(canal), motivo });
  if (!canal) {
    // Pendência registrada na denúncia por quem chamou; log sem
    // identidade, sem texto, sem alvo.
    console.warn(`[denuncias] alerta não postado: canal da direção ${motivo}.`);
    return { enviado: false, motivo };
  }
  await canal.send({ content: montarAlerta(denuncia, contagem) });
  return { enviado: true, motivo: 'ok' };
}

module.exports = {
  NOMES_CANAL_DIRECAO,
  canalEhPrivado,
  resolverCanalDirecao,
  montarAlerta,
  enviarAlertaDirecao,
  registrarStatusDirecao,
  statusDenuncias
};
