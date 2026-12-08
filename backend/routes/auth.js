const express = require('express');
const router  = express.Router();
const bcrypt  = require('bcryptjs');
const ActiveDirectory = require('activedirectory2');
const { dbGet, dbAll, dbRun } = require('../db-helpers');
const { signToken, requireAuth, requireAdmin } = require('../middleware/auth');
const { getConfigs } = require('../config-cache');
const rateLimit = require('express-rate-limit');

// Brute-force protection for login: max 10 attempts per IP per 5 minutes.
const loginLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Muitas tentativas. Tente novamente em alguns minutos.' },
});

// ── Helpers (kept local to avoid circular deps) ──────────────────────────────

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

// Aceita localhost e faixas de IP privadas (LAN). Trata IPv4, IPv4 mapeado em
// IPv6 (::ffff:192.168.x.x) e ::1. Usado para liberar o SSO automático só na
// rede interna — se o servidor ganhar um IP público por engano, não fica aberto.
function isLanOrLocalhost(ip) {
  if (!ip) return false;
  const addr = ip.replace(/^::ffff:/i, ''); // desembrulha IPv4 mapeado em IPv6
  if (addr === '127.0.0.1' || addr === '::1') return true;
  if (/^10\./.test(addr)) return true;
  if (/^192\.168\./.test(addr)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(addr)) return true;
  return false;
}

// Helper to authenticate user against Active Directory and retrieve DN/OUs
function authenticateAD(config, username, password) {
  return new Promise((resolve) => {
    let bindUsername = username;
    if (config.ad_domain && !username.includes('@') && !username.includes('\\')) {
      bindUsername = `${username}@${config.ad_domain}`;
    }

    const adConfig = {
      url: config.ad_ldap_url,
      baseDN: config.ad_base_dn,
      username: bindUsername,
      password: password,
      tlsOptions: { rejectUnauthorized: false }
    };

    try {
      const ad = new ActiveDirectory(adConfig);
      ad.authenticate(bindUsername, password, (err, auth) => {
        if (err || !auth) {
          const isNetworkError = err && (
            err.code === 'ECONNREFUSED' ||
            err.code === 'ETIMEDOUT' ||
            err.code === 'ENOTFOUND' ||
            err.code === 'ECONNRESET' ||
            err.code === 'EHOSTUNREACH'
          );
          if (isNetworkError) {
            console.warn('[AD LDAP] Erro de rede ao contactar AD:', err.code, err.message);
            return resolve({ success: false, networkError: true });
          }
          console.error('[AD LDAP] Credenciais rejeitadas pelo AD:', err ? (err.message || err) : 'auth=false');
          return resolve({ success: false, networkError: false });
        }

        // Find user to obtain DN
        ad.findUser(username, (findErr, userObj) => {
          if (findErr || !userObj) {
            console.warn('[AD LDAP] Autenticado com sucesso, mas falhou ao buscar detalhes:', findErr ? findErr.message : 'Usuário não encontrado');
            return resolve({ success: true, dn: null, ous: [] });
          }

          const dn = userObj.dn || null;
          const ous = extractOUs(dn);
          console.log(`[AD LDAP] Usuário ${username} autenticado no AD. DN: ${dn}, OUs: ${JSON.stringify(ous)}`);
          resolve({ success: true, dn, ous });
        });
      });
    } catch (e) {
      console.error('[AD LDAP] Erro ao instanciar ActiveDirectory:', e.message);
      resolve({ success: false, networkError: true });
    }
  });
}

// Helper to get user OUs via AD Service Account (used during SSO auto-login)
function getUserOUsViaServiceAccount(config, username) {
  return new Promise((resolve) => {
    if (!config.ad_service_user || !config.ad_service_password) {
      console.log('[AD SSO Lookup] Conta de serviço do AD não configurada.');
      return resolve(null);
    }

    let bindUsername = config.ad_service_user;
    if (config.ad_domain && !bindUsername.includes('@') && !bindUsername.includes('\\')) {
      bindUsername = `${bindUsername}@${config.ad_domain}`;
    }

    const adConfig = {
      url: config.ad_ldap_url,
      baseDN: config.ad_base_dn,
      username: bindUsername,
      password: config.ad_service_password,
      tlsOptions: { rejectUnauthorized: false }
    };

    try {
      const ad = new ActiveDirectory(adConfig);
      ad.findUser(username, (err, userObj) => {
        if (err || !userObj) {
          console.error('[AD SSO Lookup] Falha ao buscar usuário via conta de serviço:', err ? (err.message || err) : 'Não encontrado');
          return resolve(null);
        }
        const dn = userObj.dn || null;
        const ous = extractOUs(dn);
        console.log(`[AD SSO Lookup] Sucesso para ${username}. DN: ${dn}, OUs: ${JSON.stringify(ous)}`);
        resolve({ dn, ous });
      });
    } catch (e) {
      console.error('[AD SSO Lookup] Erro ao instanciar ActiveDirectory:', e.message);
      resolve(null);
    }
  });
}

// ── Routes ────────────────────────────────────────────────────────────────────

// 1. AUTHENTICATION ROUTE
router.post('/login', loginLimiter, async (req, res) => {
  const { usuario, senha } = req.body;
  try {
    const config = await getConfigs();

    // Check if Active Directory authentication is enabled
    // Skip AD for accounts that have a local password set (bcrypt hash) — these are local-only accounts (e.g. ADMIN)
    const localCheck = await dbGet("SELECT senha FROM operador WHERE UPPER(nome) = ?", [usuario.toUpperCase()]);
    const hasLocalPassword = localCheck && localCheck.senha && (localCheck.senha.startsWith('$2b$') || localCheck.senha.startsWith('$2a$'));

    if (config.ad_enabled === '1' && config.ad_ldap_url && !hasLocalPassword) {
      const adResult = await authenticateAD(config, usuario, senha);

      if (adResult.success) {
        // AD authentication succeeded — register/update operator and return JWT
        let user = await dbGet("SELECT codigo as id, nome as usuario, nome FROM operador WHERE UPPER(nome) = ?", [usuario.toUpperCase()]);
        const ousJson = JSON.stringify(adResult.ous || []);
        if (!user) {
          console.log(`[AD LDAP] Auto-registrando operador local para ${usuario} com OUs: ${ousJson}`);
          const insertResult = await dbRun("INSERT INTO operador (nome, senha, ous) VALUES (?, ?, ?)", [usuario.toUpperCase(), '', ousJson]);
          user = { id: insertResult.lastID, nome: usuario.toUpperCase(), usuario: usuario.toUpperCase(), ous: adResult.ous || [] };
        } else {
          await dbRun("UPDATE operador SET ous = ? WHERE codigo = ?", [ousJson, user.id]);
          user.ous = adResult.ous || [];
        }
        user.funcao = (user.nome.toUpperCase() === 'ADMIN') ? 'administrador' : 'operador';
        const token = signToken(user);
        return res.json({ success: true, user, token });
      } else if (!adResult.networkError) {
        // AD was reachable but rejected the credentials — block local fallback
        console.warn(`[AD LDAP] Credenciais rejeitadas pelo AD para '${usuario}'. Fallback local bloqueado.`);
        return res.status(401).json({ success: false, message: 'Usuário ou senha incorretos' });
      }
      // networkError === true: AD unreachable — fall through to local auth
      console.warn(`[AD LDAP] AD inacessível para '${usuario}'. Tentando login local.`);
    }

    // Local login with bcrypt-aware comparison
    const dbUser = await dbGet(
      "SELECT codigo as id, nome as usuario, nome, senha FROM operador WHERE UPPER(nome) = ?",
      [usuario.toUpperCase()]
    );

    if (!dbUser) {
      return res.status(401).json({ success: false, message: 'Usuário ou senha incorretos' });
    }

    const storedSenha = dbUser.senha || '';
    const isBcrypt = storedSenha.startsWith('$2b$') || storedSenha.startsWith('$2a$');
    let passwordOk;

    if (isBcrypt) {
      passwordOk = await bcrypt.compare(senha, storedSenha);
    } else {
      // Plaintext legacy — compare case-insensitively, then lazily migrate.
      // After migration, bcrypt comparison becomes case-sensitive (intentional security improvement).
      passwordOk = (storedSenha.toUpperCase() === senha.toUpperCase()) ||
                   (storedSenha === senha);
      if (passwordOk) {
        try {
          const newHash = await bcrypt.hash(senha, 10);
          await dbRun("UPDATE operador SET senha = ? WHERE codigo = ?", [newHash, dbUser.id]);
          console.log(`[Auth] Senha de ${dbUser.id} migrada para bcrypt.`);
        } catch (migErr) {
          console.error(`[Auth] Falha ao migrar senha (id=${dbUser.id}):`, migErr.message);
          // Non-fatal: login still proceeds
        }
      }
    }

    if (!passwordOk) {
      return res.status(401).json({ success: false, message: 'Usuário ou senha incorretos' });
    }

    const user = { id: dbUser.id, nome: dbUser.nome, usuario: dbUser.usuario };
    user.funcao = (user.nome.toUpperCase() === 'ADMIN') ? 'administrador' : 'operador';
    const token = signToken(user);
    res.json({ success: true, user, token });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 1.05 Session check endpoint
router.get('/me', requireAuth, (req, res) => {
  const { id, nome, funcao, ous } = req.currentUser;
  res.json({ id, nome, funcao, ous });
});

// 1.06 Windows SSO AUTO-LOGIN ROUTE
router.post('/auth/sso', async (req, res) => {
  // LAN fechada e confiável: liberamos o SSO automático para a rede interna
  // (cada client Electron roda na maquina do operador, IP privado != localhost).
  const clientIp = req.ip || req.socket.remoteAddress || '';
  if (!isLanOrLocalhost(clientIp)) {
    console.warn(`[SSO] Tentativa de SSO bloqueada de IP fora da LAN: ${clientIp}`);
    return res.status(403).json({ success: false, message: 'SSO permitido apenas da rede interna' });
  }

  const { username } = req.body;
  if (!username) return res.status(400).json({ success: false, message: 'Username is required' });

  // A rota confia no nome enviado pelo client. Para que isso nunca conceda acesso
  // de administrador, a conta ADMIN NUNCA entra por SSO — exige login com senha.
  if (username.toUpperCase() === 'ADMIN') {
    console.warn('[SSO] SSO bloqueado para a conta ADMIN — exige login manual com senha.');
    return res.status(403).json({ success: false, message: 'A conta ADMIN exige login com senha.' });
  }

  try {
    const config = await getConfigs();
    let ous = [];

    if (config.ad_enabled === '1' && config.ad_ldap_url) {
      // Try fetching OUs via service account
      const serviceResult = await getUserOUsViaServiceAccount(config, username);
      if (serviceResult) {
        ous = serviceResult.ous || [];
      } else {
        // Fallback: look up in operator table cache from previous login
        const existingOp = await dbGet("SELECT ous FROM operador WHERE UPPER(nome) = ?", [username.toUpperCase()]);
        if (existingOp && existingOp.ous) {
          try {
            ous = JSON.parse(existingOp.ous);
            console.log(`[SSO AD Fallback] Usando OUs do cache local para ${username}: ${JSON.stringify(ous)}`);
          } catch (e) {
            ous = [];
          }
        }
      }
    }

    const ousJson = JSON.stringify(ous);

    // Search in SQLite operators table (usernames are uppercase)
    let user = await dbGet("SELECT codigo as id, nome as usuario, nome FROM operador WHERE UPPER(nome) = ?", [username.toUpperCase()]);
    if (!user) {
      console.log(`[SSO Windows] Auto-registrando operador local via SSO: ${username} com OUs: ${ousJson}`);
      const insertResult = await dbRun("INSERT INTO operador (nome, senha, ous) VALUES (?, ?, ?)", [username.toUpperCase(), '', ousJson]);
      user = {
        id: insertResult.lastID,
        nome: username.toUpperCase(),
        usuario: username.toUpperCase(),
        ous: ous
      };
    } else {
      // Update OUs for existing user
      await dbRun("UPDATE operador SET ous = ? WHERE codigo = ?", [ousJson, user.id]);
      user.ous = ous;
    }

    user.funcao = (user.nome.toUpperCase() === 'ADMIN') ? 'administrador' : 'operador';
    console.log(`[SSO Windows] Autenticação SSO concluída para: ${username}`);
    const token = signToken(user);
    res.json({ success: true, user, token });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 1.1 OPERATORS LIST (for quick login selection)
router.get('/operadores', async (req, res) => {
  try {
    const list = await dbAll("SELECT codigo as id, nome FROM operador ORDER BY nome ASC");
    res.json(list);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

module.exports = { router, requireAuth, requireAdmin };
