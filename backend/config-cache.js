// Single source of truth for the configuracao table, with a short TTL cache
// to avoid a SELECT on every request. Replaces per-route copies.
const { dbAll } = require('./db-helpers');

let _cache = null;
let _cacheTime = 0;
const TTL_MS = 60_000;

async function getConfigs() {
  if (_cache && (Date.now() - _cacheTime) < TTL_MS) {
    return _cache;
  }
  const rows = await dbAll("SELECT * FROM configuracao");
  const config = {};
  rows.forEach(r => {
    const key = r.nome !== undefined ? r.nome : r.parametro;
    if (key) config[key] = r.valor;
  });
  _cache = config;
  _cacheTime = Date.now();
  return config;
}

// Drop the cached config so the next getConfigs() re-reads from the DB.
// Must be called whenever the configuracao table is written, otherwise
// changes (e.g. toggling ad_enabled) are invisible for up to TTL_MS.
function invalidate() {
  _cache = null;
  _cacheTime = 0;
}

module.exports = { getConfigs, invalidate };
