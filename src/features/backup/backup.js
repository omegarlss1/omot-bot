// Backup automático do banco do Ômot, feito pelo próprio bot.
// Coleta todas as coleções, compacta, criptografa (AES-256-GCM) e
// posta o arquivo num canal privado de bastidores do Discord.
// Sem BACKUP_CHANNEL_ID ou BACKUP_ENCRYPTION_KEY, fica desligado
// (só avisa no log) — nunca derruba o bot.
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const mongoose = require('mongoose');
const { AttachmentBuilder } = require('discord.js');
const config = require('../../config');

const MAGICO = Buffer.from('OMOTBK1');
const COLECAO_META = 'backupmetas';
const INTERVALO_MS = 7 * 24 * 60 * 60 * 1000;
// LGPD/retenção: só as últimas 8 cópias semanais (~2 meses); cópia antiga
// é apagada do canal, então dado excluído não vive para sempre no backup.
const RETENCAO = 8;

let ultimoBackupEm = null;
let rodando = false;

function gerarChave() {
  return crypto.randomBytes(32).toString('base64');
}

// Aceita chave base64 de 32 bytes ou uma senha forte qualquer
// (derivada com scrypt) — para o Alex poder gerar/guardar no
// gerenciador de senhas dele sem formato especial.
function derivarChave(segredo) {
  const bruto = Buffer.from(String(segredo), 'base64');
  if (bruto.length === 32 && bruto.toString('base64') === String(segredo).trim()) return bruto;
  return crypto.scryptSync(String(segredo), 'omot-backup-v1', 32);
}

function empacotarBackup(manifesto, colecoes, segredo) {
  const payload = Buffer.from(JSON.stringify({ manifesto, colecoes }), 'utf8');
  const comprimido = zlib.gzipSync(payload);
  const chave = derivarChave(segredo);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const cifrado = Buffer.concat([cipher.update(comprimido), cipher.final()]);
  const arquivo = Buffer.concat([MAGICO, iv, cipher.getAuthTag(), cifrado]);
  return { arquivo, sha256: crypto.createHash('sha256').update(arquivo).digest('hex') };
}

function desempacotarBackup(arquivo, segredo) {
  if (!arquivo.subarray(0, MAGICO.length).equals(MAGICO)) throw new Error('formato de backup desconhecido');
  const iv = arquivo.subarray(7, 19);
  const tag = arquivo.subarray(19, 35);
  const cifrado = arquivo.subarray(35);
  const decipher = crypto.createDecipheriv('aes-256-gcm', derivarChave(segredo), iv);
  decipher.setAuthTag(tag);
  const comprimido = Buffer.concat([decipher.update(cifrado), decipher.final()]);
  return JSON.parse(zlib.gunzipSync(comprimido).toString('utf8'));
}

function configurado() {
  return Boolean(config.backup?.canalId && config.backup?.chave);
}

async function lerUltimoBackup() {
  if (ultimoBackupEm) return ultimoBackupEm;
  try {
    const doc = await mongoose.connection.db.collection(COLECAO_META).findOne({ _id: 'ultimo' });
    if (doc?.em) ultimoBackupEm = new Date(doc.em);
  } catch { /* sem registro ainda */ }
  return ultimoBackupEm;
}

async function coletarColecoes() {
  const db = mongoose.connection.db;
  const infos = await db.listCollections().toArray();
  const colecoes = {};
  const contagens = {};
  for (const info of infos) {
    if (info.name === COLECAO_META || info.name.startsWith('system.')) continue;
    const docs = await db.collection(info.name).find({}).toArray();
    // Extended JSON canônico preserva ObjectId/datas na ida e na volta.
    colecoes[info.name] = JSON.parse(JSON.stringify(docs));
    contagens[info.name] = docs.length;
  }
  return { colecoes, contagens };
}

async function executarBackup(client, motivo = 'agendado') {
  if (!configurado()) {
    console.warn('[backup] desligado: faltam BACKUP_CHANNEL_ID e/ou BACKUP_ENCRYPTION_KEY');
    return { ok: false, motivo: 'nao-configurado' };
  }
  if (rodando) return { ok: false, motivo: 'ja-rodando' };
  rodando = true;
  try {
    const canal = await client.channels.fetch(config.backup.canalId).catch(() => null);
    if (!canal?.isTextBased?.()) throw new Error('canal de backup não encontrado ou não é de texto');

    const { colecoes, contagens } = await coletarColecoes();
    const totalDocs = Object.values(contagens).reduce((a, b) => a + b, 0);
    const agora = new Date();
    const manifesto = {
      criadoEm: agora.toISOString(),
      motivo,
      banco: mongoose.connection.name,
      colecoes: contagens,
      totalDocumentos: totalDocs
    };
    const { arquivo, sha256 } = empacotarBackup(manifesto, colecoes, config.backup.chave);
    const nome = `omot-backup-${agora.toISOString().slice(0, 10)}.omotbk`;
    const linhas = Object.entries(contagens).map(([n, c]) => `• ${n}: ${c}`).join('\n');
    const mensagem = await canal.send({
      content: [
        `🗄️ **Backup do Ômot** — ${agora.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (${motivo})`,
        `${Object.keys(contagens).length} coleções, ${totalDocs} documentos, ${(arquivo.length / 1024).toFixed(1)} KB criptografados.`,
        linhas,
        `SHA-256: \`${sha256}\``
      ].join('\n'),
      files: [new AttachmentBuilder(arquivo, { name: nome })]
    });

    ultimoBackupEm = agora;
    await mongoose.connection.db.collection(COLECAO_META).updateOne(
      { _id: 'ultimo' },
      { $set: { em: agora, sha256, totalDocumentos: totalDocs, mensagemId: mensagem.id } },
      { upsert: true }
    );
    await podarAntigos(canal, client.user.id);
    console.log(`[backup] ok: ${totalDocs} docs, ${arquivo.length} bytes, sha256 ${sha256.slice(0, 12)}…`);
    return { ok: true, totalDocs, bytes: arquivo.length, sha256 };
  } catch (err) {
    console.error('[backup] falhou:', err.message);
    return { ok: false, motivo: err.message };
  } finally {
    rodando = false;
  }
}

async function podarAntigos(canal, meuId) {
  try {
    const mensagens = await canal.messages.fetch({ limit: 50 });
    const backups = [...mensagens.values()]
      .filter((m) => m.author.id === meuId && m.attachments.some((a) => a.name?.endsWith('.omotbk')))
      .sort((a, b) => b.createdTimestamp - a.createdTimestamp);
    for (const antiga of backups.slice(RETENCAO)) {
      await antiga.delete().catch(() => {});
    }
  } catch { /* retenção é best-effort */ }
}

function agendarBackup(client) {
  if (!configurado()) {
    console.warn('[backup] agendamento desligado: faltam BACKUP_CHANNEL_ID e/ou BACKUP_ENCRYPTION_KEY');
    return null;
  }
  const verificar = async () => {
    const ultimo = await lerUltimoBackup();
    const horaSP = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hour12: false }));
    const vencido = !ultimo || Date.now() - ultimo.getTime() >= INTERVALO_MS;
    // Madrugada (3h–6h SP) para o agendado; primeiro backup roda na subida.
    if (vencido && (!ultimo || (horaSP >= 3 && horaSP < 6))) {
      await executarBackup(client, ultimo ? 'semanal' : 'primeiro');
    }
  };
  verificar().catch((err) => console.error('[backup] verificação inicial falhou:', err.message));
  const timer = setInterval(() => verificar().catch(() => {}), 60 * 60 * 1000);
  timer.unref?.();
  return timer;
}

module.exports = {
  gerarChave,
  empacotarBackup,
  desempacotarBackup,
  executarBackup,
  agendarBackup,
  configurado,
  ultimoBackup: () => (ultimoBackupEm ? ultimoBackupEm.toISOString() : null)
};
