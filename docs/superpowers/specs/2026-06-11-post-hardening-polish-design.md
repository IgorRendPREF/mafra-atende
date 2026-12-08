# Post-Hardening Polish — Design

**Date:** 2026-06-11
**Status:** Approved (design)
**Scope:** Backend test harness, login rate limiting, DB git-hygiene, and `config.html` design alignment. Follows the backend-hardening sprint (see `2026-06-11-backend-hardening-design.md`).

## Goal

Lock in the hardening work with automated tests, add brute-force protection to login, stop versioning the live database, and bring the last admin page onto the design system — without changing existing behavior.

## Constraints

- Stack: Node 18+/Express 5, SQLite3 (`sqlite3`), Socket.IO. Windows host; app also runs under Electron and as an MSI.
- No test framework exists today (`npm test` is a stub). Verification has been manual.
- `db.js` opens its connection at require-time with a hardcoded path and `initDb()` self-seeds an empty database (ADMIN + OPERADOR1 bcrypt accounts, two default services, three config rows).

## Shared Enabler — configurable DB path

`backend/db.js`: change the path resolution to
```js
const dbPath = process.env.MAFRA_DB_PATH || path.join(__dirname, 'epainel.db');
```
Everything else in `db.js` is unchanged. This lets tests point at a throwaway database and keeps production behavior identical when the env var is unset. The legacy-copy block (copying `../../e-PainelServidor/e-Painel.db`) stays, but only runs for the default path in practice.

## Item 1 — Automated tests (in-process integration)

**Approach:** `node:test` (built-in runner) + `supertest`, testing the Express `app` in-process against a fresh per-run temp database. No real ports, no TCP/cron side effects.

**Bootstrap refactor (`backend/index.js`):**
- Export the Express `app` (and `server`) from the module.
- Wrap the side-effecting startup so it only runs when the file is executed directly:
  ```js
  if (require.main === module) {
    // initDb().then(...) → server.listen(PORT), tcpServer.listen(6502), recovery, indexes
  }
  ```
  The cron schedule (`require('../scripts/backup')`) must also be inside this guard (or otherwise not start during tests). The route mounting, middleware, and `io` setup stay at module scope so `app` is fully wired on import.
- Tests call `initDb()` themselves against the temp DB, then drive `app` via supertest.

**Test database lifecycle:** a small test helper sets `process.env.MAFRA_DB_PATH` to a unique temp file (e.g. under `os.tmpdir()`) before requiring `db.js`/`app`, runs `initDb()`, and deletes the file on teardown. Because the connection is created at require-time, the env var must be set before the first `require` of `db.js` — the helper is imported first in each test file.

**Coverage (focused on hardened paths):**
- `backend/test/auth.test.js`: login success (seeded ADMIN), login failure (wrong password → 401), protected endpoint without token → 401, with operator token → 200, `POST /servicos` without admin → 401/403.
- `backend/test/queue.test.js`: full flow gerar → `/senhas/espera` shows it → chamar-proxima claims it → concluir; classification text maps to the right integer; pausing a guichê then calling → 409; **concurrency: N parallel `chamar-proxima` for one service return N distinct senhas (or "fila vazia"), never the same senha twice, never a 500.**
- `backend/test/units.test.js`: `classificacaoToId` (labels + numeric + unknown), `corSafe` (name/null), `getAllowedAtendimentoIds` (AD-disabled → null; admin → null; mapped OUs → ids; no OUs → []).

**Wiring:** add `supertest` to devDependencies; set `"test": "node --test"` in `package.json`.

**Note on auth in tests:** AD is unreachable in the test environment, so login falls through to local bcrypt auth. The plaintext of the seeded ADMIN/OPERADOR1 hashes is not known, so tests do NOT rely on it. Instead, the test setup inserts its own accounts with known credentials: an admin operator named `ADMIN` is already seeded (its `funcao` is derived from the name), but since its password is unknown, the helper updates the `ADMIN` row's `senha` to a freshly computed `bcrypt.hash('test-admin-pw')` and inserts a regular operator (e.g. `TESTOP` with `bcrypt.hash('test-op-pw')` and an `ous` value) during setup. Tests then log in with those known passwords to obtain admin and operator tokens. This keeps auth tests independent of the seed secrets.

## Item 2 — Login rate limiting

Add `express-rate-limit`. Apply a limiter to `POST /api/login`: window 5 minutes, max 10 attempts per IP, standard `RateLimit-*` headers, JSON 429 body `{ success:false, message:'Muitas tentativas. Tente novamente em alguns minutos.' }`. Mount it where the login route is defined (`routes/auth.js`) so it is unit-testable. Do not throttle display/totem endpoints. `/api/auth/sso` is already localhost-gated; leave it unthrottled.

## Item 3 — Untrack `epainel.db`

- `git rm --cached backend/epainel.db` (keeps the working-tree file, stops tracking it).
- Add `backend/epainel.db` to `.gitignore`.
- Fresh clones boot via `db.js` → `initDb()` self-seed; existing deployments keep their database untouched.
- Add a one-line note to the repo README (or create a short note) that the database is created/seeded automatically on first run and is intentionally untracked.

## Item 4 — `config.html` design alignment

Token sweep onto the shared design system in `frontend/config.html`, following the mapping used by the earlier `design-alignment` work:
- `--accent-cyan`, `--accent-blue` → `--accent`
- `--text-primary` → `--t1`
- `--text-secondary` → `--t2`
- `--text-muted` → `--t3`
- `--glass-border` → `--b1`
- any `--state-danger` → `--state-error`

Apply across inline `style="…"` attributes and any `<style>` block. No HTML structure or JS logic changes. Verify the page renders correctly in the dark theme and that the AD/OU config and service CRUD still work.

## Out of Scope

- Restructuring `index.js` beyond the `require.main` guard + `app` export.
- 100% coverage — tests target the hardened/critical paths only.
- Security headers (`helmet`), CORS tightening, SSO identity verification.
- The `painel.html` color-name (`'red'` vs `VERMELHO`) mismatch and legacy `/e-painel` tempo/transaction consistency (tracked separately).
- Distributed/multi-process rate limiting (single in-memory limiter is sufficient for one LAN server).

## Verification

- Items 1–2: `npm test` passes, including the concurrency and rate-limit cases.
- Item 3: a fresh checkout (or moving the DB aside) boots and self-seeds; `git status` no longer shows `epainel.db`.
- Item 4: visual check of `config.html` in the dark theme; AD/OU mapping and service save/delete still function.
