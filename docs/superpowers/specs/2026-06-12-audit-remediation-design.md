# Audit Remediation — Design

**Date:** 2026-06-12
**Status:** Approved (design)
**Scope:** Fix the findings from the senior-engineer audit: an auth gap in the AD routes (S1), a duplicate-rating race (C1), an unhardened legacy queue path (C2), unescaped HTML sinks (D1), and broken TV color-coding (D2). Done in tested, reviewable batches on one branch.

## Constraints

- Stack: Node 18+/Express 5, SQLite3, Socket.IO, vanilla JS frontend. Tests via `node:test` + `supertest` (`npm test`), temp-DB harness `backend/_testenv.js`.
- No behavior change beyond the stated fixes. Follow existing patterns (the A2 auth fix, `corSafe`, `runExclusive`).

## Batch 1 — Security + integrity (S1, C1)

### S1 — Authenticate the AD routes (`backend/routes/ad.js`)
`ad.js` imports no auth middleware. Add:
```js
const { requireAuth, requireAdmin } = require('../middleware/auth');
```
Apply:
- `POST /ad-ou-atendimentos` (create OU→service mapping) → `requireAdmin`
- `DELETE /ad-ou-atendimentos/:id` → `requireAdmin`
- `POST /ad/test-connection` (drives an LDAP bind — unauthenticated it's an AD-probe vector) → `requireAdmin`
- `GET /ad-ou-atendimentos` (list mappings) → `requireAuth`
- `GET /ad/ous` (list AD OUs) → `requireAuth`

config.html calls these via `Auth.apiFetch` (sends the JWT) and is admin-only, so the guards don't break the UI. Only the literal `ADMIN` account has `funcao: administrador`, so AD-mapping management becomes ADMIN-only — the intended bar, consistent with the `/servicos` (A2) fix.

**Test (`backend/ad.test.js`, new):** anonymous `POST /ad-ou-atendimentos`, `DELETE /ad-ou-atendimentos/1`, `POST /ad/test-connection`, `GET /ad-ou-atendimentos`, `GET /ad/ous` all return 401; with a non-admin operator token, the mutations/test-connection return 403; (admin-token happy-path is covered by existing patterns — assert at least that `GET /ad-ou-atendimentos` with the seeded ADMIN token returns 200).

### C1 — Close the duplicate-rating race (`backend/db.js`, `backend/routes/satisfacao.js`)
The one-rating-per-ticket guard in `avaliar` is check-then-insert (TOCTOU); a double-tap can double-insert because there's no DB constraint.
- In `db.js initDb()`, after the `pesquisa_satisfacao` table is created, add a partial unique index (so both tests and prod get it; `codigo_operacao` is nullable and SQLite treats NULLs as distinct, hence the partial predicate):
  ```sql
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ps_operacao
    ON pesquisa_satisfacao(codigo_operacao) WHERE codigo_operacao IS NOT NULL
  ```
- In `avaliar`, keep the existing check, but also wrap the `INSERT` so a unique-constraint violation (the race winner having already inserted) returns the same friendly 409 instead of a 500:
  ```js
  try {
    await dbRun(`INSERT INTO pesquisa_satisfacao (...) VALUES (...)`, [...]);
  } catch (e) {
    if (String(e.message).includes('UNIQUE') || String(e.code).includes('CONSTRAINT')) {
      return res.status(409).json({ success: false, message: 'Esta senha já foi avaliada.' });
    }
    throw e;
  }
  ```
**Test (append to `backend/satisfacao.test.js`):** fire two `avaliar` POSTs for the same `operacao_id` concurrently (`Promise.all`) → exactly one 200 and one 409, and exactly one row in `pesquisa_satisfacao` for that `codigo_operacao`.

## Batch 2 — Legacy queue hardening (C2)

Extract the transaction lock into a shared module and use it on the legacy print path so a legacy-client (`/e-painel?acao=imp`) print and a web (`/senhas/gerar`) print can't claim the same number.
- **Create `backend/tx-lock.js`:**
  ```js
  // Serializes BEGIN IMMEDIATE transactions on the shared sqlite connection so two
  // never overlap ("cannot start a transaction within a transaction"). Single-process.
  let _chain = Promise.resolve();
  function runExclusive(fn) {
    const result = _chain.then(fn, fn);
    _chain = result.then(() => {}, () => {});
    return result;
  }
  module.exports = { runExclusive };
  ```
- **`backend/routes/senhas.js`:** remove the local `runExclusive` definition; `const { runExclusive } = require('../tx-lock');`. Behavior identical (now a shared single chain).
- **`backend/index.js`:** the legacy `imp` action computes the next number then does two `dbRun` inserts (`fila_senha` + `operacao`) without a transaction. Wrap that select-number + both inserts in `runExclusive(() => new Promise(...))` using the same `BEGIN IMMEDIATE`/serialize pattern as `gerar`, so it shares the one lock with the web path. Keep the rest of the legacy handler unchanged.

Because the legacy and web paths now share `_chain` in `tx-lock.js`, their transactions are mutually serialized.

**Verification:** the existing `queue.test.js` concurrency test still passes (web path via the shared lock). A focused check (script, not necessarily a committed test): interleave a legacy `imp` and a web `gerar` for the same service and confirm distinct numbers. Note: the legacy path isn't auth-gated (localhost-only by design) and isn't exercised by the supertest harness, so a committed automated test is optional; the shared-lock refactor + the unchanged web concurrency test is the primary guarantee.

## Batch 3 — Frontend hardening (D1, D2)

### D1 — Escape HTML sinks
Add a tiny `escapeHtml(s)` helper where missing and escape interpolated values at these `innerHTML` sites that carry operator-editable or citizen-influenced data:
- `frontend/totem.html:539` `${s.nome}` and `:570` `${label}` — service names (admin-editable, shown on the public totem). Escape.
- `frontend/painel.html:542` `${config.vlc_url}` injected into `<video src="…">` — admin-set; escape (attribute context). `:539` `${ytId}` is regex-extracted (constrained charset) — leave as-is but confirm the extraction regex only allows `[A-Za-z0-9_-]`.
- `frontend/config.html:574/:578` `${data.message}` / `${data.error}` — server-returned strings; escape (cheap, defense-in-depth).
- `frontend/config.html:792` `${ic.label}` — a static client-side icon-list constant, not user data; **leave as-is** (no escaping needed).

No behavior change for legitimate data; verify each page still renders.

### D2 — Fix TV color-coding (`frontend/painel.html`)
Lines 508 and 519 compare `servico_cor === 'red'`, but the value is a lowercased Portuguese name (`'vermelho'`/`'amarelo'`/… via `corSafe`), so the comparison never matches and tickets always use the fallback color. Minimal correctness fix: compare against `'vermelho'` instead of `'red'` at both sites, restoring the intended red-vs-other behavior. (A full per-service color map like dashboard.html's `CORES_CSS` is a possible enhancement but is out of scope here — fix the bug, don't gold-plate.)

**Verification:** serve `painel.html`; a ticket whose service color is VERMELHO shows the red accent, others the secondary.

## Error handling
- Auth failures: existing middleware (401/403).
- C1 race: 409 with the existing friendly message (no 500).
- D1: escaping is output-only; malformed data renders as inert text.

## Testing
- `npm test` stays green; new `ad.test.js` + the C1 concurrency test added.
- Frontend (D1/D2): no automated framework — verify by serving the pages.

## Out of scope
- A full per-service color map in `painel.html` (D2 is the minimal fix).
- Rewriting the legacy `/e-painel` protocol; only its ticket-generation atomicity is hardened.
- Any change to the satisfaction kiosk flow or the reports beyond the above.

## Verification checklist
- `npm test` green incl. new AD auth tests and the C1 concurrency test.
- Anonymous calls to the AD mutation/test endpoints → 401; non-admin → 403.
- A double-tapped rating → one 200, one 409, single DB row.
- Legacy + web prints don't collide on a number.
- Totem/config/painel render correctly with escaping; VERMELHO tickets show red on the TV.
