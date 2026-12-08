# Infrastructure — Mafra Atende

**Goal:** Automated daily database backup (I1); split `backend/index.js` (2084 lines) into focused route modules (I3).

**Architecture:**
- I1: A `node-cron` job runs at 02:00 daily, copies `epainel.db` to `backups/epainel_YYYY-MM-DD.db`, prunes copies older than 7 days. Started from `index.js` on server boot.
- I3: Pure structural refactor — behavior unchanged. `index.js` becomes a thin entry point (~100 lines) that mounts 6 Express routers and initializes Socket.IO via a service module.

**Tech Stack:** `node-cron` (new prod dep), Node.js `fs`, Express Router.

---

## I1 — Daily Database Backup

### New file: `scripts/backup.js`

```js
const cron  = require('node-cron');
const fs    = require('fs');
const path  = require('path');

const DB_PATH     = path.join(__dirname, '../backend/epainel.db');
const BACKUP_DIR  = path.join(__dirname, '../backups');
const KEEP_DAYS   = 7;

function runBackup() {
  if (!fs.existsSync(DB_PATH)) {
    console.warn('[Backup] DB not found, skipping.');
    return;
  }
  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  const date = new Date().toISOString().slice(0, 10);
  const dest = path.join(BACKUP_DIR, `epainel_${date}.db`);
  fs.copyFileSync(DB_PATH, dest);
  console.log(`[Backup] Saved: ${dest}`);

  // Prune old backups
  const files = fs.readdirSync(BACKUP_DIR)
    .filter(f => /^epainel_\d{4}-\d{2}-\d{2}\.db$/.test(f))
    .sort(); // ascending = oldest first
  const toDelete = files.slice(0, Math.max(0, files.length - KEEP_DAYS));
  toDelete.forEach(f => {
    fs.unlinkSync(path.join(BACKUP_DIR, f));
    console.log(`[Backup] Pruned: ${f}`);
  });
}

function startBackupCron() {
  cron.schedule('0 2 * * *', runBackup, { timezone: 'America/Sao_Paulo' });
  console.log('[Backup] Cron scheduled — daily at 02:00 (America/Sao_Paulo)');
}

module.exports = { startBackupCron, runBackup };
```

### Integration in `backend/index.js`

```js
const { startBackupCron } = require('../scripts/backup');
// ...after initDb resolves:
startBackupCron();
```

### package.json

Add `node-cron` as a production dependency:
```
npm install node-cron
```

---

## I3 — Modularize index.js

### Target structure

```
backend/
  routes/
    auth.js          POST /api/login, GET /api/me, POST /api/auth/sso
    atendimentos.js  GET+POST+DELETE /api/atendimentos, GET+POST+DELETE /api/servicos,
                     GET+POST+DELETE /api/ad-ou-atendimentos, GET /api/operadores
    senhas.js        POST /api/senhas/gerar, GET /api/senhas/espera,
                     GET /api/senhas/ultimas, GET /api/senhas/guiches-ativos,
                     POST /api/senhas/chamar-proxima, POST /api/senhas/chamar-novamente,
                     POST /api/senhas/iniciar-atendimento, POST /api/senhas/concluir,
                     POST /api/senhas/ausente, POST /api/senhas/encaminhar,
                     GET+POST /api/guiche/status, POST /api/guiche/pausar,
                     POST /api/guiche/retomar, GET /api/stats/hoje
    config.js        GET+POST /api/config, POST /api/ad/test-connection,
                     GET /api/ad/ous, GET /e-painel
    relatorios.js    GET /api/relatorios/geral, /por-servico, /por-operador, /detalhado
    satisfacao.js    GET /api/satisfacao/buscar-senha, POST /api/satisfacao/avaliar
  services/
    socket.js        All socket.on() handlers; receives (io, db helpers, pausedGuiches)
  middleware/
    auth.js          (already exists — unchanged)
  index.js           ~100 lines: imports, app setup, router mounts, server start
  db.js              (unchanged)
```

### Router pattern

Each route file:
```js
// routes/relatorios.js
const express = require('express');
const router  = express.Router();
const { requireAuth } = require('../middleware/auth');
const { dbAll, dbGet } = require('../db-helpers'); // extracted helper module

router.get('/geral', requireAuth, async (req, res) => { ... });
// ...
module.exports = router;
```

`backend/index.js`:
```js
app.use('/api', require('./routes/auth'));
app.use('/api', require('./routes/atendimentos'));
app.use('/api', require('./routes/senhas'));
app.use('/api', require('./routes/config'));
app.use('/api', require('./routes/relatorios'));
app.use('/api', require('./routes/satisfacao'));
```

### Shared helpers

Extract `dbAll`, `dbGet`, `dbRun` promise wrappers and `getLegacyDate`, `getLegacyTime`, `getDisplayDateTime`, `extractOUs` into `backend/db-helpers.js`. All route files import from there.

The `io` Socket.IO instance is passed to `services/socket.js` via `initSocket(io)`:
```js
// services/socket.js
let _io;
function initSocket(io) { _io = io; /* register all socket.on handlers */ }
function emitEvent(name, data) { _io.emit(name, data); }
module.exports = { initSocket, emitEvent };
```

Route files import `{ emitEvent }` when they need to push socket updates.

### Constraint

Zero behavior changes. All existing API contracts, event names, and response shapes are preserved exactly. This is a structural refactor only — no new features, no response shape changes.

---

## Files

| Action | Path |
|---|---|
| Create | `scripts/backup.js` |
| Create | `backups/.gitkeep` |
| Modify | `backend/index.js` (add backup start + router mounts; remove route implementations) |
| Create | `backend/db-helpers.js` |
| Create | `backend/routes/auth.js` |
| Create | `backend/routes/atendimentos.js` |
| Create | `backend/routes/senhas.js` |
| Create | `backend/routes/config.js` |
| Create | `backend/routes/relatorios.js` |
| Create | `backend/routes/satisfacao.js` |
| Create | `backend/services/socket.js` |
| Modify | `package.json` (add node-cron) |

---

## Error handling

- Backup: if `fs.copyFileSync` throws (DB locked), log error and skip — never crash the server.
- Modularization: no new error paths; existing error handling moves unchanged into route files.

## Testing

1. Start server — log shows `[Backup] Cron scheduled`.
2. Call `runBackup()` manually: verify file appears in `backups/`, named with today's date.
3. Create 8 backup files with different dates; run `runBackup()` again — oldest is deleted, 7 remain.
4. After modularization: run all existing API calls via curl or browser — verify identical responses to pre-refactor.
5. Socket.IO events (chamar-senha, config-atualizada, etc.) still fire correctly.
