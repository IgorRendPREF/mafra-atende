# Backend Hardening & Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close authorization holes, fix queue/report correctness bugs, and de-duplicate cross-cutting backend logic — with no change to public (totem/TV) behavior.

**Architecture:** Extract copy-pasted logic into four small modules (`utils/time.js`, `utils/format.js`, `config-cache.js`, `access-control.js`), apply them, then add auth guards and correctness fixes at the route layer.

**Tech Stack:** Node 18+ / Express 5, SQLite3 (`sqlite3` driver), Socket.IO. No build step, no test framework — verification is by booting the server and hitting endpoints with `node --eval` (global `fetch`) and direct SQLite queries.

**Spec:** `docs/superpowers/specs/2026-06-11-backend-hardening-design.md`

---

## File Map

| File | Change |
|---|---|
| `backend/utils/time.js` | **Create** — `getLegacyTime`, `getDisplayDateTime` |
| `backend/utils/format.js` | **Create** — `corSafe` |
| `backend/config-cache.js` | **Create** — `getConfigs` (60s TTL) |
| `backend/access-control.js` | **Create** — `getAllowedAtendimentoIds(usuarioId)` |
| `backend/index.js` | Use `utils/time` + `corSafe`; delete local time helpers |
| `backend/routes/senhas.js` | Use `utils/time`, `corSafe`, `access-control`; A1 guards; B1 classification; B2 atomic call; B4 pause check; O3 redundant require; O4 forward time |
| `backend/routes/atendimentos.js` | Use `config-cache` + `access-control`; A2 guards; export `isGuichePaused` |
| `backend/routes/auth.js` | Use `config-cache`; delete local `getConfigs` |
| `backend/middleware/auth.js` | A3 — resolve JWT secret from env → file → generated |
| `.gitignore` | Add `backend/.jwt-secret` |

**Conventions for verification steps:** "boot the server" means run in one terminal:
```bash
node backend/index.js
```
Stop it with `Get-Process node | Stop-Process -Force` (PowerShell). All `node --eval` checks below assume the server is running on `http://localhost:8059`.

---

## Task 1: Create shared `utils/time.js` and `utils/format.js`

**Files:**
- Create: `backend/utils/time.js`
- Create: `backend/utils/format.js`

- [ ] **Step 1: Create `backend/utils/time.js`**

```js
// Time formatting helpers shared across the backend.

// Legacy HHMMSS string used by the operacao/fila_senha tables.
function getLegacyTime() {
  const d = new Date();
  const hour = String(d.getHours()).padStart(2, '0');
  const min  = String(d.getMinutes()).padStart(2, '0');
  const sec  = String(d.getSeconds()).padStart(2, '0');
  return `${hour}${min}${sec}`;
}

// Human-readable timestamp sent to clients for display.
function getDisplayDateTime() {
  const d = new Date();
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

module.exports = { getLegacyTime, getDisplayDateTime };
```

- [ ] **Step 2: Create `backend/utils/format.js`**

```js
// Formatting guards shared across the backend.

// Service colors (designacao_cor) are stored as names like "AMARELO"/"VERMELHO".
// Some rows could be null; guard so .toLowerCase() never throws and clients
// always get a usable string.
function corSafe(cor) {
  return String(cor || 'cinza').toLowerCase();
}

module.exports = { corSafe };
```

- [ ] **Step 3: Verify both modules load and behave**

Run:
```bash
node --eval "const t=require('./backend/utils/time'); const f=require('./backend/utils/format'); console.log(typeof t.getLegacyTime, typeof t.getDisplayDateTime, f.corSafe('VERMELHO'), f.corSafe(null));"
```
Expected: `function function vermelho cinza`

- [ ] **Step 4: Commit**

```bash
git add backend/utils/time.js backend/utils/format.js
git commit -m "refactor(backend): add shared time + color-format utils"
```

---

## Task 2: Create `config-cache.js`

**Files:**
- Create: `backend/config-cache.js`

- [ ] **Step 1: Create `backend/config-cache.js`**

```js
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

module.exports = { getConfigs };
```

- [ ] **Step 2: Verify it loads and returns an object**

Run:
```bash
node --eval "require('./backend/config-cache').getConfigs().then(c => console.log('keys:', Object.keys(c).length >= 0, typeof c));"
```
Expected: `keys: true object`

- [ ] **Step 3: Commit**

```bash
git add backend/config-cache.js
git commit -m "refactor(backend): extract shared config-cache module"
```

---

## Task 3: Create `access-control.js`

**Files:**
- Create: `backend/access-control.js`

- [ ] **Step 1: Create `backend/access-control.js`**

```js
// Centralizes the AD OU -> allowed atendimento mapping used by the dashboard
// service filters. Returns:
//   null      -> no filtering applies (AD disabled, no usuarioId, or ADMIN)
//   number[]  -> the codigo_atendimento ids this operator may see ([] = none)
const { dbGet, dbAll } = require('./db-helpers');
const { getConfigs } = require('./config-cache');

async function getAllowedAtendimentoIds(usuarioId) {
  const config = await getConfigs();
  if (config.ad_enabled !== '1' || !usuarioId) return null;

  const op = await dbGet("SELECT nome, ous FROM operador WHERE codigo = ?", [usuarioId]);
  if (!op || op.nome.toUpperCase() === 'ADMIN') return null;

  let userOus = [];
  try { userOus = JSON.parse(op.ous || '[]'); } catch (e) { userOus = []; }
  const userOusUpper = userOus.map(ou => ou.toUpperCase().trim()).filter(Boolean);
  if (userOusUpper.length === 0) return [];

  const phs = userOusUpper.map(() => '?').join(',');
  const mappings = await dbAll(
    `SELECT codigo_atendimento FROM config_ad_ou_atendimento WHERE UPPER(ad_ou) IN (${phs})`,
    userOusUpper
  );
  return mappings.map(m => m.codigo_atendimento);
}

module.exports = { getAllowedAtendimentoIds };
```

- [ ] **Step 2: Verify it loads and returns null for the no-arg case**

Run:
```bash
node --eval "require('./backend/access-control').getAllowedAtendimentoIds(undefined).then(r => console.log('no-user result:', r));"
```
Expected: `no-user result: null`

- [ ] **Step 3: Commit**

```bash
git add backend/access-control.js
git commit -m "refactor(backend): extract AD access-control helper"
```

---

## Task 4: Apply time utils + corSafe in `index.js` and `senhas.js` (O1, B3)

**Files:**
- Modify: `backend/index.js`
- Modify: `backend/routes/senhas.js`

- [ ] **Step 1: In `index.js`, add imports near the existing requires (after line 9)**

Find:
```js
const { dbGet, dbAll, dbRun, getLegacyDate } = require('./db-helpers');
```
Add immediately after it:
```js
const { getLegacyTime, getDisplayDateTime } = require('./utils/time');
const { corSafe } = require('./utils/format');
```

- [ ] **Step 2: In `index.js`, delete the local `getLegacyTime` and `getDisplayDateTime`**

Remove these two functions (around lines 89–100):
```js
function getLegacyTime() {
  const d = new Date();
  const hour = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const sec = String(d.getSeconds()).padStart(2, '0');
  return `${hour}${min}${sec}`;
}

function getDisplayDateTime() {
  const d = new Date();
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
```

- [ ] **Step 3: In `index.js`, replace the three `.toLowerCase()` color sites with `corSafe`**

Line ~194: `servico_cor: service.designacao_cor.toLowerCase()` → `servico_cor: corSafe(service.designacao_cor)`
Line ~271: `servico_cor: ticket.servico_cor.toLowerCase(),` → `servico_cor: corSafe(ticket.servico_cor),`
Line ~315: `servico_cor: ticket.servico_cor.toLowerCase(),` → `servico_cor: corSafe(ticket.servico_cor),`

- [ ] **Step 4: In `senhas.js`, add imports after line 6**

Find:
```js
const { broadcastStats, broadcastGuichesAtivos } = require('./atendimentos');
```
Add immediately after it:
```js
const { getLegacyTime, getDisplayDateTime } = require('../utils/time');
const { corSafe } = require('../utils/format');
```

- [ ] **Step 5: In `senhas.js`, delete the local `getLegacyTime` and `getDisplayDateTime` (lines 10–21)**

Remove:
```js
function getLegacyTime() {
  const d = new Date();
  const hour = String(d.getHours()).padStart(2, '0');
  const min  = String(d.getMinutes()).padStart(2, '0');
  const sec  = String(d.getSeconds()).padStart(2, '0');
  return `${hour}${min}${sec}`;
}

function getDisplayDateTime() {
  const d = new Date();
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
```

- [ ] **Step 6: In `senhas.js`, replace the five color `.toLowerCase()` sites with `corSafe`**

Line ~107: `servico_cor: service.designacao_cor.toLowerCase()` → `servico_cor: corSafe(service.designacao_cor)`
Line ~168: `s.servico_cor = s.servico_cor.toLowerCase();` → `s.servico_cor = corSafe(s.servico_cor);`
Line ~189: `ultimas.forEach(s => { s.servico_cor = s.servico_cor.toLowerCase(); });` → `ultimas.forEach(s => { s.servico_cor = corSafe(s.servico_cor); });`
Line ~293: `servico_cor: ticket.servico_cor.toLowerCase(),` → `servico_cor: corSafe(ticket.servico_cor),`
Line ~519: `servico_cor: service.designacao_cor.toLowerCase()` → `servico_cor: corSafe(service.designacao_cor)`

- [ ] **Step 7: Boot the server and confirm clean startup**

Boot the server. Expected lines include:
```
Banco de dados inicializado com sucesso.
[DB] Índices verificados/criados.
Servidor rodando em: http://localhost:8059
```
No `ReferenceError`/`TypeError`. Stop the server.

- [ ] **Step 8: Verify a color-using endpoint still works**

Boot the server, then run:
```bash
node --eval "fetch('http://localhost:8059/api/senhas/ultimas').then(r=>r.json()).then(d=>console.log('ultimas ok, count:', d.length, 'sample cor:', d[0] && d[0].servico_cor)).catch(e=>console.log('ERR',e.message));"
```
Expected: `ultimas ok, count: <n> sample cor: <lowercase-name-or-undefined>` (no crash). Stop the server.

- [ ] **Step 9: Commit**

```bash
git add backend/index.js backend/routes/senhas.js
git commit -m "refactor(backend): use shared time utils + corSafe guard for service colors (O1, B3)"
```

---

## Task 5: Apply config-cache + access-control; remove dup (O2, O3)

**Files:**
- Modify: `backend/routes/auth.js`
- Modify: `backend/routes/atendimentos.js`
- Modify: `backend/routes/senhas.js`

- [ ] **Step 1: In `auth.js`, import shared `getConfigs` and delete the local copy**

Add after line 6 (`const { signToken, ... } = require('../middleware/auth');`):
```js
const { getConfigs } = require('../config-cache');
```
Then delete the local cache block (lines ~119–137):
```js
// [M-1] Config cache — avoids SELECT * on every request (local copy; index.js has its own)
let _configCache = null;
let _configCacheTime = 0;
const CONFIG_CACHE_TTL = 60_000; // 60 seconds

async function getConfigs() {
  if (_configCache && (Date.now() - _configCacheTime) < CONFIG_CACHE_TTL) {
    return _configCache;
  }
  const rows = await dbAll("SELECT * FROM configuracao");
  const config = {};
  rows.forEach(r => {
    const key = r.nome !== undefined ? r.nome : r.parametro;
    if (key) config[key] = r.valor;
  });
  _configCache = config;
  _configCacheTime = Date.now();
  return config;
}
```

- [ ] **Step 2: In `atendimentos.js`, import shared helpers and delete the local config cache**

Add after line 4 (`const { requireAuth } = require('../middleware/auth');`):
```js
const { getConfigs } = require('../config-cache');
const { getAllowedAtendimentoIds } = require('../access-control');
```
Then delete the local cache block (lines ~6–24):
```js
// [M-1] Config cache — mirrors the one in index.js (same TTL, local to this module)
let _configCache = null;
let _configCacheTime = 0;
const CONFIG_CACHE_TTL = 60_000; // 60 seconds

async function getConfigs() {
  if (_configCache && (Date.now() - _configCacheTime) < CONFIG_CACHE_TTL) {
    return _configCache;
  }
  const rows = await dbAll("SELECT * FROM configuracao");
  const config = {};
  rows.forEach(r => {
    const key = r.nome !== undefined ? r.nome : r.parametro;
    if (key) config[key] = r.valor;
  });
  _configCache = config;
  _configCacheTime = Date.now();
  return config;
}
```
Note: `getConfigs` is still imported above and used by `POST /atendimentos`/etc.; keep the import even though the local definition is gone.

- [ ] **Step 3: In `atendimentos.js` `GET /atendimentos`, replace the AD filter block**

Find (lines ~100–124):
```js
    const config = await getConfigs();
    if (config.ad_enabled === '1' && usuarioId) {
      const op = await dbGet("SELECT nome, ous FROM operador WHERE codigo = ?", [usuarioId]);
      if (op && op.nome.toUpperCase() !== 'ADMIN') {
        let userOus = [];
        try {
          userOus = JSON.parse(op.ous || '[]');
        } catch (e) {
          userOus = [];
        }

        const userOusUpper = userOus.map(ou => ou.toUpperCase().trim());
        if (userOusUpper.length > 0) {
          const placeholders = userOusUpper.map(() => '?').join(',');
          const allowedMappings = await dbAll(
            `SELECT codigo_atendimento FROM config_ad_ou_atendimento WHERE UPPER(ad_ou) IN (${placeholders})`,
            userOusUpper
          );
          const allowedIds = allowedMappings.map(m => m.codigo_atendimento);
          atendimentos = atendimentos.filter(a => allowedIds.includes(a.id));
        } else {
          atendimentos = [];
        }
      }
    }
```
Replace with:
```js
    const allowed = await getAllowedAtendimentoIds(usuarioId);
    if (allowed !== null) {
      atendimentos = atendimentos.filter(a => allowed.includes(a.id));
    }
```

- [ ] **Step 4: In `atendimentos.js` `GET /atendimentos/agrupados`, replace the AD filter block**

Find (lines ~285–304):
```js
    const config = await getConfigs();
    if (config.ad_enabled === '1' && usuarioId) {
      const op = await dbGet("SELECT nome, ous FROM operador WHERE codigo = ?", [usuarioId]);
      if (op && op.nome.toUpperCase() !== 'ADMIN') {
        let userOus = [];
        try { userOus = JSON.parse(op.ous || '[]'); } catch (e) { userOus = []; }
        const userOusUpper = userOus.map(ou => ou.toUpperCase().trim());
        if (userOusUpper.length > 0) {
          const placeholders = userOusUpper.map(() => '?').join(',');
          const allowedMappings = await dbAll(
            `SELECT codigo_atendimento FROM config_ad_ou_atendimento WHERE UPPER(ad_ou) IN (${placeholders})`,
            userOusUpper
          );
          const allowedIds = allowedMappings.map(m => m.codigo_atendimento);
          all = all.filter(a => allowedIds.includes(a.id));
        } else {
          all = [];
        }
      }
    }
```
Replace with:
```js
    const allowed = await getAllowedAtendimentoIds(usuarioId);
    if (allowed !== null) {
      all = all.filter(a => allowed.includes(a.id));
    }
```

- [ ] **Step 5: In `senhas.js` `GET /senhas/espera`, replace the inline AD filter + remove redundant require (O2, O3)**

Find (lines ~135–163):
```js
    // [M-2] AD filter
    if (usuarioId) {
      const { dbGet: dGet, dbAll: dAll } = require('../db-helpers');
      const configRows = await dbAll("SELECT * FROM configuracao");
      const config = {};
      configRows.forEach(r => {
        const key = r.nome !== undefined ? r.nome : r.parametro;
        if (key) config[key] = r.valor;
      });
      if (config.ad_enabled === '1') {
        const op = await dbGet("SELECT nome, ous FROM operador WHERE codigo = ?", [usuarioId]);
        if (op && op.nome.toUpperCase() !== 'ADMIN') {
          let userOus = [];
          try { userOus = JSON.parse(op.ous || '[]'); } catch (e) { userOus = []; }
          const userOusUpper = userOus.map(ou => ou.toUpperCase().trim());
          if (userOusUpper.length === 0) return res.json([]);
          const phs = userOusUpper.map(() => '?').join(',');
          const mappings = await dbAll(
            `SELECT codigo_atendimento FROM config_ad_ou_atendimento WHERE UPPER(ad_ou) IN (${phs})`,
            userOusUpper
          );
          const allowedIds = mappings.map(m => m.codigo_atendimento);
          if (allowedIds.length === 0) return res.json([]);
          const idPhs = allowedIds.map(() => '?').join(',');
          query += ` AND s.codigo_atendimento IN (${idPhs})`;
          params = allowedIds;
        }
      }
    }
```
Replace with:
```js
    // [M-2] AD filter (centralized)
    const allowed = await getAllowedAtendimentoIds(usuarioId);
    if (allowed !== null) {
      if (allowed.length === 0) return res.json([]);
      const idPhs = allowed.map(() => '?').join(',');
      query += ` AND s.codigo_atendimento IN (${idPhs})`;
      params = allowed;
    }
```

- [ ] **Step 6: In `senhas.js`, add the `getAllowedAtendimentoIds` import after line 6**

After the imports added in Task 4 Step 4, add:
```js
const { getAllowedAtendimentoIds } = require('../access-control');
```

- [ ] **Step 7: Boot and verify the service-list endpoints still return data**

Boot the server, then run:
```bash
node --eval "Promise.all([fetch('http://localhost:8059/api/atendimentos').then(r=>r.json()),fetch('http://localhost:8059/api/atendimentos/agrupados').then(r=>r.json())]).then(([a,g])=>console.log('atendimentos:',a.length,'agrupados:',g.length)).catch(e=>console.log('ERR',e.message));"
```
Expected: `atendimentos: <n>` and `agrupados: <m>` with n,m > 0 (no AD filtering when no usuarioId). Stop the server.

- [ ] **Step 8: Commit**

```bash
git add backend/routes/auth.js backend/routes/atendimentos.js backend/routes/senhas.js
git commit -m "refactor(backend): centralize config-cache + AD access-control; drop dup (O2, O3)"
```

---

## Task 6: Harden the JWT secret (A3)

**Files:**
- Modify: `backend/middleware/auth.js`
- Modify: `.gitignore`

- [ ] **Step 1: Replace the secret declaration in `middleware/auth.js`**

Find (lines 1–4):
```js
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || '727e85123ab6fdd421f381350f99db5c68442bd4f33819f1433f9b784b086c32';
const JWT_EXPIRY = '12h';
```
Replace with:
```js
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Resolve the JWT signing secret without ever hardcoding it:
//   1) JWT_SECRET env var, if set
//   2) backend/.jwt-secret file, if present
//   3) otherwise generate a random secret and persist it to that file
function resolveJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;

  const secretPath = path.join(__dirname, '..', '.jwt-secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing) return existing;
    }
  } catch (e) { /* fall through to generation */ }

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
    console.log('[Auth] JWT_SECRET não definido; segredo aleatório gerado e salvo em backend/.jwt-secret');
  } catch (e) {
    console.warn('[Auth] Falha ao persistir segredo JWT; usando segredo em memória (tokens invalidam ao reiniciar):', e.message);
  }
  return generated;
}

const JWT_SECRET = resolveJwtSecret();
const JWT_EXPIRY = '12h';
```

- [ ] **Step 2: Add the secret file to `.gitignore`**

Append a line to `.gitignore`:
```
backend/.jwt-secret
```

- [ ] **Step 3: Verify the secret file is generated on boot (no env var)**

Ensure no `JWT_SECRET` env var is set, delete any existing file first:
```bash
node --eval "const fs=require('fs');try{fs.unlinkSync('backend/.jwt-secret')}catch(e){};console.log('cleared');"
```
Boot the server. Expected log line:
```
[Auth] JWT_SECRET não definido; segredo aleatório gerado e salvo em backend/.jwt-secret
```
Then verify the file exists and git ignores it:
```bash
node --eval "console.log('exists:', require('fs').existsSync('backend/.jwt-secret'));"
git status --short backend/.jwt-secret
```
Expected: `exists: true` and **no** output from `git status` (ignored). Stop the server.

- [ ] **Step 4: Verify login still issues a working token**

Boot the server, then run (replace creds with a known operator if different):
```bash
node --eval "fetch('http://localhost:8059/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario:'SEU.USUARIO',senha:'SUA_SENHA'})}).then(r=>r.json()).then(d=>console.log('login success:',d.success,'has token:',!!d.token)).catch(e=>console.log('ERR',e.message));"
```
Expected: `login success: true has token: true`. Stop the server.

- [ ] **Step 5: Commit**

```bash
git add backend/middleware/auth.js .gitignore
git commit -m "fix(security): resolve JWT secret from env/file/generated; remove hardcoded fallback (A3)"
```

---

## Task 7: Protect operator queue actions (A1)

**Files:**
- Modify: `backend/routes/senhas.js`

- [ ] **Step 1: Import `requireAuth` in `senhas.js`**

After the imports added earlier, add:
```js
const { requireAuth } = require('../middleware/auth');
```

- [ ] **Step 2: Add `requireAuth` to the seven operator routes**

Add `requireAuth` as the second argument to each of these route definitions (leave `gerar`, `ultimas`, `guiches-ativos` untouched):

```js
router.get('/senhas/espera', requireAuth, async (req, res) => {
router.post('/senhas/chamar-proxima', requireAuth, async (req, res) => {
router.post('/senhas/chamar-novamente', requireAuth, async (req, res) => {
router.post('/senhas/iniciar-atendimento', requireAuth, async (req, res) => {
router.post('/senhas/concluir', requireAuth, async (req, res) => {
router.post('/senhas/ausente', requireAuth, async (req, res) => {
router.post('/senhas/encaminhar', requireAuth, async (req, res) => {
```

- [ ] **Step 3: Verify protected endpoints reject anonymous calls and public ones still work**

Boot the server, then run:
```bash
node --eval "(async()=>{const prot=await fetch('http://localhost:8059/api/senhas/chamar-proxima',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const pub=await fetch('http://localhost:8059/api/senhas/guiches-ativos');console.log('chamar-proxima (no token):',prot.status,'| guiches-ativos (public):',pub.status);})();"
```
Expected: `chamar-proxima (no token): 401 | guiches-ativos (public): 200`. Stop the server.

- [ ] **Step 4: Verify an authenticated operator call is accepted**

Boot the server, then run (logs in, then calls with the token):
```bash
node --eval "(async()=>{const l=await(await fetch('http://localhost:8059/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario:'SEU.USUARIO',senha:'SUA_SENHA'})})).json();const r=await fetch('http://localhost:8059/api/senhas/espera?usuarioId='+l.user.id,{headers:{Authorization:'Bearer '+l.token}});console.log('espera with token:',r.status);})();"
```
Expected: `espera with token: 200`. Stop the server.

- [ ] **Step 5: Commit**

```bash
git add backend/routes/senhas.js
git commit -m "fix(security): require auth on operator queue actions (A1)"
```

---

## Task 8: Protect the service catalog (A2)

**Files:**
- Modify: `backend/routes/atendimentos.js`

- [ ] **Step 1: Import `requireAdmin` in `atendimentos.js`**

Change line 4 from:
```js
const { requireAuth } = require('../middleware/auth');
```
to:
```js
const { requireAuth, requireAdmin } = require('../middleware/auth');
```

- [ ] **Step 2: Add guards to the catalog routes**

Apply these middleware (leave `GET /atendimentos`, `GET /atendimentos/publicos`, `GET /atendimentos/agrupados`, `GET /stats/hoje`, `GET /guiche/status` public):

```js
router.get('/servicos', requireAuth, async (req, res) => {
router.post('/servicos', requireAdmin, async (req, res) => {
router.delete('/servicos/:id', requireAdmin, async (req, res) => {
router.post('/atendimentos', requireAdmin, async (req, res) => {
router.delete('/atendimentos/:id', requireAdmin, async (req, res) => {
```

- [ ] **Step 3: Verify anonymous catalog mutations are rejected**

Boot the server, then run:
```bash
node --eval "(async()=>{const post=await fetch('http://localhost:8059/api/servicos',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const del=await fetch('http://localhost:8059/api/servicos/999999',{method:'DELETE'});const getList=await fetch('http://localhost:8059/api/servicos');console.log('POST /servicos:',post.status,'| DELETE /servicos:',del.status,'| GET /servicos:',getList.status);})();"
```
Expected: `POST /servicos: 401 | DELETE /servicos: 401 | GET /servicos: 401` (all require auth/admin). Stop the server.

- [ ] **Step 4: Verify the totem's public service list still works**

Boot the server, then run:
```bash
node --eval "fetch('http://localhost:8059/api/atendimentos/publicos').then(r=>console.log('publicos:',r.status)).catch(e=>console.log('ERR',e.message));"
```
Expected: `publicos: 200`. Stop the server.

- [ ] **Step 5: Commit**

```bash
git add backend/routes/atendimentos.js
git commit -m "fix(security): require admin for service catalog mutations (A2)"
```

---

## Task 9: Honor the operator's classification (B1)

**Files:**
- Modify: `backend/routes/senhas.js`

- [ ] **Step 1: Add a classification map near the top of `senhas.js` (after the imports)**

```js
// Dashboard sends classificacao as text; operacao.classificacao is INTEGER.
// Map the known labels to stable ids (0 = unknown/unset).
const CLASSIFICACAO_IDS = {
  'SUPORTE GERAL': 1,
  'INFORMAÇÃO/ORIENTAÇÃO': 2,
  'PAGAMENTO/RECEBIMENTO': 3,
  'RECLAMAÇÃO/SUGESTÃO': 4,
  'OUTROS': 5,
};
function classificacaoToId(value) {
  if (value == null) return 0;
  const asNum = parseInt(value, 10);
  if (!Number.isNaN(asNum)) return asNum; // already numeric
  return CLASSIFICACAO_IDS[String(value).trim().toUpperCase()] || 0;
}
```

- [ ] **Step 2: Use the real classification in `POST /senhas/concluir`**

Find (lines ~411–414):
```js
      await dbRun(
        "UPDATE operacao SET codigo_operacao = 2, tempo_atendimento = ?, classificacao = ? WHERE codigo = ?",
        [tempoAtendimento, 1, op.codigo]
      );
```
Replace with:
```js
      await dbRun(
        "UPDATE operacao SET codigo_operacao = 2, tempo_atendimento = ?, classificacao = ? WHERE codigo = ?",
        [tempoAtendimento, classificacaoToId(classificacao), op.codigo]
      );
```
(`classificacao` is already destructured from `req.body` at the top of the handler.)

- [ ] **Step 3: Verify a concluded ticket stores the mapped classification**

Boot the server. Then run this script: it logs in, generates a ticket, calls it, concludes it with "Reclamação/Sugestão", and reads back the stored value (expects `4`):
```bash
node --eval "(async()=>{const b='http://localhost:8059';const L=await(await fetch(b+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario:'SEU.USUARIO',senha:'SUA_SENHA'})})).json();const H={'Content-Type':'application/json',Authorization:'Bearer '+L.token};const svc=(await(await fetch(b+'/api/atendimentos/publicos')).json())[0];const g=await(await fetch(b+'/api/senhas/gerar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({atendimentoId:svc.id})})).json();const senha=g.ticket.identificador;const c=await(await fetch(b+'/api/senhas/chamar-proxima',{method:'POST',headers:H,body:JSON.stringify({operadorId:L.user.id,guiche:'99',atendimentosIds:[svc.id]})})).json();await fetch(b+'/api/senhas/concluir',{method:'POST',headers:H,body:JSON.stringify({ticketId:c.ticket.id,classificacao:'Reclamação/Sugestão'})});const sqlite3=require('sqlite3');const db=new sqlite3.Database('backend/epainel.db');db.get('SELECT classificacao FROM operacao WHERE senha=? ORDER BY codigo DESC LIMIT 1',[senha],(e,r)=>{console.log('stored classificacao:',r&&r.classificacao,'(expected 4)');db.close();});})();"
```
Expected: `stored classificacao: 4 (expected 4)`. Stop the server.

- [ ] **Step 4: Commit**

```bash
git add backend/routes/senhas.js
git commit -m "fix(reports): store the operator's real classification on conclude (B1)"
```

---

## Task 10: Make call-next atomic (B2)

**Files:**
- Modify: `backend/routes/senhas.js`

- [ ] **Step 1: Replace the select-then-claim section of `POST /senhas/chamar-proxima`**

Find (lines ~226–253):
```js
    const placeholders = atendimentosIds.map(() => '?').join(',');

    // Find next ticket in fila_senha — preferential first, then by arrival order
    const ticket = await dbGet(`
      SELECT s.*, a.nome_principal as servico_nome, a.designacao_cor as servico_cor
      FROM fila_senha s
      JOIN atendimento a ON s.codigo_atendimento = a.codigo
      WHERE s.disponivel = 1 AND s.chamado = 0 AND s.excluido = 0 AND s.codigo_atendimento IN (${placeholders})
      ORDER BY s.preferencial DESC, s.codigo ASC
      LIMIT 1
    `, atendimentosIds);

    if (!ticket) {
      return res.json({ success: false, message: 'Nenhuma senha na fila de espera.' });
    }

    const today = getLegacyDate();
    const nowTime = getLegacyTime();

    // 1. Get Operator name
    const operator = await dbGet("SELECT nome FROM operador WHERE codigo = ?", [operadorId]);
    const operatorName = operator ? operator.nome : 'OPERADOR';

    // 2. Update active queue: fila_senha
    await dbRun(
      "UPDATE fila_senha SET chamado = 1, chamado_guiche = ?, chamado_operador = ? WHERE codigo = ?",
      [String(guiche), operatorName, ticket.codigo]
    );
```
Replace with:
```js
    const placeholders = atendimentosIds.map(() => '?').join(',');

    const today = getLegacyDate();
    const nowTime = getLegacyTime();

    // 1. Get Operator name (before the transaction)
    const operator = await dbGet("SELECT nome FROM operador WHERE codigo = ?", [operadorId]);
    const operatorName = operator ? operator.nome : 'OPERADOR';

    // 2. Atomically select the next ticket and claim it (B2).
    //    BEGIN IMMEDIATE serializes the select+update so two guichês can never
    //    grab the same senha.
    let ticket = null;
    await new Promise((resolve, reject) => {
      db.serialize(() => {
        db.run('BEGIN IMMEDIATE', (err) => { if (err) return reject(err); });
        db.get(`
          SELECT s.*, a.nome_principal as servico_nome, a.designacao_cor as servico_cor
          FROM fila_senha s
          JOIN atendimento a ON s.codigo_atendimento = a.codigo
          WHERE s.disponivel = 1 AND s.chamado = 0 AND s.excluido = 0 AND s.codigo_atendimento IN (${placeholders})
          ORDER BY s.preferencial DESC, s.codigo ASC
          LIMIT 1
        `, atendimentosIds, (selErr, row) => {
          if (selErr) { db.run('ROLLBACK'); return reject(selErr); }
          if (!row) { db.run('COMMIT', () => resolve()); return; }
          db.run(
            "UPDATE fila_senha SET chamado = 1, chamado_guiche = ?, chamado_operador = ? WHERE codigo = ?",
            [String(guiche), operatorName, row.codigo],
            (updErr) => {
              if (updErr) { db.run('ROLLBACK'); return reject(updErr); }
              db.run('COMMIT', (comErr) => { if (comErr) return reject(comErr); ticket = row; resolve(); });
            }
          );
        });
      });
    });

    if (!ticket) {
      return res.json({ success: false, message: 'Nenhuma senha na fila de espera.' });
    }
```
The rest of the handler (the `operacao` history update using `ticket.senha`, the `resultTicket` object, and the broadcasts) stays unchanged and runs after this block.

- [ ] **Step 2: Verify two concurrent calls never claim the same senha**

Boot the server. This script logs in, generates 2 tickets for one service, then fires two `chamar-proxima` calls in parallel and prints the two returned senhas:
```bash
node --eval "(async()=>{const b='http://localhost:8059';const L=await(await fetch(b+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario:'SEU.USUARIO',senha:'SUA_SENHA'})})).json();const H={'Content-Type':'application/json',Authorization:'Bearer '+L.token};const svc=(await(await fetch(b+'/api/atendimentos/publicos')).json())[0];await fetch(b+'/api/senhas/gerar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({atendimentoId:svc.id})});await fetch(b+'/api/senhas/gerar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({atendimentoId:svc.id})});const call=()=>fetch(b+'/api/senhas/chamar-proxima',{method:'POST',headers:H,body:JSON.stringify({operadorId:L.user.id,guiche:'99',atendimentosIds:[svc.id]})}).then(r=>r.json());const [a,c]=await Promise.all([call(),call()]);const sa=a.ticket&&a.ticket.identificador,sc=c.ticket&&c.ticket.identificador;console.log('senha A:',sa,'| senha B:',sc,'| distinct:',sa!==sc);})();"
```
Expected: two **different** senhas and `distinct: true` (never the same senha twice). Stop the server.

- [ ] **Step 3: Commit**

```bash
git add backend/routes/senhas.js
git commit -m "fix(queue): make chamar-proxima atomic via BEGIN IMMEDIATE (B2)"
```

---

## Task 11: Enforce pause (B4) + real forward time (O4)

**Files:**
- Modify: `backend/routes/atendimentos.js`
- Modify: `backend/routes/senhas.js`

- [ ] **Step 1: Export `isGuichePaused` from `atendimentos.js`**

After the existing exports at the bottom of the file:
```js
module.exports.pausedGuiches          = pausedGuiches;
```
add:
```js
module.exports.isGuichePaused = (guiche) => pausedGuiches.has(String(guiche));
```

- [ ] **Step 2: Import and use `isGuichePaused` in `senhas.js`**

Change the existing import (line ~6) from:
```js
const { broadcastStats, broadcastGuichesAtivos } = require('./atendimentos');
```
to:
```js
const { broadcastStats, broadcastGuichesAtivos, isGuichePaused } = require('./atendimentos');
```

Then in `POST /senhas/chamar-proxima`, right after the existing input guard:
```js
    if (!atendimentosIds || atendimentosIds.length === 0) {
      return res.status(400).json({ error: 'Nenhum serviço selecionado' });
    }
```
add:
```js
    if (isGuichePaused(guiche)) {
      return res.status(409).json({ success: false, message: 'Guichê pausado. Retome para chamar a próxima senha.' });
    }
```
(Keep the existing 400-guard text exactly as it already is in the file; only insert the new 409 block after it.)

- [ ] **Step 3: Compute the real forward time in `POST /senhas/encaminhar` (O4)**

Find (lines ~472–478):
```js
    const op = await dbGet("SELECT codigo FROM operacao WHERE senha = ? ORDER BY codigo DESC LIMIT 1", [queueTicket.senha]);
    if (op) {
      await dbRun(
        "UPDATE operacao SET codigo_operacao = 2, tempo_atendimento = 10 WHERE codigo = ?",
        [op.codigo]
      );
    }
```
Replace with:
```js
    const op = await dbGet("SELECT * FROM operacao WHERE senha = ? ORDER BY codigo DESC LIMIT 1", [queueTicket.senha]);
    if (op) {
      let tempoAtendimento = 0;
      try {
        const startDt = new Date(`${op.data_atendimento || op.data_chamada}T${(op.hora_atendimento || op.hora_chamada).substring(0,2)}:${(op.hora_atendimento || op.hora_chamada).substring(2,4)}:${(op.hora_atendimento || op.hora_chamada).substring(4,6)}`);
        tempoAtendimento = Math.max(0, Math.floor((new Date() - startDt) / 1000));
      } catch (e) {
        tempoAtendimento = 10; // fallback (previous fixed value)
      }
      await dbRun(
        "UPDATE operacao SET codigo_operacao = 2, tempo_atendimento = ? WHERE codigo = ?",
        [tempoAtendimento, op.codigo]
      );
    }
```

- [ ] **Step 4: Verify a paused guichê cannot call next**

Boot the server. This script logs in, pauses guichê 77, attempts a call (expects 409), resumes, then confirms the pause is cleared:
```bash
node --eval "(async()=>{const b='http://localhost:8059';const L=await(await fetch(b+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario:'SEU.USUARIO',senha:'SUA_SENHA'})})).json();const H={'Content-Type':'application/json',Authorization:'Bearer '+L.token};const svc=(await(await fetch(b+'/api/atendimentos/publicos')).json())[0];await fetch(b+'/api/guiche/pausar',{method:'POST',headers:H,body:JSON.stringify({guiche:'77',motivo:'Teste'})});const paused=await fetch(b+'/api/senhas/chamar-proxima',{method:'POST',headers:H,body:JSON.stringify({operadorId:L.user.id,guiche:'77',atendimentosIds:[svc.id]})});await fetch(b+'/api/guiche/retomar',{method:'POST',headers:H,body:JSON.stringify({guiche:'77'})});console.log('call while paused:',paused.status,'(expected 409)');})();"
```
Expected: `call while paused: 409 (expected 409)`. Stop the server.

- [ ] **Step 5: Commit**

```bash
git add backend/routes/atendimentos.js backend/routes/senhas.js
git commit -m "fix(queue): block calling on paused guichê (B4) + real forward time (O4)"
```

---

## Task 12: Full smoke test

**Files:** None (verification only)

- [ ] **Step 1: Boot the server and confirm clean startup**

Boot the server. Expected: startup lines with no errors; `.jwt-secret` already present (not regenerated).

- [ ] **Step 2: Public surface (no token) — all 200**

```bash
node --eval "(async()=>{const b='http://localhost:8059';const eps=['/api/atendimentos','/api/atendimentos/publicos','/api/senhas/ultimas','/api/senhas/guiches-ativos','/api/stats/hoje','/api/config','/api/guiche/status'];for(const e of eps){const r=await fetch(b+e);console.log(e,r.status);}})();"
```
Expected: every line ends with `200`.

- [ ] **Step 3: Protected surface (no token) — all 401/403**

```bash
node --eval "(async()=>{const b='http://localhost:8059';const posts=['/api/senhas/chamar-proxima','/api/senhas/concluir','/api/senhas/ausente','/api/senhas/encaminhar','/api/senhas/chamar-novamente','/api/senhas/iniciar-atendimento','/api/servicos'];for(const e of posts){const r=await fetch(b+e,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});console.log(e,r.status);}const esp=await fetch(b+'/api/senhas/espera');console.log('/api/senhas/espera',esp.status);})();"
```
Expected: each ends with `401` (or `403` for `/api/servicos` if a non-admin token were used; anonymous = 401).

- [ ] **Step 4: Authenticated operator flow — generate → call → conclude**

```bash
node --eval "(async()=>{const b='http://localhost:8059';const L=await(await fetch(b+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario:'SEU.USUARIO',senha:'SUA_SENHA'})})).json();const H={'Content-Type':'application/json',Authorization:'Bearer '+L.token};const svc=(await(await fetch(b+'/api/atendimentos/publicos')).json())[0];await fetch(b+'/api/senhas/gerar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({atendimentoId:svc.id})});const c=await(await fetch(b+'/api/senhas/chamar-proxima',{method:'POST',headers:H,body:JSON.stringify({operadorId:L.user.id,guiche:'88',atendimentosIds:[svc.id]})})).json();const done=await(await fetch(b+'/api/senhas/concluir',{method:'POST',headers:H,body:JSON.stringify({ticketId:c.ticket.id,classificacao:'Outros'})})).json();console.log('called:',!!c.ticket,'concluded:',done.success);})();"
```
Expected: `called: true concluded: true`.

- [ ] **Step 5: Stop the server**

```bash
Get-Process node | Stop-Process -Force
```

- [ ] **Step 6 (optional): If a browser check is desired**

Log into `http://localhost:8059/dashboard.html` as an operator with assigned services and confirm: call next works, conclude with a classification works, and the TV (`painel.html`) + totem (`totem.html`) still display/generate without login.
