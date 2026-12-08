const { db } = require('./db');

// Helper to format date-time
function getLegacyDate() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Helper query wrappers (promise based)
const dbAll = (sql, params = []) => new Promise((res, rej) => db.all(sql, params, (err, rows) => err ? rej(err) : res(rows)));
const dbGet = (sql, params = []) => new Promise((res, rej) => db.get(sql, params, (err, row) => err ? rej(err) : res(row)));
const dbRun = (sql, params = []) => new Promise((res, rej) => db.run(sql, params, function(err) { err ? rej(err) : res(this); }));

// Uma senha "em espera" e sempre: disponivel, nao chamada, nao excluida e de hoje.
// Esse predicado estava duplicado e divergente entre a lista do operador, o contador
// do dashboard e a query que reclama a proxima — foi o que fez o painel anunciar
// senha de meses atras. Alias com ponto, ex: emEsperaSQL('s.').
const emEsperaSQL = (a = '') =>
  `${a}disponivel = 1 AND ${a}chamado = 0 AND ${a}excluido = 0 AND date(${a}impressao_data) = date('now', 'localtime')`;

module.exports = { db, dbGet, dbAll, dbRun, getLegacyDate, emEsperaSQL };
