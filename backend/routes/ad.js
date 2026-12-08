const express         = require('express');
const router          = express.Router();
const ActiveDirectory = require('activedirectory2');
const { dbGet, dbAll, dbRun } = require('../db-helpers');
const { getConfigs } = require('../config-cache');
const { requireAuth, requireAdmin } = require('../middleware/auth');

// Helper: given a service ID, return all IDs of the same GERAL/PREFERENCIAL group
async function getGroupIds(atendimentoId) {
  const service = await dbGet("SELECT nome_principal FROM atendimento WHERE codigo = ?", [atendimentoId]);
  if (!service) return [atendimentoId];
  const baseName = service.nome_principal
    .replace(/\s+GERAL\s*$/i, '')
    .replace(/\s+PREFERENCIAL\s*$/i, '')
    .trim();
  const siblings = await dbAll(
    `SELECT codigo FROM atendimento WHERE
      UPPER(nome_principal) = UPPER(?) OR
      UPPER(nome_principal) = UPPER(? || ' GERAL') OR
      UPPER(nome_principal) = UPPER(? || ' PREFERENCIAL')`,
    [baseName, baseName, baseName]
  );
  return siblings.map(s => s.codigo);
}

// Helper to extract OUs from a Distinguished Name (DN)
function extractOUs(dn) {
  if (!dn) return [];
  const ous = [];
  const matches = dn.match(/OU=([^,]+)/gi);
  if (matches) {
    matches.forEach(m => {
      const ouName = m.split('=')[1].trim();
      ous.push(ouName);
    });
  }
  return ous;
}

// GET /api/ad-ou-atendimentos — list AD-OU-to-service mappings
router.get('/ad-ou-atendimentos', requireAuth, async (req, res) => {
  try {
    const list = await dbAll(`
      SELECT c.codigo as id, c.ad_ou, c.codigo_atendimento, a.nome_principal as servico_nome
      FROM config_ad_ou_atendimento c
      JOIN atendimento a ON c.codigo_atendimento = a.codigo
      ORDER BY c.ad_ou ASC
    `);

    // Deduplicate: collapse GERAL + PREFERENCIAL rows into one entry per (OU, base-sector)
    const seen = {};
    const deduped = [];
    list.forEach(row => {
      const baseName = row.servico_nome
        .replace(/\s+GERAL\s*$/i, '')
        .replace(/\s+PREFERENCIAL\s*$/i, '')
        .trim();
      const key = `${row.ad_ou}||${baseName}`;
      if (!seen[key]) {
        seen[key] = true;
        deduped.push({
          id: row.id,             // representative row ID (for delete by group)
          ad_ou: row.ad_ou,
          servico_nome: baseName
        });
      }
    });
    res.json(deduped);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/ad-ou-atendimentos — create mapping
router.post('/ad-ou-atendimentos', requireAdmin, async (req, res) => {
  const { ad_ou, codigo_atendimento } = req.body;
  if (!ad_ou || !codigo_atendimento) {
    return res.status(400).json({ error: 'OU e Serviço são obrigatórios' });
  }
  try {
    // Insert ALL IDs of the group (GERAL + PREFERENCIAL) at once
    const groupIds = await getGroupIds(parseInt(codigo_atendimento, 10));
    for (const gid of groupIds) {
      await dbRun(
        "INSERT OR IGNORE INTO config_ad_ou_atendimento (ad_ou, codigo_atendimento) VALUES (?, ?)",
        [ad_ou.trim().toUpperCase(), gid]
      );
    }
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// DELETE /api/ad-ou-atendimentos/:id — delete mapping
router.delete('/ad-ou-atendimentos/:id', requireAdmin, async (req, res) => {
  try {
    const entry = await dbGet(
      "SELECT ad_ou, codigo_atendimento FROM config_ad_ou_atendimento WHERE codigo = ?",
      [req.params.id]
    );
    if (!entry) return res.status(404).json({ error: 'Entrada não encontrada' });

    const groupIds = await getGroupIds(entry.codigo_atendimento);
    const placeholders = groupIds.map(() => '?').join(',');
    await dbRun(
      `DELETE FROM config_ad_ou_atendimento WHERE ad_ou = ? AND codigo_atendimento IN (${placeholders})`,
      [entry.ad_ou, ...groupIds]
    );
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// POST /api/ad/test-connection — test AD connection
router.post('/ad/test-connection', requireAdmin, async (req, res) => {
  const { ad_ldap_url, ad_domain, ad_base_dn, ad_service_user, ad_service_password } = req.body;

  if (!ad_ldap_url || !ad_base_dn) {
    return res.status(400).json({ success: false, error: 'Servidor LDAP e DN Base são obrigatórios.' });
  }

  let bindUsername = ad_service_user;
  if (ad_domain && bindUsername && !bindUsername.includes('@') && !bindUsername.includes('\\')) {
    bindUsername = `${bindUsername}@${ad_domain}`;
  }

  const adConfig = {
    url: ad_ldap_url,
    baseDN: ad_base_dn,
    username: bindUsername || undefined,
    password: ad_service_password || undefined,
    tlsOptions: { rejectUnauthorized: false }
  };

  try {
    const ad = new ActiveDirectory(adConfig);
    if (ad_service_user && ad_service_password) {
      ad.authenticate(bindUsername, ad_service_password, (err, auth) => {
        if (res.headersSent) return; // ldapjs pode chamar o callback 2x em falha de bind
        if (err || !auth) {
          return res.json({ success: false, error: err ? (err.message || err) : 'Falha na autenticação da conta de serviço.' });
        }

        ad.find({ filter: '(objectClass=*)', scope: 'base' }, (searchErr) => {
          if (res.headersSent) return;
          if (searchErr) {
            return res.json({ success: false, error: `Conectado, mas falhou no DN Base: ${searchErr.message}` });
          }
          res.json({ success: true, message: 'Conexão e autenticação da Conta de Serviço realizadas com sucesso!' });
        });
      });
    } else {
      ad.find({ filter: '(objectClass=*)', scope: 'base' }, (err) => {
        if (res.headersSent) return;
        if (err) {
          if (err.message && (err.message.includes('bind') || err.message.includes('credentials'))) {
            return res.json({ success: true, message: 'Servidor respondendo, mas requer Conta de Serviço para buscas.' });
          }
          return res.json({ success: false, error: `Falha ao conectar: ${err.message}` });
        }
        res.json({ success: true, message: 'Conectado ao servidor AD com sucesso (Acesso Anônimo).' });
      });
    }
  } catch (e) {
    res.json({ success: false, error: e.message });
  }
});

// GET /api/ad/ous — list AD OUs
router.get('/ad/ous', requireAuth, async (req, res) => {
  try {
    const config = await getConfigs();
    if (config.ad_enabled !== '1' || !config.ad_ldap_url) {
      return res.json([]);
    }

    let bindUsername = config.ad_service_user;
    if (config.ad_domain && bindUsername && !bindUsername.includes('@') && !bindUsername.includes('\\')) {
      bindUsername = `${bindUsername}@${config.ad_domain}`;
    }

    const adConfig = {
      url: config.ad_ldap_url,
      baseDN: config.ad_base_dn,
      username: bindUsername || undefined,
      password: config.ad_service_password || undefined,
      tlsOptions: { rejectUnauthorized: false }
    };

    const ad = new ActiveDirectory(adConfig);
    ad.find({
      filter: '(objectClass=organizationalUnit)',
      scope: 'sub',
      attributes: ['ou', 'name', 'dn']
    }, (err, results) => {
      // activedirectory2/ldapjs pode invocar este callback mais de uma vez em
      // falha de bind (retries/backoff). Sem este guard, o segundo envio dispara
      // ERR_HTTP_HEADERS_SENT e derruba o processo inteiro.
      if (res.headersSent) return;
      if (err) {
        console.error('[AD OUs query] Erro ao buscar OUs:', err.message);
        return res.status(500).json({ error: err.message });
      }

      let ous = [];
      if (results && results.other) {
        results.other.forEach(item => {
          const ouVal = item.ou || item.name;
          if (ouVal) {
            ous.push(Array.isArray(ouVal) ? ouVal[0] : ouVal);
          } else if (item.dn) {
            const parsed = extractOUs(item.dn);
            if (parsed.length > 0) ous.push(parsed[0]);
          }
        });
      }

      const uniqueOus = Array.from(new Set(ous)).sort();
      res.json(uniqueOus);
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
