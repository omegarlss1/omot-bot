// Restaura um backup .omotbk do Ômot.
// Uso: BACKUP_ENCRYPTION_KEY=... MONGODB_URI=... node scripts/restaurar-backup.js <arquivo> <banco-alvo> [--confirmar] [--prefixo=restore_test_]
// --prefixo grava as coleções com prefixo (teste de restauração dentro do
// próprio banco, sem tocar nas coleções reais).
// Sem --confirmar é simulação. Recusa banco chamado "test" (produção atual)
// sem a confirmação digitada extra --confirmar-producao.
const fs = require('node:fs');
const mongoose = require('mongoose');
const { desempacotarBackup } = require('../src/features/backup/backup');

async function main() {
  const [arquivo, bancoAlvo, ...flags] = process.argv.slice(2);
  if (!arquivo || !bancoAlvo) {
    console.error('Uso: node scripts/restaurar-backup.js <arquivo.omotbk> <banco-alvo> [--confirmar]');
    process.exit(1);
  }
  const chave = process.env.BACKUP_ENCRYPTION_KEY;
  const uri = process.env.MONGODB_URI;
  if (!chave || !uri) { console.error('Faltam BACKUP_ENCRYPTION_KEY e/ou MONGODB_URI'); process.exit(1); }
  if (bancoAlvo === 'test' && !flags.includes('--confirmar-producao')) {
    console.error('Banco "test" é a produção atual. Para restaurar nele, adicione --confirmar-producao (e faça um backup antes).');
    process.exit(1);
  }
  const { manifesto, colecoes } = desempacotarBackup(fs.readFileSync(arquivo), chave);
  console.log('Backup de', manifesto.criadoEm, '| banco de origem:', manifesto.banco, '| documentos:', manifesto.totalDocumentos);
  for (const [nome, docs] of Object.entries(colecoes)) console.log(`  ${nome}: ${docs.length}`);
  if (!flags.includes('--confirmar') && !flags.includes('--confirmar-producao')) {
    console.log('Simulação apenas. Nada foi escrito. Adicione --confirmar para restaurar em', bancoAlvo);
    return;
  }
  const prefixo = (flags.find((f) => f.startsWith('--prefixo=')) || '').slice('--prefixo='.length);
  await mongoose.connect(uri, { dbName: bancoAlvo });
  for (const [nome, docs] of Object.entries(colecoes)) {
    if (!docs.length) continue;
    const destino = prefixo + nome;
    const ops = docs.map((doc) => ({
      replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true }
    }));
    const r = await mongoose.connection.db.collection(destino).bulkWrite(ops);
    const total = await mongoose.connection.db.collection(destino).countDocuments();
    console.log(`${destino}: ${r.upsertedCount} inseridos, ${r.modifiedCount} atualizados, total agora ${total} (backup tinha ${docs.length})`);
  }
  await mongoose.disconnect();
  console.log('Restauração concluída em', bancoAlvo);
}
main().catch((err) => { console.error('Falhou:', err.message); process.exit(1); });
