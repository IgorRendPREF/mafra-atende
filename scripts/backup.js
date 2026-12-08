const cron = require('node-cron');
const path = require('path');
const fs   = require('fs');
const sqlite3 = require('sqlite3');

const DB_PATH     = path.resolve(__dirname, '../backend/epainel.db');
const BACKUP_DIR  = path.resolve(__dirname, '../backups');
const MAX_BACKUPS = 7;

function runBackup() {
  if (!fs.existsSync(DB_PATH)) {
    console.error('[backup] DB not found:', DB_PATH);
    return;
  }
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const stamp = new Date().toISOString().slice(0, 10);
  const dest  = path.join(BACKUP_DIR, `epainel_${stamp}.db`);

  // VACUUM INTO e atomico e respeita transacoes em andamento; copyFileSync num
  // SQLite vivo gera arquivo rasgado que so falha na hora de restaurar.
  if (fs.existsSync(dest)) fs.unlinkSync(dest); // VACUUM INTO recusa destino existente
  const db = new sqlite3.Database(DB_PATH);
  db.run(`VACUUM INTO '${dest.replace(/'/g, "''")}'`, (err) => {
    db.close();
    if (err) return console.error('[backup] Falhou:', err.message);
    console.log(`[backup] ${DB_PATH} → ${dest}`);
    prune();
  });
}

function prune() {
  const files = fs.readdirSync(BACKUP_DIR)
    .filter(f => f.startsWith('epainel_') && f.endsWith('.db'))
    .sort();
  while (files.length > MAX_BACKUPS) {
    const old = path.join(BACKUP_DIR, files.shift());
    fs.unlinkSync(old);
    console.log(`[backup] Pruned old backup: ${old}`);
  }
}

cron.schedule('0 2 * * *', runBackup, { timezone: 'America/Sao_Paulo' });

console.log('[backup] Scheduled daily backup at 02:00 America/Sao_Paulo');

module.exports = { runBackup };
