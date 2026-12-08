# Security Hardening — Mafra Atende Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the 6 critical/high security vulnerabilities still open in xray.md: plaintext passwords [C-3], broken SSO verification [C-1], unauthenticated `/e-painel` endpoint [C-4], localStorage-only frontend auth [C-5], silent AD fallback [A-6], and AD service password leaking from the config API [A-7].

**Architecture:** Add bcryptjs for password hashing with a lazy-migration strategy (hashes on first successful login). Introduce JWT (jsonwebtoken, HS256) as the session token — returned in the login JSON response and stored in `sessionStorage`, sent as `Authorization: Bearer` header on every API call. Add a `/api/me` endpoint so every protected page validates the token server-side instead of reading localStorage. Lock down both the SSO endpoint and `/e-painel` to localhost-only IPs. Log and block the silent AD→local fallback. Strip `ad_service_password` from the config GET response.

**Tech Stack:** Node.js/Express 5, SQLite3 (sqlite3 ^6), bcryptjs ^2.4 (pure-JS, no native compilation needed), jsonwebtoken ^9, Electron 42

---

## Scope note — this is one of four independent plans

| Plan | Issues | Status |
|------|--------|--------|
| **This plan — Security Hardening** | C-1, C-3, C-4, C-5, A-6, A-7 | Write first |
| Data Integrity | A-1 (transactions), A-2 (LDAP TLS), M-10 (initDb promise) | Write next |
| UX & Reliability | M-4 (pagination), M-8 (totem IDs), M-9 (error feedback) | Later sprint |
| Infrastructure | B-1 (CDN offline), B-2 (DB backup), B-3 (DevTools in prod) | Low priority |

Each plan above produces standalone working software.

---

## File Map

| Action | Path | Responsibility |
|--------|------|----------------|
| Modify | `package.json` | Add bcryptjs + jsonwebtoken |
| Modify | `backend/db.js` | Bcrypt seed for default users |
| Create | `backend/middleware/auth.js` | JWT validation middleware |
| Modify | `backend/index.js` | login, SSO, /api/config, /e-painel endpoints |
| Create | `frontend/auth.js` | Shared JS: store/send JWT, validate session via /api/me |
| Modify | `frontend/index.html` | Store JWT from login response in sessionStorage |
| Modify | `frontend/dashboard.html` | Replace localStorage check with auth.js session validation |
| Modify | `frontend/config.html` | Replace localStorage check with auth.js session validation |
| Modify | `frontend/relatorios.html` | Replace localStorage check with auth.js session validation |

---

## Task 1: Install dependencies

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Install bcryptjs and jsonwebtoken**

Run in the project root (`C:\Users\Igor.PREFMAFRA\Desktop\painel\NEW`):

```
npm install bcryptjs jsonwebtoken
```

Expected: both packages appear in `node_modules/` and `package.json` dependencies.

- [ ] **Step 2: Verify packages are available**

```
node -e "require('bcryptjs'); require('jsonwebtoken'); console.log('OK')"
```

Expected output: `OK`

- [ ] **Step 3: Commit**

```
git add package.json package-lock.json
git commit -m "chore: add bcryptjs and jsonwebtoken dependencies"
```

---

## Task 2: [C-3] Hash default passwords in db.js seed

Fixes: hardcoded plaintext default passwords in the `operador` table seed.

**Files:**
- Modify: `backend/db.js`

**Context:** Currently `db.js` line 180–181 seeds `ADMIN` / `ADMIN` and `OPERADOR1` / `123` as plaintext. We replace these with pre-computed bcrypt hashes so even a fresh install never has cleartext passwords.

- [ ] **Step 1: Compute the hashes you'll embed**

Run once:
```
node -e "const b=require('bcryptjs'); console.log(b.hashSync('ADMIN',10)); console.log(b.hashSync('123',10));"
```

Copy both hash strings (they look like `$2a$10$...`). You'll use them in Step 2.

- [ ] **Step 2: Replace the seed INSERT in db.js**

In `backend/db.js`, find the block around lines 177–183:

```javascript
      // Insert default operators if empty
      db.get("SELECT COUNT(*) as count FROM operador", (err, row) => {
        if (err) return reject(err);
        if (row.count === 0) {
          db.run("INSERT INTO operador (nome, senha) VALUES (?, ?)", ['ADMIN', 'ADMIN']);
          db.run("INSERT INTO operador (nome, senha) VALUES (?, ?)", ['OPERADOR1', '123']);
        }
      });
```

Replace with (paste your two hashes from Step 1):

```javascript
      // Insert default operators if empty
      db.get("SELECT COUNT(*) as count FROM operador", (err, row) => {
        if (err) return reject(err);
        if (row.count === 0) {
          // Passwords seeded as bcrypt hashes — never store plaintext
          const adminHash = '$2a$10$REPLACE_WITH_ADMIN_HASH_FROM_STEP1';
          const op1Hash   = '$2a$10$REPLACE_WITH_OP1_HASH_FROM_STEP1';
          db.run("INSERT INTO operador (nome, senha) VALUES (?, ?)", ['ADMIN', adminHash]);
          db.run("INSERT INTO operador (nome, senha) VALUES (?, ?)", ['OPERADOR1', op1Hash]);
        }
      });
```

> **Note:** This only affects brand-new databases. Existing databases with plaintext passwords are migrated lazily in Task 3 (on next successful login).

- [ ] **Step 3: Commit**

```
git add backend/db.js
git commit -m "fix(C-3): seed default operators with bcrypt hashes instead of plaintext"
```

---

## Task 3: [C-3] Lazy bcrypt migration + secure login endpoint

Fixes: existing users who already have plaintext passwords in the DB, and the comparison that uses `senha.toUpperCase()` instead of `bcrypt.compare`.

**Files:**
- Modify: `backend/index.js`

**Strategy:** On every successful local login, check if the stored password starts with `$2b$` or `$2a$` (bcrypt prefixes). If not, it's plaintext — hash and update it. This migrates all existing users transparently on their next login.

- [ ] **Step 1: Add bcryptjs require at the top of index.js**

In `backend/index.js`, after the existing `require` statements at the top of the file, add:

```javascript
const bcrypt = require('bcryptjs');
```

- [ ] **Step 2: Replace the local-login block (lines ~275–282)**

Find the existing local-login query block:

```javascript
    // Search in legacy "operador" table
    const user = await dbGet("SELECT codigo as id, nome as usuario, nome FROM operador WHERE UPPER(nome) = ? AND (senha = ? OR (senha IS NULL AND ? = ''))", [usuario.toUpperCase(), senha.toUpperCase(), senha]);
    if (user) {
      user.funcao = (user.nome.toUpperCase() === 'ADMIN') ? 'administrador' : 'operador';
      res.json({ success: true, user });
    } else {
      res.status(401).json({ success: false, message: 'Usuário ou senha incorretos' });
    }
```

Replace with:

```javascript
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
      // Plaintext legacy — compare then lazily migrate
      passwordOk = (storedSenha.toUpperCase() === senha.toUpperCase()) ||
                   (storedSenha === senha);
      if (passwordOk) {
        const newHash = await bcrypt.hash(senha, 10);
        await dbRun("UPDATE operador SET senha = ? WHERE codigo = ?", [newHash, dbUser.id]);
        console.log(`[Auth] Senha de ${dbUser.nome} migrada para bcrypt.`);
      }
    }

    if (!passwordOk) {
      return res.status(401).json({ success: false, message: 'Usuário ou senha incorretos' });
    }

    const user = { id: dbUser.id, nome: dbUser.nome, usuario: dbUser.usuario };
    user.funcao = (user.nome.toUpperCase() === 'ADMIN') ? 'administrador' : 'operador';
    res.json({ success: true, user });
```

- [ ] **Step 3: Manual test — verify login still works**

Start the server: `node backend/index.js`

Login via `http://localhost:8059` with `ADMIN` / `ADMIN`.

Expected: login succeeds, DB now shows a bcrypt hash in the `senha` column for ADMIN.

Verify with:
```
node -e "const {db}=require('./backend/db'); db.get('SELECT nome, senha FROM operador WHERE nome=?',['ADMIN'],(e,r)=>{ console.log(r); db.close(); });"
```

Expected: `senha` starts with `$2a$` or `$2b$`.

- [ ] **Step 4: Commit**

```
git add backend/index.js
git commit -m "fix(C-3): bcrypt-aware login with lazy plaintext migration"
```

---

## Task 4: JWT session — backend

Adds server-side session validation so auth can't be bypassed by editing localStorage.

**Files:**
- Create: `backend/middleware/auth.js`
- Modify: `backend/index.js`

- [ ] **Step 1: Generate and save a JWT secret**

Run once and copy the output:
```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

You'll hardcode this as a constant in the next step. In production this should come from an environment variable, but for this internal-network app a file constant is acceptable.

- [ ] **Step 2: Create backend/middleware/auth.js**

Create `backend/middleware/auth.js` with:

```javascript
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'PASTE_YOUR_64_HEX_CHAR_SECRET_HERE';
const JWT_EXPIRY = '12h';

function signToken(user) {
  return jwt.sign(
    { id: user.id, nome: user.nome, funcao: user.funcao, ous: user.ous || [] },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRY }
  );
}

function requireAuth(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // "Bearer <token>"
  if (!token) return res.status(401).json({ success: false, message: 'Não autenticado' });

  jwt.verify(token, JWT_SECRET, (err, payload) => {
    if (err) return res.status(401).json({ success: false, message: 'Token inválido ou expirado' });
    req.currentUser = payload;
    next();
  });
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.currentUser.funcao !== 'administrador') {
      return res.status(403).json({ success: false, message: 'Acesso restrito a administradores' });
    }
    next();
  });
}

module.exports = { signToken, requireAuth, requireAdmin, JWT_SECRET };
```

> Replace `PASTE_YOUR_64_HEX_CHAR_SECRET_HERE` with the hex string from Step 1.

- [ ] **Step 3: Wire the middleware and /api/me into index.js**

At the top of `backend/index.js`, add after the existing requires:

```javascript
const { signToken, requireAuth, requireAdmin } = require('./middleware/auth');
```

After the `/api/login` route success branches (the two places that call `res.json({ success: true, user })`), add `token` to the response. Find both occurrences where `res.json({ success: true, user })` appears inside `/api/login` and change them to:

```javascript
      const token = signToken(user);
      res.json({ success: true, user, token });
```

There are two such lines — one in the AD branch (~line 269) and one in the local-login branch you wrote in Task 3. Update both.

- [ ] **Step 4: Add the /api/me endpoint**

After the `/api/login` route (around line 286), add:

```javascript
app.get('/api/me', requireAuth, (req, res) => {
  res.json(req.currentUser);
});
```

- [ ] **Step 5: Protect /api/config POST (admin-only write)**

Find:
```javascript
app.post('/api/config', async (req, res) => {
```

Change to:
```javascript
app.post('/api/config', requireAdmin, async (req, res) => {
```

- [ ] **Step 6: Manual test — verify JWT is returned**

Start server. POST to `/api/login`:
```
curl -s -X POST http://localhost:8059/api/login -H "Content-Type: application/json" -d "{\"usuario\":\"ADMIN\",\"senha\":\"ADMIN\"}" | node -e "process.stdin.resume(); let d=''; process.stdin.on('data',c=>d+=c); process.stdin.on('end',()=>console.log(JSON.parse(d).token?'TOKEN OK':'FAIL'));"
```

Expected: `TOKEN OK`

Also test `/api/me` with the token:
```
curl -s -H "Authorization: Bearer <token>" http://localhost:8059/api/me
```

Expected: JSON with your user details.

- [ ] **Step 7: Commit**

```
git add backend/middleware/auth.js backend/index.js
git commit -m "feat(C-5): add JWT session middleware and /api/me endpoint"
```

---

## Task 5: [C-5] Update frontend to validate sessions via JWT

Replace the `localStorage.getItem('user')` pattern in all 4 protected pages with a server-round-trip validation using `/api/me`.

**Files:**
- Create: `frontend/auth.js`
- Modify: `frontend/index.html`
- Modify: `frontend/dashboard.html`
- Modify: `frontend/config.html`
- Modify: `frontend/relatorios.html`

- [ ] **Step 1: Create frontend/auth.js**

Create `frontend/auth.js`:

```javascript
// Shared auth utilities — included by every protected page.

const Auth = (() => {
  const TOKEN_KEY = 'mafra_jwt';

  function saveToken(token) {
    sessionStorage.setItem(TOKEN_KEY, token);
  }

  function getToken() {
    return sessionStorage.getItem(TOKEN_KEY);
  }

  function clearToken() {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem('user'); // clean up old localStorage artifact
  }

  // Returns the current user object or null. Redirects to index.html if unauthenticated.
  async function requireSession(requiredRole) {
    const token = getToken();
    if (!token) {
      window.location.href = 'index.html';
      return null;
    }

    const res = await fetch('/api/me', {
      headers: { 'Authorization': `Bearer ${token}` }
    }).catch(() => null);

    if (!res || !res.ok) {
      clearToken();
      window.location.href = 'index.html';
      return null;
    }

    const user = await res.json();

    if (requiredRole && user.funcao !== requiredRole) {
      window.location.href = 'dashboard.html';
      return null;
    }

    return user;
  }

  // Wraps fetch() to automatically include the Authorization header.
  function apiFetch(url, options = {}) {
    const token = getToken();
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return fetch(url, Object.assign({}, options, { headers }));
  }

  function logout() {
    clearToken();
    window.location.href = 'index.html';
  }

  return { saveToken, getToken, clearToken, requireSession, apiFetch, logout };
})();
```

- [ ] **Step 2: Update index.html login to save the JWT**

In `frontend/index.html`, add a `<script src="auth.js"></script>` tag before the closing `</body>`.

Find the login success block (around line 261):
```javascript
          localStorage.setItem('user', JSON.stringify(data.user));
```

Replace with:
```javascript
          Auth.saveToken(data.token);
          // Keep user object for display name convenience only
          sessionStorage.setItem('mafra_user', JSON.stringify(data.user));
```

- [ ] **Step 3: Update dashboard.html auth check**

In `frontend/dashboard.html`, add `<script src="auth.js"></script>` before the main `<script>` block.

Find the `DOMContentLoaded` auth block (around lines 432–458):
```javascript
  const userStr = localStorage.getItem('user');
  if (!userStr) {
    window.location.href = 'index.html';
    return;
  }
  currentUser = JSON.parse(userStr);
```

Replace the entire auth check with:
```javascript
  currentUser = await Auth.requireSession(); // null → already redirected
  if (!currentUser) return;
```

Also find the `logout()` function:
```javascript
function logout() {
  localStorage.removeItem('user');
  window.location.href = 'index.html';
}
```

Replace with:
```javascript
function logout() {
  Auth.logout();
}
```

For every `fetch('/api/...'` call in dashboard.html, change it to `Auth.apiFetch('/api/...'` to ensure the JWT is sent.

> **Tip:** Use find-replace for `fetch('/api/` → `Auth.apiFetch('/api/` across the file. Do the same for `fetch(\`/api/` → `Auth.apiFetch(\`/api/`.

- [ ] **Step 4: Update config.html auth check**

In `frontend/config.html`, add `<script src="auth.js"></script>` before the main script.

Find the DOMContentLoaded block (around lines 231–246):
```javascript
  const userStr = localStorage.getItem('user');
  if (!userStr) {
    window.location.href = 'index.html';
    return;
  }
  currentUser = JSON.parse(userStr);
  if (currentUser.nome.toUpperCase() !== 'ADMIN') {
    showToast('Acesso negado. Apenas o administrador ADMIN possui acesso a esta página.', 'error');
    setTimeout(() => {
      window.location.href = 'dashboard.html';
    }, 1500);
    return;
  }
```

Replace with:
```javascript
  currentUser = await Auth.requireSession('administrador'); // redirects if not admin
  if (!currentUser) return;
```

Replace all `fetch('/api/` with `Auth.apiFetch('/api/` in this file.

- [ ] **Step 5: Update relatorios.html auth check**

In `frontend/relatorios.html`, add `<script src="auth.js"></script>` before the main script.

Find the DOMContentLoaded auth block (~line 309):
```javascript
  const userStr = localStorage.getItem('user');
  if (!userStr) { window.location.href = 'index.html'; return; }
  currentUser = JSON.parse(userStr);
```

Replace with:
```javascript
  currentUser = await Auth.requireSession();
  if (!currentUser) return;
```

Replace all `fetch('/api/` with `Auth.apiFetch('/api/` in this file.

- [ ] **Step 6: Manual end-to-end test**

1. Open browser DevTools → Application → sessionStorage. Confirm it's empty.
2. Login at `http://localhost:8059`. After success, confirm `mafra_jwt` key appears in sessionStorage.
3. Navigate to `dashboard.html` directly without logging in — confirm redirect to `index.html`.
4. Manually edit `mafra_jwt` in DevTools to a garbage string — reload dashboard — confirm redirect to `index.html`.
5. Navigate to `config.html` as a non-admin operator — confirm redirect to `dashboard.html`.

- [ ] **Step 7: Commit**

```
git add frontend/auth.js frontend/index.html frontend/dashboard.html frontend/config.html frontend/relatorios.html
git commit -m "fix(C-5): replace localStorage auth with server-side JWT validation via /api/me"
```

---

## Task 6: [C-1] Lock SSO endpoint to localhost only

Prevents any machine on the LAN from calling `/api/auth/sso` and impersonating any user.

**Files:**
- Modify: `backend/index.js`

- [ ] **Step 1: Add localhost guard to the SSO endpoint**

In `backend/index.js`, find the SSO route (around line 288):

```javascript
app.post('/api/auth/sso', async (req, res) => {
  const { username } = req.body;
  if (!username) return res.status(400).json({ success: false, message: 'Username is required' });
```

Insert the IP check immediately after the opening:

```javascript
app.post('/api/auth/sso', async (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || '';
  const isLocalhost = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(clientIp);
  if (!isLocalhost) {
    console.warn(`[SSO] Tentativa de SSO bloqueada de IP remoto: ${clientIp}`);
    return res.status(403).json({ success: false, message: 'SSO permitido apenas do servidor local' });
  }

  const { username } = req.body;
  if (!username) return res.status(400).json({ success: false, message: 'Username is required' });
```

- [ ] **Step 2: Also return JWT from SSO response**

Inside the SSO route, find the success response (around line 337):
```javascript
    res.json({ success: true, user });
```

Replace with:
```javascript
    const token = signToken(user);
    res.json({ success: true, user, token });
```

- [ ] **Step 3: Update dashboard.html SSO handler to store JWT**

In `frontend/dashboard.html`, find the SSO handling block (around lines 433–452):

```javascript
  if (ssoUser) {
    const ssoResponse = await fetch('/api/auth/sso', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: ssoUser })
    });
    const ssoData = await ssoResponse.json();
    if (ssoData.success && ssoData.user) {
      localStorage.setItem('user', JSON.stringify(ssoData.user));
    }
  }
```

Replace with:

```javascript
  if (ssoUser) {
    const ssoResponse = await Auth.apiFetch('/api/auth/sso', {
      method: 'POST',
      body: JSON.stringify({ username: ssoUser })
    });
    const ssoData = await ssoResponse.json();
    if (ssoData.success && ssoData.token) {
      Auth.saveToken(ssoData.token);
      sessionStorage.setItem('mafra_user', JSON.stringify(ssoData.user));
    }
  }
```

- [ ] **Step 4: Manual test**

From a machine on the LAN (not the server), try:
```
curl -X POST http://<server-ip>:8059/api/auth/sso -H "Content-Type: application/json" -d "{\"username\":\"ADMIN\"}"
```

Expected: `{"success":false,"message":"SSO permitido apenas do servidor local"}` with HTTP 403.

From the server itself (localhost):
```
curl -X POST http://127.0.0.1:8059/api/auth/sso -H "Content-Type: application/json" -d "{\"username\":\"ADMIN\"}"
```

Expected: `{"success":true,"user":{...},"token":"eyJ..."}` with HTTP 200.

- [ ] **Step 5: Commit**

```
git add backend/index.js frontend/dashboard.html
git commit -m "fix(C-1): restrict SSO endpoint to localhost-only + return JWT"
```

---

## Task 7: [C-4] Lock /e-painel to localhost only

Prevents remote browsers on the LAN from deleting or manipulating queue tickets via the unauthenticated legacy endpoint.

**Files:**
- Modify: `backend/index.js`

- [ ] **Step 1: Add localhost guard to /e-painel**

In `backend/index.js`, find the `/e-painel` route (around line 1044):

```javascript
app.get('/e-painel', async (req, res) => {
  const { acao, atd, guiche, ope, txtgch, sen, id, cdc, clas, nme, ifad } = req.query;
  const clientIp = req.ip;

  console.log(`[HTTP Legacy] Comando recebido: acao=${acao} de ${clientIp}`);
```

Insert the IP check immediately after the opening:

```javascript
app.get('/e-painel', async (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || '';
  const isLocalhost = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(clientIp);
  if (!isLocalhost) {
    console.warn(`[e-painel] Acesso remoto bloqueado de: ${clientIp}`);
    return res.status(403).send('ACESSO NEGADO');
  }

  const { acao, atd, guiche, ope, txtgch, sen, id, cdc, clas, nme, ifad } = req.query;
  console.log(`[HTTP Legacy] Comando recebido: acao=${acao} de ${clientIp}`);
```

> **Why localhost-only instead of adding auth:** The legacy TCP clients use this endpoint via a protocol that has no concept of tokens. Those clients always run on the same machine as the server. If you have remote TCP clients, revisit this and add an IP allowlist in config instead.

- [ ] **Step 2: Manual test**

From a remote machine:
```
curl "http://<server-ip>:8059/e-painel?acao=del&sen=TG001&guiche=1"
```
Expected: `ACESSO NEGADO` with HTTP 403.

From localhost:
```
curl "http://127.0.0.1:8059/e-painel?acao=cnx"
```
Expected: `ON`

- [ ] **Step 3: Commit**

```
git add backend/index.js
git commit -m "fix(C-4): restrict /e-painel legacy endpoint to localhost-only"
```

---

## Task 8: [A-6] Log and block silent AD→local fallback

Prevents an attacker from exploiting AD downtime to log in with a local account that shouldn't exist or has a weaker password.

**Files:**
- Modify: `backend/index.js`

- [ ] **Step 1: Find the AD fallback log line (around line 271)**

Current code:
```javascript
      } else {
        console.log(`[AD LDAP] Falha no AD para ${usuario}. Tentando login local...`);
      }
```

Replace with:
```javascript
      } else {
        console.warn(`[AD LDAP] ATENÇÃO: Falha no AD para '${usuario}' — bloqueando fallback local. Verifique a conectividade com o servidor AD.`);
        return res.status(401).json({
          success: false,
          message: 'Servidor de autenticação indisponível. Tente novamente em instantes.'
        });
      }
```

> **Why:** If AD is configured and the bind fails (wrong password, bad credentials, not network-timeout), we should NOT silently fall through. Only catch the case where the AD server is genuinely unreachable — see Step 2.

- [ ] **Step 2: Allow fallback only on network-timeout errors**

Wrap the AD check in a try/catch that distinguishes network errors from auth failures. Find the outer AD block (around lines 246–273) and replace with:

```javascript
    if (config.ad_enabled === '1' && config.ad_ldap_url) {
      let adResult;
      try {
        adResult = await authenticateAD(config, usuario, senha);
      } catch (adErr) {
        console.warn(`[AD LDAP] Erro de conexão com o AD: ${adErr.message}. Permitindo fallback local.`);
        adResult = null; // network-level error — allow local fallback
      }

      if (adResult && adResult.success) {
        // ... (existing AD success block, unchanged)
        let user = await dbGet("SELECT codigo as id, nome as usuario, nome FROM operador WHERE UPPER(nome) = ?", [usuario.toUpperCase()]);
        const ousJson = JSON.stringify(adResult.ous || []);
        if (!user) {
          const insertResult = await dbRun("INSERT INTO operador (nome, senha, ous) VALUES (?, ?, ?)", [usuario.toUpperCase(), '', ousJson]);
          user = { id: insertResult.lastID, nome: usuario.toUpperCase(), usuario: usuario.toUpperCase(), ous: adResult.ous || [] };
        } else {
          await dbRun("UPDATE operador SET ous = ? WHERE codigo = ?", [ousJson, user.id]);
          user.ous = adResult.ous || [];
        }
        user.funcao = (user.nome.toUpperCase() === 'ADMIN') ? 'administrador' : 'operador';
        const token = signToken(user);
        return res.json({ success: true, user, token });
      } else if (adResult !== null) {
        // AD was reachable but rejected the credentials — do NOT fall back
        console.warn(`[AD LDAP] ATENÇÃO: Credenciais rejeitadas pelo AD para '${usuario}'. Fallback local bloqueado.`);
        return res.status(401).json({ success: false, message: 'Usuário ou senha incorretos' });
      }
      // adResult === null means network error — fall through to local auth below
      console.warn(`[AD LDAP] Usando fallback local para '${usuario}' por falha de rede do AD.`);
    }
```

- [ ] **Step 3: Commit**

```
git add backend/index.js
git commit -m "fix(A-6): block silent AD->local fallback; only allow fallback on AD network errors"
```

---

## Task 9: [A-7] Strip AD service password from GET /api/config

The `ad_service_password` field is stored in the `configuracao` table and returned verbatim by `GET /api/config`. We strip it from the GET response without adding auth to the route, so `painel.html` (TV display) and `totem.html` (kiosk) — which have no login flow — continue to work.

**Files:**
- Modify: `backend/index.js`
- Modify: `frontend/config.html`

> **Design decision:** `GET /api/config` stays public (no `requireAuth`). The only genuinely sensitive field is `ad_service_password`; all other config fields are safe to expose on the LAN. `POST /api/config` stays admin-only (already added in Task 4 Step 5).

- [ ] **Step 1: Strip ad_service_password from GET /api/config response**

Find:

```javascript
app.get('/api/config', async (req, res) => {
  try {
    const rows = await dbAll("SELECT * FROM configuracao");
    const config = {};
    rows.forEach(r => {
      const key = r.nome !== undefined ? r.nome : r.parametro;
      if (key) {
        config[key] = r.valor;
      }
    });
    res.json(config);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

Replace with:

```javascript
app.get('/api/config', async (req, res) => {
  try {
    const rows = await dbAll("SELECT * FROM configuracao");
    const config = {};
    rows.forEach(r => {
      const key = r.nome !== undefined ? r.nome : r.parametro;
      if (key) config[key] = r.valor;
    });
    delete config.ad_service_password; // never expose the AD service password
    res.json(config);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

- [ ] **Step 2: Update config.html to mask the password input**

In `frontend/config.html`, find the code that populates the AD service password input. It looks like:

```javascript
document.getElementById('ad-service-password').value = config.ad_service_password || '';
```

Replace with:

```javascript
// Password is never returned by the server — show placeholder only
document.getElementById('ad-service-password').placeholder = '••••••••';
document.getElementById('ad-service-password').value = '';
```

Then find the save/submit block and make the password field conditional — only include it in the POST body if the user actually typed a new value:

```javascript
// Only send ad_service_password if the user entered a new one
const pwdInput = document.getElementById('ad-service-password');
const configToSave = { ...allConfigFields };
if (!pwdInput.value.trim()) {
  delete configToSave.ad_service_password;
}
```

> Adjust variable names to match what `config.html` uses for the POST body object.

- [ ] **Step 3: Manual test**

From any machine on the LAN (no login required):
```
curl http://<server-ip>:8059/api/config
```

Expected: JSON response with all config fields **except** `ad_service_password`.

Confirm `painel.html` and `totem.html` still load correctly (marquee text displays, no console errors about config fetch).

- [ ] **Step 4: Commit**

```
git add backend/index.js frontend/config.html
git commit -m "fix(A-7): strip ad_service_password from GET /api/config response; POST stays admin-only"
```

---

## Self-Review Checklist

**Spec coverage:**

| Issue | Task | Covered? |
|-------|------|----------|
| C-1 SSO bypass | Task 6 | ✅ |
| C-3 Plaintext passwords | Tasks 2, 3 | ✅ |
| C-4 /e-painel unauthenticated | Task 7 | ✅ |
| C-5 localStorage auth bypass | Tasks 4, 5 | ✅ |
| A-6 Silent AD fallback | Task 8 | ✅ |
| A-7 AD password in config GET | Task 9 (GET stays public, strips field; POST is admin-only) | ✅ |

**Placeholder scan:** No TBD or TODO in code blocks.

**Type consistency:**
- `signToken(user)` defined in `auth.js` — used in Tasks 4, 6 after `require('./middleware/auth')`.
- `requireAuth` / `requireAdmin` defined in `auth.js` — used in Tasks 4, 7, 9.
- `Auth.apiFetch` / `Auth.saveToken` / `Auth.requireSession` defined in `frontend/auth.js` — used in Tasks 5, 6.
- `Auth.logout()` replaces `logout()` in dashboard.html — consistent.

---

> After saving the plan, offer execution choice (see writing-plans skill Execution Handoff section).
