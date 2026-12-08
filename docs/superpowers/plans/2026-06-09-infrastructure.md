# Infrastructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add daily automated DB backup (I1) and split the 2000+ line `backend/index.js` into focused route modules (I3).

**Architecture:**
- I1: `node-cron` job in `scripts/backup.js` copies `epainel.db` to `backups/epainel_YYYY-MM-DD.db` at 02:00 daily, keeps last 7.
- I3: Extract 6 route groups + socket service + db-helpers from `index.js`. Each route file is a plain Express `Router`. `index.js` becomes a thin bootstrap: imports, middleware, mounts routers, starts server.

**Tech Stack:** `node-cron`, `fs`, `path`, Node.js built-ins. No new DB schema changes.

---

## File Map

**I1 — Backup:**
| File | Changes |
|---|---|
| `scripts/backup.js` | Create: cron job + DB copy logic |
| `backend/index.js` | Require + start backup job |
| `package.json` | Add `node-cron` dependency |

**I3 — Modularization:**
| File | Changes |
|---|---|
| `backend/db-helpers.js` | Create: `dbGet`, `dbAll`, `dbRun`, `getLegacyDate` |
| `backend/routes/auth.js` | Create: login, logout, user endpoints |
| `backend/routes/atendimentos.js` | Create: /api/atendimentos, /api/servicos, /api/guiche/* |
| `backend/routes/senhas.js` | Create: /api/senhas/*, chamar-senha logic |
| `backend/routes/config.js` | Create: /api/config, /api/operadores, /api/stats |
| `backend/routes/relatorios.js` | Create: /api/relatorios/* |
| `backend/routes/satisfacao.js` | Create: /api/satisfacao |
| `backend/services/socket.js` | Create: socket.io init + event handlers |
| `backend/index.js` | Reduce to ~80 lines: imports + middleware + mount routers + server start |

---

## I1: Daily DB Backup

### Task 1: Install node-cron

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Install the package**

```bash
npm install node-cron
```

- [ ] **Step 2: Verify it's in `package.json`**

```bash
node -e "const p = require('./package.json'); console.log(p.dependencies['node-cron'])"
```

Expected: version string like `"^3.0.3"`.

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add node-cron dependency for scheduled backup"
```

---

### Task 2: Create backup script

**Files:**
- Create: `scripts/backup.js`

- [ ] **Step 1: Create `scripts/` directory if needed**

```bash
mkdir -p scripts
```

- [ ] **Step 2: Create `scripts/backup.js`**

```js
const cron = require('node-cron');
const path = require('path');
const fs   = require('fs');

const DB_PATH      = path.resolve(__dirname, '../epainel.db');
const BACKUP_DIR   = path.resolve(__dirname, '../backups');
const MAX_BACKUPS  = 7;

function runBackup() {
  if (!fs.existsSync(DB_PATH)) {
    console.error('[backup] DB not found:', DB_PATH);
    return;
  }
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const stamp = new Date().toISOString().slice(0, 10);
  const dest  = path.join(BACKUP_DIR, `epainel_${stamp}.db`);

  fs.copyFileSync(DB_PATH, dest);
  console.log(`[backup] Copied ${DB_PATH} → ${dest}`);

  // Prune: keep only the last MAX_BACKUPS files sorted by name (ISO dates sort correctly)
  const files = fs.readdirSync(BACKUP_DIR)
    .filter(f => f.startsWith('epainel_') && f.endsWith('.db'))
    .sort();
  while (files.length > MAX_BACKUPS) {
    const old = path.join(BACKUP_DIR, files.shift());
    fs.unlinkSync(old);
    console.log(`[backup] Pruned old backup: ${old}`);
  }
}

// Schedule: 02:00 every day
cron.schedule('0 2 * * *', runBackup, { timezone: 'America/Sao_Paulo' });

console.log('[backup] Scheduled daily backup at 02:00 America/Sao_Paulo');

module.exports = { runBackup };
```

- [ ] **Step 3: Test the backup function manually**

```bash
node -e "const { runBackup } = require('./scripts/backup'); runBackup();"
```

Expected output:
```
[backup] Copied /path/to/epainel.db → /path/to/backups/epainel_YYYY-MM-DD.db
```

Verify the file exists:
```bash
ls backups/
# Expected: epainel_YYYY-MM-DD.db
```

- [ ] **Step 4: Commit**

```bash
git add scripts/backup.js
git commit -m "feat(infra): daily DB backup script with 7-file rotation (I1)"
```

---

### Task 3: Wire backup into server startup

**Files:**
- Modify: `backend/index.js`

- [ ] **Step 1: Require and start backup job**

Find the top of `backend/index.js` (the `require` block). Add:

```js
require('../scripts/backup'); // starts cron schedule
```

This line should go after the other requires. The cron job starts when the module is loaded. No further wiring needed — `node-cron` keeps itself alive.

- [ ] **Step 2: Add `backups/` to `.gitignore`**

Open `.gitignore` (create if missing). Add:
```
backups/
```

- [ ] **Step 3: Restart server and verify startup log**

```bash
node backend/index.js
```

Expected log line:
```
[backup] Scheduled daily backup at 02:00 America/Sao_Paulo
```

- [ ] **Step 4: Commit**

```bash
git add backend/index.js .gitignore
git commit -m "feat(infra): start backup cron job on server startup"
```

---

## I3: Modularize `index.js`

> **Warning:** This is a refactor of the entire backend. Do it in one branch, test thoroughly before merging. The API surface must remain 100% identical — no endpoint paths, response shapes, or behaviors change.

### Task 4: Extract `db-helpers.js`

**Files:**
- Create: `backend/db-helpers.js`
- Modify: `backend/index.js`

- [ ] **Step 1: Create `backend/db-helpers.js`**

Find these four utilities in `index.js`: `dbGet`, `dbAll`, `dbRun`, `getLegacyDate` (and the `db` SQLite connection). Extract them:

```js
const sqlite3 = require('sqlite3').verbose();
const path    = require('path');

const db = new sqlite3.Database(path.resolve(__dirname, '../epainel.db'));

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
  });
}

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
  });
}

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) { err ? reject(err) : resolve(this); });
  });
}

function getLegacyDate() {
  const now = new Date();
  const d = String(now.getDate()).padStart(2, '0');
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const y = now.getFullYear();
  return `${d}/${m}/${y}`;
}

module.exports = { db, dbGet, dbAll, dbRun, getLegacyDate };
```

Note: copy the exact implementations from `index.js` — do not modify logic.

- [ ] **Step 2: Replace inline definitions in `index.js` with require**

In `index.js`, remove the `sqlite3` initialization and the 4 function definitions. Add at the top:

```js
const { db, dbGet, dbAll, dbRun, getLegacyDate } = require('./db-helpers');
```

- [ ] **Step 3: Verify server starts**

```bash
node backend/index.js
```

Expected: no errors, server starts on port 8059.

- [ ] **Step 4: Quick smoke test**

```bash
curl -s http://localhost:8059/api/config
```

Expected: JSON config object (not an error).

- [ ] **Step 5: Commit**

```bash
git add backend/db-helpers.js backend/index.js
git commit -m "refactor(backend): extract db-helpers (dbGet, dbAll, dbRun, getLegacyDate)"
```

---

### Task 5: Extract auth routes

**Files:**
- Create: `backend/routes/auth.js`
- Modify: `backend/index.js`

- [ ] **Step 1: Identify auth routes in `index.js`**

Routes to move: `POST /api/login`, `POST /api/logout`, `GET /api/me`, `GET /api/users`, `POST /api/users`, `PATCH /api/users/:id`, `DELETE /api/users/:id`. Also move the `requireAuth` middleware function.

- [ ] **Step 2: Create `backend/routes/auth.js`**

```js
const express     = require('express');
const router      = express.Router();
const jwt         = require('jsonwebtoken');
const bcrypt      = require('bcrypt');
const { dbGet, dbAll, dbRun } = require('../db-helpers');

// Copy requireAuth middleware here:
function requireAuth(req, res, next) { /* exact copy from index.js */ }

// Copy all auth routes here (POST /api/login, etc.)
// ---- paste routes ----

module.exports = { router, requireAuth };
```

The file exports both the `router` (for `app.use`) and `requireAuth` (so other route files can import it).

- [ ] **Step 3: Mount in `index.js`**

```js
const { router: authRouter, requireAuth } = require('./routes/auth');
app.use('/api', authRouter);
```

Remove the moved routes and `requireAuth` from `index.js`.

- [ ] **Step 4: Verify login works**

```bash
curl -s -X POST http://localhost:8059/api/login \
  -H "Content-Type: application/json" \
  -d '{"usuario":"admin","senha":"admin123"}'
```

Expected: `{"token":"...","usuario":{...}}`

- [ ] **Step 5: Commit**

```bash
git add backend/routes/auth.js backend/index.js
git commit -m "refactor(backend): extract auth routes to routes/auth.js"
```

---

### Task 6: Extract atendimentos routes

**Files:**
- Create: `backend/routes/atendimentos.js`
- Modify: `backend/index.js`

- [ ] **Step 1: Identify routes to move**

Routes: `GET /api/atendimentos`, `POST /api/atendimentos`, `PATCH /api/atendimentos/:id`, `DELETE /api/atendimentos/:id`, `GET /api/servicos`, `POST /api/servicos`, `DELETE /api/servicos/:id`, `GET /api/operadores`, `POST /api/operadores`, `PATCH /api/operadores/:id`, `DELETE /api/operadores/:id`, `GET /api/guiche/status`, `POST /api/guiche/pausar`, `POST /api/guiche/retomar`, `GET /api/stats/hoje`.

Also: the `pausedGuiches` Map (Sprint 4), the `broadcastStats` and `broadcastGuichesAtivos` helpers.

- [ ] **Step 2: Create `backend/routes/atendimentos.js`**

```js
const express = require('express');
const router  = express.Router();
const { dbGet, dbAll, dbRun, getLegacyDate } = require('../db-helpers');

// io will be injected after socket init — see module.exports
let _io;

const pausedGuiches = new Map();

async function broadcastStats(io) { /* exact copy from index.js, use io param */ }
async function broadcastGuichesAtivos(io) { /* exact copy */ }

// ---- paste all identified routes ----

module.exports = (io) => {
  _io = io;
  return router;
};
module.exports.broadcastStats         = (io) => broadcastStats(io);
module.exports.broadcastGuichesAtivos = (io) => broadcastGuichesAtivos(io);
module.exports.pausedGuiches          = pausedGuiches;
```

Note: `io` must be injected because route files load before the socket server starts. The pattern `module.exports = (io) => router` is a factory — `index.js` calls it as a function.

- [ ] **Step 3: Mount in `index.js`**

```js
// After io is created:
const atendimentosRouter = require('./routes/atendimentos')(io);
app.use('/api', atendimentosRouter);
```

- [ ] **Step 4: Verify**

```bash
curl -s http://localhost:8059/api/servicos
# Expected: JSON array of services
curl -s http://localhost:8059/api/stats/hoje
# Expected: JSON stats object
```

- [ ] **Step 5: Commit**

```bash
git add backend/routes/atendimentos.js backend/index.js
git commit -m "refactor(backend): extract atendimentos/servicos/guiche routes to routes/atendimentos.js"
```

---

### Task 7: Extract senhas, config, relatorios, satisfacao routes

**Files:**
- Create: `backend/routes/senhas.js`
- Create: `backend/routes/config.js`
- Create: `backend/routes/relatorios.js`
- Create: `backend/routes/satisfacao.js`
- Modify: `backend/index.js`

- [ ] **Step 1: Create `backend/routes/senhas.js`**

Routes to move: `POST /api/senhas` (emit ticket), `GET /api/senhas/fila`, `GET /api/senhas/ultimas`, `GET /api/senhas/guiches-ativos`, `POST /api/senhas/chamar`, `POST /api/senhas/concluir`, `POST /api/senhas/ausente`, `POST /api/senhas/retornar`.

These routes emit socket events. Use same factory pattern as `atendimentos.js`:

```js
module.exports = (io) => {
  // define routes using io inside
  return router;
};
```

- [ ] **Step 2: Create `backend/routes/config.js`**

Routes: `GET /api/config`, `POST /api/config`, `GET /api/config/totem`. No socket emissions — export as plain router:

```js
module.exports = router;
```

Mount with: `app.use('/api', require('./routes/config'));`

- [ ] **Step 3: Create `backend/routes/relatorios.js`**

Routes: `GET /api/relatorios/resumo`, `GET /api/relatorios/detalhado`, `GET /api/relatorios/operadores`. No socket. Export as plain router.

- [ ] **Step 4: Create `backend/routes/satisfacao.js`**

Routes: `POST /api/satisfacao`, `GET /api/satisfacao`. No socket. Export as plain router.

- [ ] **Step 5: Mount all in `index.js`**

```js
const senhasRouter = require('./routes/senhas')(io);
app.use('/api', senhasRouter);
app.use('/api', require('./routes/config'));
app.use('/api', require('./routes/relatorios'));
app.use('/api', require('./routes/satisfacao'));
```

- [ ] **Step 6: Full smoke test**

Start the server. Hit each route group:

```bash
curl -s http://localhost:8059/api/senhas/fila
curl -s http://localhost:8059/api/config
curl -s "http://localhost:8059/api/relatorios/resumo?data_ini=01/06/2026&data_fim=08/06/2026"
curl -s http://localhost:8059/api/guiche/status
```

All should return valid JSON, no 500 errors.

- [ ] **Step 7: Commit**

```bash
git add backend/routes/senhas.js backend/routes/config.js backend/routes/relatorios.js backend/routes/satisfacao.js backend/index.js
git commit -m "refactor(backend): extract all route groups; index.js reduced to bootstrap"
```

---

### Task 8: Verify final `index.js` size

**Files:**
- Read: `backend/index.js`

- [ ] **Step 1: Count lines**

```bash
(Get-Content backend/index.js).Count
```

Expected: under 120 lines. If it's still above 150, something wasn't extracted — check for leftover inline routes.

- [ ] **Step 2: Final integration test**

1. Start the server: `node backend/index.js`
2. Open `http://localhost:8059` — login works
3. Open dashboard, call a ticket — socket events fire, TV updates
4. Open relatorios page, apply a filter — table renders
5. Check backup: `node -e "require('./scripts/backup').runBackup()"` — file appears in `backups/`

- [ ] **Step 3: Commit if any final tweaks**

```bash
git add -u
git commit -m "refactor(backend): modularization complete — index.js bootstraps only"
```
