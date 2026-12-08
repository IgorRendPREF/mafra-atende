# Audit Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the audited findings — AD-route auth gap (S1), duplicate-rating race (C1), unhardened legacy print path (C2), unescaped HTML sinks (D1), and broken TV color-coding (D2).

**Architecture:** Apply existing patterns — `requireAdmin`/`requireAuth` guards (like the `/servicos` fix), a partial UNIQUE index + constraint-catch for the rating dedup, a shared `tx-lock.js` so the legacy and web ticket paths share one transaction chain, output HTML-escaping, and the `corSafe` (Portuguese) color value.

**Tech Stack:** Node 18+/Express 5, SQLite3, `node:test` + `supertest`, vanilla JS frontend.

**Spec:** `docs/superpowers/specs/2026-06-12-audit-remediation-design.md`

---

## File Map

| File | Change |
|---|---|
| `backend/routes/ad.js` | S1 — auth guards on AD routes |
| `backend/ad.test.js` | **Create** — AD auth tests |
| `backend/db.js` | C1 — partial UNIQUE index on `pesquisa_satisfacao(codigo_operacao)` |
| `backend/routes/satisfacao.js` | C1 — catch UNIQUE violation → 409 |
| `backend/satisfacao.test.js` | C1 — duplicate-race test (append) |
| `backend/tx-lock.js` | **Create** — shared `runExclusive` |
| `backend/routes/senhas.js` | C2 — import `runExclusive` from `tx-lock`, drop local copy |
| `backend/index.js` | C2 — wrap legacy `imp` ticket-gen in `runExclusive` |
| `frontend/totem.html`, `frontend/painel.html`, `frontend/config.html` | D1 — escape `innerHTML` sinks |
| `frontend/painel.html` | D2 — color compare `'vermelho'` not `'red'` |

**Verify conventions:** `npm test` = `node --test`. Boot = `node backend/index.js` (port 8059); stop `Get-Process node | Stop-Process -Force`; fetch via `127.0.0.1`.

---

## Task 1 (S1): Authenticate the AD routes

**Files:**
- Modify: `backend/routes/ad.js`
- Create: `backend/ad.test.js`

- [ ] **Step 1: Write the failing test — create `backend/ad.test.js`**

```js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, ADMIN_PW, OP_PW } = require('./_testenv');

before(setup);
after(teardown);

test('AD endpoints reject anonymous callers (401)', async () => {
  const post = await request(app).post('/api/ad-ou-atendimentos').send({});
  const del = await request(app).delete('/api/ad-ou-atendimentos/1');
  const tc = await request(app).post('/api/ad/test-connection').send({});
  const getMap = await request(app).get('/api/ad-ou-atendimentos');
  const getOus = await request(app).get('/api/ad/ous');
  assert.equal(post.status, 401);
  assert.equal(del.status, 401);
  assert.equal(tc.status, 401);
  assert.equal(getMap.status, 401);
  assert.equal(getOus.status, 401);
});

test('AD admin endpoints reject a non-admin operator (403)', async () => {
  const { token } = await login('TESTOP', OP_PW);
  const post = await request(app).post('/api/ad-ou-atendimentos').set('Authorization', `Bearer ${token}`).send({ ad_ou: 'X', codigo_atendimento: 1 });
  assert.equal(post.status, 403);
  const tc = await request(app).post('/api/ad/test-connection').set('Authorization', `Bearer ${token}`).send({});
  assert.equal(tc.status, 403);
});

test('AD read endpoint accepts an admin token (200)', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  const res = await request(app).get('/api/ad-ou-atendimentos').set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 200);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test`
Expected: `ad.test.js` fails — the anonymous calls currently return 200/4xx-from-handler (not 401) and the operator POST is not 403. Other files still pass.

- [ ] **Step 3: Implement — add guards in `backend/routes/ad.js`**

After the existing import block (after `const { getConfigs } = require('../config-cache');`), add:
```js
const { requireAuth, requireAdmin } = require('../middleware/auth');
```
Then add middleware to these route definitions (leave handler bodies unchanged):
```js
router.get('/ad-ou-atendimentos', async (req, res) => {        → router.get('/ad-ou-atendimentos', requireAuth, async (req, res) => {
router.post('/ad-ou-atendimentos', async (req, res) => {       → router.post('/ad-ou-atendimentos', requireAdmin, async (req, res) => {
router.delete('/ad-ou-atendimentos/:id', async (req, res) => { → router.delete('/ad-ou-atendimentos/:id', requireAdmin, async (req, res) => {
router.post('/ad/test-connection', async (req, res) => {       → router.post('/ad/test-connection', requireAdmin, async (req, res) => {
router.get('/ad/ous', async (req, res) => {                    → router.get('/ad/ous', requireAuth, async (req, res) => {
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test`
Expected: all files pass, `# fail 0`, including the three AD tests.

- [ ] **Step 5: Commit**

```bash
git add backend/routes/ad.js backend/ad.test.js
git commit -m "fix(security): require auth/admin on AD-OU mapping + test-connection routes (S1)"
```
End with: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`

---

## Task 2 (C1): Close the duplicate-rating race

**Files:**
- Modify: `backend/db.js`
- Modify: `backend/routes/satisfacao.js`
- Modify: `backend/satisfacao.test.js`

- [ ] **Step 1: Write the failing test — append to `backend/satisfacao.test.js`**

Add at the end of the file:
```js
test('avaliar is race-safe: concurrent duplicates yield one 200 and one 409', async () => {
  const opId = await seedCalledTicket('TG040');
  const body = { senha: 'TG040', operacao_id: opId, operador: 'TESTOP', guiche: '5', nota: 4 };
  const [r1, r2] = await Promise.all([
    request(app).post('/api/satisfacao/avaliar').send(body),
    request(app).post('/api/satisfacao/avaliar').send(body),
  ]);
  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);
  const rows = await dbAll("SELECT codigo FROM pesquisa_satisfacao WHERE codigo_operacao = ?", [opId]);
  assert.equal(rows.length, 1);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test`
Expected: the new test is flaky/failing — without the unique index, both concurrent inserts can succeed (two rows, statuses `[200,200]`). It may occasionally pass by timing; run `node --test backend/satisfacao.test.js` two or three times to see the `[200,200]`/`rows.length===2` failure.

- [ ] **Step 3: Add the partial UNIQUE index in `backend/db.js`**

Find the `pesquisa_satisfacao` table creation block (table 6, the `CREATE TABLE IF NOT EXISTS pesquisa_satisfacao (...)` `db.run(...)`). Immediately AFTER that `db.run(\`...\`);` statement, add:
```js
      // One satisfaction rating per attended ticket (operacao). NULL codigo_operacao
      // is allowed multiple times (SQLite treats NULLs as distinct), hence the partial predicate.
      db.run(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_ps_operacao
          ON pesquisa_satisfacao(codigo_operacao) WHERE codigo_operacao IS NOT NULL
      `);
```

- [ ] **Step 4: Catch the constraint in `backend/routes/satisfacao.js` `avaliar`**

Find the insert in the `avaliar` handler:
```js
    await dbRun(`
      INSERT INTO pesquisa_satisfacao (senha, codigo_operacao, operador, guiche, nota, comentarios)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [senha.toUpperCase(), operacao_id || null, operador || null, guiche || null, notaInt, comentarios || '']);

    res.json({ success: true, message: 'Avaliação registrada com sucesso!' });
```
Replace it with (the constraint catch turns the race-loser's 500 into the friendly 409):
```js
    try {
      await dbRun(`
        INSERT INTO pesquisa_satisfacao (senha, codigo_operacao, operador, guiche, nota, comentarios)
        VALUES (?, ?, ?, ?, ?, ?)
      `, [senha.toUpperCase(), operacao_id || null, operador || null, guiche || null, notaInt, comentarios || '']);
    } catch (e) {
      if (String(e && (e.message || e.code)).includes('UNIQUE') || String(e && e.code).includes('CONSTRAINT')) {
        return res.status(409).json({ success: false, message: 'Esta senha já foi avaliada.' });
      }
      throw e;
    }

    res.json({ success: true, message: 'Avaliação registrada com sucesso!' });
```

- [ ] **Step 5: Run to verify it passes**

Run: `npm test` (and optionally `node --test backend/satisfacao.test.js` a couple times).
Expected: all pass, `# fail 0`; the race test reliably yields `[200, 409]` and exactly one row.

- [ ] **Step 6: Commit**

```bash
git add backend/db.js backend/routes/satisfacao.js backend/satisfacao.test.js
git commit -m "fix(satisfacao): partial UNIQUE index + constraint-catch to close dedup race (C1)"
```
End with the Co-Authored-By trailer.

---

## Task 3 (C2): Share the transaction lock with the legacy print path

**Files:**
- Create: `backend/tx-lock.js`
- Modify: `backend/routes/senhas.js`
- Modify: `backend/index.js`

- [ ] **Step 1: Create `backend/tx-lock.js`**

```js
// Serializes ticket-generating DB transactions on the shared sqlite connection so two
// never overlap (which would fail with "cannot start a transaction within a transaction"
// or produce duplicate ticket numbers). Single-process server; each transaction is sub-ms.
// Shared by the web queue (routes/senhas.js) and the legacy /e-painel print path (index.js).
let _chain = Promise.resolve();
function runExclusive(fn) {
  const result = _chain.then(fn, fn);
  _chain = result.then(() => {}, () => {});
  return result;
}
module.exports = { runExclusive };
```

- [ ] **Step 2: Use the shared lock in `backend/routes/senhas.js`**

Delete the local definition (the comment block + the function), i.e. remove:
```js
// Serializes BEGIN IMMEDIATE transactions on the shared sqlite connection. The driver
// only queues the statements submitted synchronously inside db.serialize (BEGIN + the
// first SELECT); the later INSERT/UPDATE/COMMIT come from callbacks, so without this a
// second request's BEGIN can interleave and fail with "cannot start a transaction within
// a transaction". runExclusive chains each transaction after the previous one settles,
// guaranteeing they never overlap (single-process server; transactions are sub-ms).
let _txChain = Promise.resolve();
function runExclusive(fn) {
  const result = _txChain.then(fn, fn);
  _txChain = result.then(() => {}, () => {});
  return result;
}
```
And add, with the other top-of-file imports (e.g. after `const { getAllowedAtendimentoIds } = require('../access-control');`):
```js
const { runExclusive } = require('../tx-lock');
```
The `gerar` and `chamar-proxima` handlers keep calling `runExclusive(...)` unchanged — now backed by the shared chain.

- [ ] **Step 3: Wrap the legacy `imp` ticket generation in `backend/index.js`**

Add the import near the top of `index.js` (after `const { corSafe } = require('./utils/format');`):
```js
const { runExclusive } = require('./tx-lock');
```
Then, in the `acao === 'imp'` branch, find this section (from the `lastTicket` lookup through the second insert):
```js
      const lastTicket = await dbGet(
        "SELECT numero FROM fila_senha WHERE codigo_atendimento = ? AND date(impressao_data) = date('now', 'localtime') ORDER BY codigo DESC LIMIT 1",
        [serviceId]
      );

      let nextNumber = parseInt(service.contador_inicial) || 1;
      if (lastTicket) {
        nextNumber = lastTicket.numero + 1;
        if (nextNumber > (parseInt(service.contador_maximo) || 9999)) {
          nextNumber = parseInt(service.contador_inicial) || 1;
        }
      }

      const padNumber = String(nextNumber).padStart(3, '0');
      const identificador = `${service.prefixo}${padNumber}`;

      // Insert active queue: fila_senha
      await dbRun(
        "INSERT INTO fila_senha (senha, numero, prefixo, codigo_atendimento, chamado, disponivel, excluido, impressao_data, impressao_hora, nome_associado) VALUES (?, ?, ?, ?, 0, 1, 0, ?, ?, ?)",
        [identificador, nextNumber, service.prefixo, serviceId, today, nowTime, nme || '']
      );

      // Insert history log: operacao
      const confirmacao = crypto.createHash('md5').update(`${identificador}-${today}-${nowTime}`).digest('hex').substring(0, 16);
      await dbRun(
        "INSERT INTO operacao (codigo_operacao, codigo_atendimento, senha, identidade, confirmacao, nome_associado, data_impressao, hora_impressao) VALUES (1, ?, ?, ?, ?, ?, ?, ?)",
        [serviceId, identificador, identificador, confirmacao, nme || '', today, nowTime]
      );
```
Replace it with (the whole number-compute + both inserts now run inside `runExclusive`, so it shares the single chain with the web `gerar`/`chamar-proxima` and cannot interleave — no `BEGIN IMMEDIATE` needed because the chain is the lock for this single-process server):
```js
      let nextNumber, identificador;
      await runExclusive(async () => {
        const lastTicket = await dbGet(
          "SELECT numero FROM fila_senha WHERE codigo_atendimento = ? AND date(impressao_data) = date('now', 'localtime') ORDER BY codigo DESC LIMIT 1",
          [serviceId]
        );

        nextNumber = parseInt(service.contador_inicial) || 1;
        if (lastTicket) {
          nextNumber = lastTicket.numero + 1;
          if (nextNumber > (parseInt(service.contador_maximo) || 9999)) {
            nextNumber = parseInt(service.contador_inicial) || 1;
          }
        }

        const padNumber = String(nextNumber).padStart(3, '0');
        identificador = `${service.prefixo}${padNumber}`;

        // Insert active queue: fila_senha
        await dbRun(
          "INSERT INTO fila_senha (senha, numero, prefixo, codigo_atendimento, chamado, disponivel, excluido, impressao_data, impressao_hora, nome_associado) VALUES (?, ?, ?, ?, 0, 1, 0, ?, ?, ?)",
          [identificador, nextNumber, service.prefixo, serviceId, today, nowTime, nme || '']
        );

        // Insert history log: operacao
        const confirmacao = crypto.createHash('md5').update(`${identificador}-${today}-${nowTime}`).digest('hex').substring(0, 16);
        await dbRun(
          "INSERT INTO operacao (codigo_operacao, codigo_atendimento, senha, identidade, confirmacao, nome_associado, data_impressao, hora_impressao) VALUES (1, ?, ?, ?, ?, ?, ?, ?)",
          [serviceId, identificador, identificador, confirmacao, nme || '', today, nowTime]
        );
      });
```
The code AFTER this block (`const resultTicket = {...}` using `nextNumber`/`identificador`, the `io.emit`, `broadcastFilaStatus`, and `res.send(\`impressao: ${identificador}\`)`) is unchanged — `nextNumber` and `identificador` are now declared with `let` in the outer scope and assigned inside.

- [ ] **Step 4: Verify the web suite still passes and the server boots**

Run: `npm test` → all pass, `# fail 0` (the existing `queue.test.js` concurrency test still passes via the shared lock). Then boot the server and confirm clean startup, then stop it.

- [ ] **Step 5: Commit**

```bash
git add backend/tx-lock.js backend/routes/senhas.js backend/index.js
git commit -m "refactor(queue): shared tx-lock; serialize legacy /e-painel imp with the web path (C2)"
```
End with the Co-Authored-By trailer.

---

## Task 4 (D1 + D2): Frontend hardening — escape sinks + fix TV color

**Files:**
- Modify: `frontend/totem.html`, `frontend/painel.html`, `frontend/config.html`

- [ ] **Step 1: Add an `escHtml` helper to each of the three files**

In each of `frontend/totem.html`, `frontend/painel.html`, `frontend/config.html`, add this helper near the top of the page's main `<script>` block (just inside it, before the first function that uses it):
```js
    function escHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
      ));
    }
```

- [ ] **Step 2: Escape the sinks in `frontend/totem.html`**

Change (service name on the public totem buttons):
```js
              btn.innerHTML = `<i class="${iconClass}" aria-hidden="true"></i><span>${s.nome}</span>`;
```
to:
```js
              btn.innerHTML = `<i class="${iconClass}" aria-hidden="true"></i><span>${escHtml(s.nome)}</span>`;
```
And:
```js
              btn.innerHTML = `<i class="${iconClass2}" aria-hidden="true"></i><span>${label}</span>`;
```
to:
```js
              btn.innerHTML = `<i class="${iconClass2}" aria-hidden="true"></i><span>${escHtml(label)}</span>`;
```

- [ ] **Step 3: Escape the media-URL sink in `frontend/painel.html`**

Change:
```js
          videoArea.innerHTML = `<video src="${config.vlc_url}" autoplay loop muted controls style="width:100%;height:100%;object-fit:cover;"></video>`;
```
to:
```js
          videoArea.innerHTML = `<video src="${escHtml(config.vlc_url)}" autoplay loop muted controls style="width:100%;height:100%;object-fit:cover;"></video>`;
```
(The adjacent YouTube line uses `${ytId}` extracted by regex — leave it as-is. Confirm the regex that produces `ytId` only yields `[A-Za-z0-9_-]`; it does, so no change.)

- [ ] **Step 4: Escape the feedback messages in `frontend/config.html`**

Change:
```js
          feedback.innerHTML = `<i class="fa-solid fa-circle-check"></i> ${data.message}`;
```
to:
```js
          feedback.innerHTML = `<i class="fa-solid fa-circle-check"></i> ${escHtml(data.message)}`;
```
And:
```js
          feedback.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${data.error}`;
```
to:
```js
          feedback.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> ${escHtml(data.error)}`;
```
(Leave the `${ic.label}` icon-picker line unchanged — it is a static client-side constant, not user data.)

- [ ] **Step 5: Fix the TV color comparison in `frontend/painel.html` (D2)**

The service color arrives lowercased and in Portuguese (`'vermelho'`), so `=== 'red'` never matches. Change both occurrences:
```js
        document.getElementById('current-ticket').style.color = active.servico_cor === 'red' ? 'var(--accent)' : 'var(--accent-strong)';
```
→
```js
        document.getElementById('current-ticket').style.color = active.servico_cor === 'vermelho' ? 'var(--accent)' : 'var(--accent-strong)';
```
and:
```js
          <span class="history-ticket" style="color: ${item ? (item.servico_cor === 'red' ? 'var(--accent)' : 'var(--accent-strong)') : 'var(--t3)'}">
```
→
```js
          <span class="history-ticket" style="color: ${item ? (item.servico_cor === 'vermelho' ? 'var(--accent)' : 'var(--accent-strong)') : 'var(--t3)'}">
```

- [ ] **Step 6: Verify pages serve and render**

`npm test` → still `# fail 0` (no backend change). Boot the server, then:
```bash
node --eval "(async()=>{const b='http://127.0.0.1:8059';for(const p of ['/totem.html','/painel.html','/config.html']){const r=await fetch(b+p);console.log(p, r.status);}})().catch(e=>console.log('ERR',e.message));"
```
Expected: each page `200`. Best-effort: open `totem.html` and `painel.html` in a browser — service buttons render with names, no broken markup; a VERMELHO-colored service's called ticket shows the red accent on the TV. Stop the server.

- [ ] **Step 7: Commit**

```bash
git add frontend/totem.html frontend/painel.html frontend/config.html
git commit -m "fix(frontend): escape innerHTML sinks (D1) + correct TV color compare to 'vermelho' (D2)"
```
End with the Co-Authored-By trailer.

---

## Final verification

- [ ] `npm test` → all pass, `# fail 0` (includes new `ad.test.js` and the C1 race test).
- [ ] Boot once; AD mutation endpoints reject anonymous (401); totem/painel/config serve 200. Stop the server.
