const express = require('express');
const router  = express.Router();
const { dbGet, dbAll, dbRun } = require('../db-helpers');
const { requireAdmin, optionalAuth } = require('../middleware/auth');
const { invalidate: invalidateConfigCache } = require('../config-cache');

// 5. SETTINGS / CONFIGURATION
router.get('/config', optionalAuth, async (req, res) => {
  try {
    const rows = await dbAll("SELECT * FROM configuracao");
    const config = {};
    rows.forEach(r => {
      const key = r.nome !== undefined ? r.nome : r.parametro;
      if (key) config[key] = r.valor;
    });
    delete config.ad_service_password; // never expose the AD service password
    // A rota continua publica porque o painel de TV le o letreiro sem login. Mas
    // ad_ldap_url/ad_domain/ad_base_dn/ad_service_user sao alvo pronto pra ataque
    // de credencial — so o admin (que edita esses campos) enxerga.
    if (!req.currentUser || req.currentUser.funcao !== 'administrador') {
      Object.keys(config).forEach(k => { if (k.startsWith('ad_')) delete config[k]; });
    }
    res.json(config);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.post('/config', requireAdmin, async (req, res) => {
  const configs = req.body;
  try {
    // Dynamically detect column name ('parametro' or 'nome')
    const tableInfo = await dbAll("PRAGMA table_info(configuracao)");
    const hasParametro = tableInfo.some(col => col.name === 'parametro');
    const colName = hasParametro ? 'parametro' : 'nome';

    for (const key of Object.keys(configs)) {
      const valStr = String(configs[key]);
      // First attempt to update the key if it exists
      const updateResult = await dbRun(`UPDATE configuracao SET valor = ? WHERE ${colName} = ?`, [valStr, key]);
      // If no rows were affected (meaning the key doesn't exist yet), insert it
      if (updateResult.changes === 0) {
        await dbRun(`INSERT INTO configuracao (${colName}, valor) VALUES (?, ?)`, [key, valStr]);
      }
    }
    invalidateConfigCache(); // config changed → drop stale cache so it takes effect now
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
