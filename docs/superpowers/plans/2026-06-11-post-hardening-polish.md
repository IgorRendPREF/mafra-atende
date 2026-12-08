# Post-Hardening Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an automated test suite, login rate limiting, DB git-hygiene, and bring `config.html` onto the design system — without changing runtime behavior.

**Architecture:** Make the DB path configurable and guard `index.js`'s side-effecting bootstrap behind `require.main === module` so the Express `app` can be imported in-process. Test with the built-in `node:test` runner + `supertest` against a fresh per-process temp database. Add an `express-rate-limit` limiter on `/api/login`. Untrack the live SQLite file. Token-sweep `config.html`.

**Tech Stack:** Node 18+ / Express 5, SQLite3, `node:test`, `supertest`, `express-rate-limit`. Windows/PowerShell host; `node --eval` and `npm` work as normal.

**Spec:** `docs/superpowers/specs/2026-06-11-post-hardening-polish-design.md`

---

## File Map

| File | Change |
|---|---|
| `backend/db.js` | DB path from `MAFRA_DB_PATH` env (fallback unchanged) |
| `backend/index.js` | Guard `listen()`/TCP/cron/bootstrap behind `require.main === module`; export `app`, `server`, `io` |
| `backend/_testenv.js` | **Create** — test harness: temp DB, env wiring, seed helpers, login helper (not a test file — name avoids `node --test` discovery) |
| `backend/units.test.js` | **Create** — unit tests for `corSafe`, `getAllowedAtendimentoIds` |
| `backend/auth.test.js` | **Create** — login + auth-gate integration tests |
| `backend/queue.test.js` | **Create** — queue flow, classification, pause, concurrency |
| `backend/ratelimit.test.js` | **Create** — login rate-limit test (own process) |
| `backend/routes/auth.js` | Add `express-rate-limit` limiter to `POST /login` |
| `package.json` | `"test": "node --test"`; add `supertest`, `express-rate-limit` |
| `.gitignore` | Add `backend/epainel.db` |
| `README.md` | One-line note that the DB self-seeds and is untracked |
| `frontend/config.html` | Legacy → design-system token sweep |

**Verification convention:** "boot the server" = `node backend/index.js`; stop with `Get-Process node | Stop-Process -Force`. Endpoint checks use `127.0.0.1` (not `localhost`).

---

## Task 1: Configurable DB path + importable app

**Files:**
- Modify: `backend/db.js`
- Modify: `backend/index.js`

- [ ] **Step 1: Make the DB path configurable in `backend/db.js`**

Find:
```js
const dbPath = path.join(__dirname, 'epainel.db');
```
Replace with:
```js
const dbPath = process.env.MAFRA_DB_PATH || path.join(__dirname, 'epainel.db');
```

- [ ] **Step 2: In `backend/index.js`, remove the top-level cron require**

Find and delete this line (near the top, ~line 13):
```js
require('../scripts/backup'); // starts cron schedule
```
(It will be re-added inside the bootstrap guard in Step 4.)

- [ ] **Step 3: In `backend/index.js`, remove the unguarded TCP `listen` call**

Find this block (~lines 76–78):
```js
tcpServer.listen(6502, '0.0.0.0', () => {
  console.log('[TCP] Servidor TCP rodando na porta 6502 (porta do cliente legada)');
});
```
Delete it (the `const tcpServer = net.createServer(...)` definition above it stays — creating the server is side-effect-free; only `.listen()` binds the port). It moves into the guard in Step 4.

- [ ] **Step 4: In `backend/index.js`, wrap the bootstrap in a `require.main` guard and export the app**

Find the bootstrap block at the end of the file:
```js
// Start Database & Web Server
initDb()
  .then(async () => {
    console.log('Banco de dados inicializado com sucesso.');

    // [A-4] Recovery: reset tickets stuck in 'called' state after server crash/restart
    try {
      const stuck = await dbRun(
        `UPDATE fila_senha SET chamado=0, chamado_guiche=NULL, chamado_operador=NULL, chamado_historico=NULL
         WHERE chamado=1 AND disponivel=1 AND excluido=0`
      );
      if (stuck.changes > 0) {
        console.log(`[Recovery] ${stuck.changes} ticket(s) travado(s) resetado(s) para a fila.`);
      }
    } catch (e) {
      console.error('[Recovery] Erro ao resetar tickets travados:', e.message);
    }

    // [A-3] Create performance indexes if not already present
    const indexes = [
      'CREATE INDEX IF NOT EXISTS idx_fila_status ON fila_senha(disponivel, chamado, excluido)',
      'CREATE INDEX IF NOT EXISTS idx_fila_atd ON fila_senha(codigo_atendimento)',
      'CREATE INDEX IF NOT EXISTS idx_fila_data ON fila_senha(impressao_data)',
      'CREATE INDEX IF NOT EXISTS idx_op_data ON operacao(data_impressao)',
      'CREATE INDEX IF NOT EXISTS idx_op_atd ON operacao(codigo_atendimento)',
      'CREATE INDEX IF NOT EXISTS idx_op_senha ON operacao(senha)',
      'CREATE INDEX IF NOT EXISTS idx_operador_nome ON operador(nome)',
    ];
    for (const sql of indexes) {
      try { await dbRun(sql); } catch (e) { /* index already exists — safe to ignore */ }
    }
    console.log('[DB] Índices verificados/criados.');

    server.listen(PORT, () => {
      console.log(`Servidor rodando em: http://localhost:${PORT}`);
    });
  })
  .catch(err => {
    console.error('Erro ao inicializar o banco de dados:', err);
  });
```
Replace it with (wrap in the guard, re-add cron + TCP listen, then export):
```js
// Start Database & Web Server — only when run directly (not when imported by tests)
if (require.main === module) {
  require('../scripts/backup'); // starts cron schedule

  tcpServer.listen(6502, '0.0.0.0', () => {
    console.log('[TCP] Servidor TCP rodando na porta 6502 (porta do cliente legada)');
  });

  initDb()
    .then(async () => {
      console.log('Banco de dados inicializado com sucesso.');

      // [A-4] Recovery: reset tickets stuck in 'called' state after server crash/restart
      try {
        const stuck = await dbRun(
          `UPDATE fila_senha SET chamado=0, chamado_guiche=NULL, chamado_operador=NULL, chamado_historico=NULL
           WHERE chamado=1 AND disponivel=1 AND excluido=0`
        );
        if (stuck.changes > 0) {
          console.log(`[Recovery] ${stuck.changes} ticket(s) travado(s) resetado(s) para a fila.`);
        }
      } catch (e) {
        console.error('[Recovery] Erro ao resetar tickets travados:', e.message);
      }

      // [A-3] Create performance indexes if not already present
      const indexes = [
        'CREATE INDEX IF NOT EXISTS idx_fila_status ON fila_senha(disponivel, chamado, excluido)',
        'CREATE INDEX IF NOT EXISTS idx_fila_atd ON fila_senha(codigo_atendimento)',
        'CREATE INDEX IF NOT EXISTS idx_fila_data ON fila_senha(impressao_data)',
        'CREATE INDEX IF NOT EXISTS idx_op_data ON operacao(data_impressao)',
        'CREATE INDEX IF NOT EXISTS idx_op_atd ON operacao(codigo_atendimento)',
        'CREATE INDEX IF NOT EXISTS idx_op_senha ON operacao(senha)',
        'CREATE INDEX IF NOT EXISTS idx_operador_nome ON operador(nome)',
      ];
      for (const sql of indexes) {
        try { await dbRun(sql); } catch (e) { /* index already exists — safe to ignore */ }
      }
      console.log('[DB] Índices verificados/criados.');

      server.listen(PORT, () => {
        console.log(`Servidor rodando em: http://localhost:${PORT}`);
      });
    })
    .catch(err => {
      console.error('Erro ao inicializar o banco de dados:', err);
    });
}

module.exports = { app, server, io };
```

- [ ] **Step 5: Verify the server still boots normally when run directly**

Boot the server. Expected (unchanged): the `[TCP]`, `Banco de dados inicializado`, `[DB] Índices` and `Servidor rodando em: http://localhost:8059` lines. Stop the server.

- [ ] **Step 6: Verify importing the app does NOT start the server, TCP, or cron**

Run:
```bash
node --eval "const m = require('./backend/index.js'); console.log('exports:', Object.keys(m), '| has app:', typeof m.app === 'function'); setTimeout(() => { console.log('still alive, nothing listening as a server'); process.exit(0); }, 500);"
```
Expected: prints `exports: [ 'app', 'server', 'io' ] | has app: true`, then `still alive...`, then exits cleanly (no `Servidor rodando` line, no hang). If it prints the startup banner or hangs, the guard is wrong.

- [ ] **Step 7: Commit**

```bash
git add backend/db.js backend/index.js
git commit -m "refactor(backend): configurable DB path + guard bootstrap behind require.main; export app"
```
End the message with: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`

---

## Task 2: Test harness scaffold (`_testenv.js` + npm wiring + first unit test)

**Files:**
- Create: `backend/_testenv.js`
- Create: `backend/units.test.js`
- Modify: `package.json`

- [ ] **Step 1: Install supertest**

```bash
npm install --save-dev supertest
```
Expected: adds `supertest` to devDependencies, no errors.

- [ ] **Step 2: Create the test harness `backend/_testenv.js`**

This file sets `MAFRA_DB_PATH` to a unique temp file and pre-creates it empty **before** requiring `db.js`, so the legacy-copy branch in `db.js` (which only copies when the target is absent) is skipped. It exports the wired `app`, the db handle, and seed/login helpers. Its name (`_testenv.js`) is intentionally not a `node --test` discovery pattern, so it is never executed as a test.

```js
// Test harness — imported first by every *.test.js file. NOT a test file itself.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Unique throwaway DB per process. Pre-create it empty so db.js does not copy the
// legacy database over it (db.js only copies when the target file does not exist).
const TMP_DB = path.join(os.tmpdir(), `mafra-test-${process.pid}-${crypto.randomBytes(4).toString('hex')}.db`);
fs.writeFileSync(TMP_DB, '');
process.env.MAFRA_DB_PATH = TMP_DB;

const bcrypt = require('bcryptjs');
const { app } = require('./index');          // require.main !== module here → no listen/TCP/cron
const { db, initDb } = require('./db');
const { dbRun } = require('./db-helpers');
const request = require('supertest');

const ADMIN_PW = 'test-admin-pw';
const OP_PW = 'test-op-pw';

// Create schema + seed, then install known credentials. ADMIN is seeded by initDb()
// with an unknown bcrypt hash, so we overwrite it with a known one; TESTOP is a fresh
// regular operator. Both let us obtain tokens without knowing the seed secrets.
async function setup() {
  await initDb();
  const adminHash = await bcrypt.hash(ADMIN_PW, 10);
  await dbRun("UPDATE operador SET senha = ? WHERE UPPER(nome) = 'ADMIN'", [adminHash]);
  const opHash = await bcrypt.hash(OP_PW, 10);
  await dbRun("INSERT OR IGNORE INTO operador (nome, senha, ous) VALUES ('TESTOP', ?, '[]')", [opHash]);
}

function teardown() {
  try { db.close(); } catch (e) { /* ignore */ }
  try { fs.unlinkSync(TMP_DB); } catch (e) { /* ignore */ }
}

// Log in and return { token, user }. Throws if login fails.
async function login(usuario, senha) {
  const res = await request(app).post('/api/login').send({ usuario, senha });
  if (res.status !== 200 || !res.body.token) {
    throw new Error(`login failed for ${usuario}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

module.exports = { app, request, setup, teardown, login, ADMIN_PW, OP_PW };
```

- [ ] **Step 3: Create a first unit test `backend/units.test.js`**

```js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setup, teardown } = require('./_testenv');
const { corSafe } = require('./utils/format');
const { getAllowedAtendimentoIds } = require('./access-control');
const { dbRun, dbGet } = require('./db-helpers');

before(setup);
after(teardown);

test('corSafe lowercases names and guards null', () => {
  assert.equal(corSafe('VERMELHO'), 'vermelho');
  assert.equal(corSafe('AMARELO'), 'amarelo');
  assert.equal(corSafe(null), 'cinza');
  assert.equal(corSafe(undefined), 'cinza');
});

test('getAllowedAtendimentoIds returns null when AD is disabled', async () => {
  // Default seed has no ad_enabled config → treated as disabled.
  const op = await dbGet("SELECT codigo FROM operador WHERE nome = 'TESTOP'");
  assert.equal(await getAllowedAtendimentoIds(op.codigo), null);
});

test('getAllowedAtendimentoIds: admin → null, mapped OUs → ids, no OUs → []', async () => {
  // Enable AD and set up an OU→service mapping.
  await dbRun("INSERT OR REPLACE INTO configuracao (nome, valor) VALUES ('ad_enabled', '1')");
  const svc = await dbGet("SELECT codigo FROM atendimento ORDER BY codigo ASC LIMIT 1");
  await dbRun("INSERT OR IGNORE INTO config_ad_ou_atendimento (ad_ou, codigo_atendimento) VALUES ('FINANCAS', ?)", [svc.codigo]);

  // Admin → null (no restriction)
  const admin = await dbGet("SELECT codigo FROM operador WHERE UPPER(nome) = 'ADMIN'");
  assert.equal(await getAllowedAtendimentoIds(admin.codigo), null);

  // Operator with a mapped OU → [svc.codigo]
  await dbRun("UPDATE operador SET ous = ? WHERE nome = 'TESTOP'", [JSON.stringify(['FINANCAS'])]);
  const op = await dbGet("SELECT codigo FROM operador WHERE nome = 'TESTOP'");
  assert.deepEqual(await getAllowedAtendimentoIds(op.codigo), [svc.codigo]);

  // Operator with no OUs → [] (sees nothing)
  await dbRun("UPDATE operador SET ous = '[]' WHERE nome = 'TESTOP'");
  assert.deepEqual(await getAllowedAtendimentoIds(op.codigo), []);
});
```

- [ ] **Step 4: Wire the test script in `package.json`**

Change the `"test"` script from:
```json
    "test": "echo \"Error: no test specified\" && exit 1",
```
to:
```json
    "test": "node --test",
```

- [ ] **Step 5: Run the unit tests**

```bash
npm test
```
Expected: `units.test.js` runs, all 3 tests pass (`# pass 3`, `# fail 0`). `_testenv.js` is NOT executed as a test (it has no `test()` calls and its name doesn't match the runner's patterns).

- [ ] **Step 6: Commit**

```bash
git add backend/_testenv.js backend/units.test.js package.json package-lock.json
git commit -m "test(backend): add node:test + supertest harness with temp-DB isolation; unit tests"
```
End with the Co-Authored-By trailer.

---

## Task 3: Auth integration tests

**Files:**
- Create: `backend/auth.test.js`

- [ ] **Step 1: Create `backend/auth.test.js`**

```js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, ADMIN_PW, OP_PW } = require('./_testenv');

before(setup);
after(teardown);

test('login succeeds with valid operator credentials', async () => {
  const res = await request(app).post('/api/login').send({ usuario: 'TESTOP', senha: OP_PW });
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.ok(res.body.token);
  assert.equal(res.body.user.funcao, 'operador');
});

test('login fails with wrong password', async () => {
  const res = await request(app).post('/api/login').send({ usuario: 'TESTOP', senha: 'wrong' });
  assert.equal(res.status, 401);
});

test('protected operator endpoint rejects anonymous calls', async () => {
  const res = await request(app).post('/api/senhas/chamar-proxima').send({});
  assert.equal(res.status, 401);
});

test('protected operator endpoint accepts a valid token', async () => {
  const { token, user } = await login('TESTOP', OP_PW);
  const res = await request(app).get(`/api/senhas/espera?usuarioId=${user.id}`).set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body));
});

test('service catalog mutation requires admin', async () => {
  const op = await login('TESTOP', OP_PW);
  const admin = await login('ADMIN', ADMIN_PW);
  const asOp = await request(app).post('/api/servicos').set('Authorization', `Bearer ${op.token}`).send({});
  assert.equal(asOp.status, 403); // authenticated but not admin
  const asAdmin = await request(app).get('/api/servicos').set('Authorization', `Bearer ${admin.token}`);
  assert.equal(asAdmin.status, 200); // admin can read the catalog
});

test('public endpoints stay open', async () => {
  for (const ep of ['/api/atendimentos/publicos', '/api/senhas/ultimas', '/api/senhas/guiches-ativos']) {
    const res = await request(app).get(ep);
    assert.equal(res.status, 200, `${ep} should be public`);
  }
});
```

- [ ] **Step 2: Run the auth tests**

```bash
npm test
```
Expected: both `units.test.js` and `auth.test.js` run; all pass (`# fail 0`). Note: the 6 auth tests perform ~5 logins total in this process — well under any limit.

- [ ] **Step 3: Commit**

```bash
git add backend/auth.test.js
git commit -m "test(backend): auth gate integration tests (login, 401/403/200, public split)"
```
End with the Co-Authored-By trailer.

---

## Task 4: Queue flow / classification / pause / concurrency tests

**Files:**
- Create: `backend/queue.test.js`

- [ ] **Step 1: Create `backend/queue.test.js`**

```js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, OP_PW } = require('./_testenv');
const { dbGet } = require('./db-helpers');

let token, operadorId, svcId;

before(async () => {
  await setup();
  const l = await login('TESTOP', OP_PW);
  token = l.token;
  operadorId = l.user.id;
  // Seeded service: 'TRIBUTAÇÃO GERAL' (the GERAL variant) — lowest codigo.
  const svc = await dbGet("SELECT codigo FROM atendimento WHERE nome_principal LIKE '%GERAL%' ORDER BY codigo ASC LIMIT 1");
  svcId = svc.codigo;
});
after(teardown);

const auth = () => ({ Authorization: `Bearer ${token}` });
const gerar = () => request(app).post('/api/senhas/gerar').send({ atendimentoId: svcId });
const chamar = (guiche) => request(app).post('/api/senhas/chamar-proxima').set(auth()).send({ operadorId, guiche, atendimentosIds: [svcId] });

test('full flow: gerar → chamar → concluir, classification stored as int', async () => {
  const g = await gerar();
  assert.equal(g.status, 200);
  const senha = g.body.ticket.identificador;

  const c = await chamar('10');
  assert.equal(c.status, 200);
  assert.equal(c.body.ticket.identificador, senha);

  const done = await request(app).post('/api/senhas/concluir').set(auth())
    .send({ ticketId: c.body.ticket.id, classificacao: 'Reclamação/Sugestão' });
  assert.equal(done.status, 200);
  assert.equal(done.body.success, true);

  const op = await dbGet("SELECT classificacao FROM operacao WHERE senha = ? ORDER BY codigo DESC LIMIT 1", [senha]);
  assert.equal(op.classificacao, 4); // Reclamação/Sugestão → 4
});

test('paused guichê is blocked from calling next', async () => {
  await gerar();
  await request(app).post('/api/guiche/pausar').set(auth()).send({ guiche: '20', motivo: 'Teste' });
  const blocked = await chamar('20');
  assert.equal(blocked.status, 409);
  await request(app).post('/api/guiche/retomar').set(auth()).send({ guiche: '20' });
  const ok = await chamar('20');
  assert.equal(ok.status, 200);
});

test('concurrent chamar-proxima never claims the same senha or 500s', async () => {
  await Promise.all([gerar(), gerar(), gerar()]);
  const results = await Promise.all([chamar('31'), chamar('32'), chamar('33')]);
  for (const r of results) assert.notEqual(r.status, 500, 'no transaction 500s');
  const senhas = results.filter(r => r.body && r.body.ticket).map(r => r.body.ticket.identificador);
  assert.equal(new Set(senhas).size, senhas.length, 'all claimed senhas are distinct');
});
```

- [ ] **Step 2: Run the tests**

```bash
npm test
```
Expected: `units`, `auth`, and `queue` files all pass (`# fail 0`). The concurrency test must show no failures (no 500, no duplicate senha).

- [ ] **Step 3: Commit**

```bash
git add backend/queue.test.js
git commit -m "test(backend): queue flow, classification mapping, pause-409, concurrency"
```
End with the Co-Authored-By trailer.

---

## Task 5: Login rate limiting + test

**Files:**
- Modify: `backend/routes/auth.js`
- Create: `backend/ratelimit.test.js`
- Modify: `package.json`

- [ ] **Step 1: Install express-rate-limit**

```bash
npm install --save express-rate-limit
```
Expected: adds `express-rate-limit` to dependencies, no errors.

- [ ] **Step 2: Add the limiter in `backend/routes/auth.js`**

After the existing imports (after `const { getConfigs } = require('../config-cache');`), add:
```js
const rateLimit = require('express-rate-limit');

// Brute-force protection for login: max 10 attempts per IP per 5 minutes.
const loginLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Muitas tentativas. Tente novamente em alguns minutos.' },
});
```
Then find the login route definition:
```js
router.post('/login', async (req, res) => {
```
and insert the limiter as middleware:
```js
router.post('/login', loginLimiter, async (req, res) => {
```

- [ ] **Step 3: Create `backend/ratelimit.test.js` (runs in its own process → fresh limiter)**

```js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown } = require('./_testenv');

before(setup);
after(teardown);

test('login is rate limited within 11 attempts from the same IP', async () => {
  // node --test runs each file in its own process, so this limiter counter starts fresh.
  const statuses = [];
  for (let i = 0; i < 11; i++) {
    const r = await request(app).post('/api/login').send({ usuario: 'nobody', senha: 'x' });
    statuses.push(r.status);
  }
  assert.notEqual(statuses[0], 429, 'first attempt must not be rate limited');
  assert.ok(statuses.includes(429), 'a 429 must appear within 11 attempts');
});
```

- [ ] **Step 4: Run the full suite**

```bash
npm test
```
Expected: all four test files pass (`# fail 0`). Because `node --test` runs each file in its own process, the rate-limit counter in `ratelimit.test.js` is isolated and does not affect the logins in `auth.test.js`/`queue.test.js`.

- [ ] **Step 5: Verify the limiter doesn't break a normal single login from the running server**

Boot the server, then:
```bash
node --eval "fetch('http://127.0.0.1:8059/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({usuario:'ADMIN',senha:'x'})}).then(r=>console.log('login route status (bad pw, not limited):', r.status)).catch(e=>console.log('ERR',e.message));"
```
Expected: `401` (not 429) for a single attempt. Stop the server.

- [ ] **Step 6: Commit**

```bash
git add backend/routes/auth.js backend/ratelimit.test.js package.json package-lock.json
git commit -m "feat(security): rate-limit /api/login (10/5min per IP) + test (A-rate)"
```
End with the Co-Authored-By trailer.

---

## Task 6: Untrack the live database

**Files:**
- Modify: `.gitignore`
- Modify/Create: `README.md`

- [ ] **Step 1: Stop tracking `backend/epainel.db` (keep the working-tree file)**

```bash
git rm --cached backend/epainel.db
```
Expected: `rm 'backend/epainel.db'` (staged deletion from index only; the file remains on disk).

- [ ] **Step 2: Add it to `.gitignore`**

Append a line to `.gitignore`:
```
backend/epainel.db
```

- [ ] **Step 3: Add a note to the README**

If `README.md` exists, append the following section; if it does not exist, create `README.md` containing it:
```markdown
## Database

The SQLite database lives at `backend/epainel.db`. It is **not** tracked in git — it is
created and seeded automatically on first run by `backend/db.js` (`initDb()` seeds the
default ADMIN/OPERADOR1 accounts, sample services, and config). Set `MAFRA_DB_PATH` to
override the location (used by the test suite to run against a throwaway database).
```

- [ ] **Step 4: Verify the DB is untracked and ignored**

```bash
git status --short backend/epainel.db
node --eval "console.log('tracked?', require('child_process').execSync('git ls-files backend/epainel.db').toString().trim() || '(not tracked)');"
```
Expected: `git status` shows the staged deletion (`D  backend/epainel.db`) but after commit shows nothing; `git ls-files` prints `(not tracked)` once committed. The file still exists on disk (`node --eval "console.log(require('fs').existsSync('backend/epainel.db'))"` → `true`).

- [ ] **Step 5: Commit**

The `git rm --cached` in Step 1 already staged the removal of `backend/epainel.db` from the index, so only stage the new/changed files here (do NOT `git add backend/epainel.db` — it is now gitignored and `git add` would reject it):

```bash
git add .gitignore README.md
git commit -m "chore: untrack backend/epainel.db; document self-seeding DB"
```
End with the Co-Authored-By trailer. The commit will include the staged deletion of `backend/epainel.db` (from the index only — the working-tree file remains).

- [ ] **Step 6: Confirm it no longer appears as modified**

```bash
git status --short
```
Expected: `backend/epainel.db` no longer listed (now ignored). Run the server once more and confirm `git status` still doesn't show it.

---

## Task 7: `config.html` design-token sweep

**Files:**
- Modify: `frontend/config.html`

Only four legacy tokens are present in `config.html`. Replace every occurrence of each (they appear inside `var(--…)` and bare):

| Legacy | Replacement |
|---|---|
| `--accent-cyan` | `--accent` |
| `--text-secondary` | `--t2` |
| `--text-muted` | `--t3` |
| `--glass-border` | `--b1` |

- [ ] **Step 1: Replace `--accent-cyan` → `--accent` (all occurrences)**

In `frontend/config.html`, replace all occurrences of the string `--accent-cyan` with `--accent`. (Replace the full token `--accent-cyan`; do not touch other tokens.)

- [ ] **Step 2: Replace `--text-secondary` → `--t2` (all occurrences)**

Replace all occurrences of `--text-secondary` with `--t2`.

- [ ] **Step 3: Replace `--text-muted` → `--t3` (all occurrences)**

Replace all occurrences of `--text-muted` with `--t3`.

- [ ] **Step 4: Replace `--glass-border` → `--b1` (all occurrences)**

Replace all occurrences of `--glass-border` with `--b1`.

- [ ] **Step 5: Verify no legacy tokens remain**

Search `frontend/config.html` for the pattern `--accent-cyan|--accent-blue|--text-primary|--text-secondary|--text-muted|--glass-border|--glass-bg|--state-danger`.
Expected: **no matches**. (Use the Grep tool or `Select-String -Path frontend/config.html -Pattern '--accent-cyan|--text-secondary|--text-muted|--glass-border'`.)

- [ ] **Step 6: Visual check**

Boot the server, open `http://127.0.0.1:8059/config.html`, log in as ADMIN. Confirm: the page renders in the dark theme with no unstyled/black-on-black or invisible text, the section headings/borders use the red accent + dark surfaces consistent with the dashboard, and the AD/OU mapping form and service list render correctly. Stop the server.

- [ ] **Step 7: Commit**

```bash
git add frontend/config.html
git commit -m "style(config): align config.html to the design-system tokens"
```
End with the Co-Authored-By trailer.

---

## Final verification

- [ ] **Run the whole suite:** `npm test` → all four files pass, `# fail 0`.
- [ ] **Boot once:** `node backend/index.js` boots cleanly; `git status` does not list `backend/epainel.db`.
- [ ] Stop the server.
