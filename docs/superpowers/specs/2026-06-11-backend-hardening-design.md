# Backend Hardening & Cleanup — Design

**Date:** 2026-06-11
**Status:** Approved (design)
**Scope:** Backend only (`backend/`). No frontend changes. Derived from a full audit of the Express/SQLite backend.

## Goal

Close authorization holes, fix correctness bugs that corrupt reports and risk double-calling tickets, and remove duplicated cross-cutting logic — without changing any public (totem/TV) behavior.

## Context & Constraints

- Stack: Node/Express 5, SQLite3 (`sqlite3` driver), Socket.IO. No build step, no test framework. Verification is by running the server.
- Auth: JWT (HS256, 12h) via `Authorization: Bearer`. `middleware/auth.js` exposes `requireAuth` / `requireAdmin`. Frontend dashboard and config pages send the token via `Auth.apiFetch`; totem and painel (TV) use tokenless `fetch`.
- Public endpoints that MUST remain tokenless (verified against `totem.html` / `painel.html`):
  - `GET /api/atendimentos`, `GET /api/atendimentos/publicos`
  - `POST /api/senhas/gerar`
  - `GET /api/senhas/ultimas`, `GET /api/senhas/guiches-ativos`
  - `GET /api/config`, `GET /api/guiche/status`, `GET /api/stats/hoje`

## Architecture

Centralize copy-pasted cross-cutting logic into small single-purpose modules, then apply guards at the route layer:

| New module | Responsibility | Replaces |
|---|---|---|
| `backend/utils/time.js` | `getLegacyTime()`, `getDisplayDateTime()` | duplicates in `index.js` + `routes/senhas.js` |
| `backend/config-cache.js` | `getConfigs()` with 60s TTL cache | copies in `routes/auth.js` + `routes/atendimentos.js` + inline build in `routes/senhas.js` |
| `backend/access-control.js` | `getAllowedAtendimentoIds(usuarioId)` → `null` (all/admin) or `number[]` | AD OU→service filter duplicated in `routes/atendimentos.js` (×2) and `routes/senhas.js` |

`getLegacyDate()` stays in `db-helpers.js` (already shared).

## Fixes

### A — Authorization

**A1 — Protect operator queue actions.** In `routes/senhas.js`, add `requireAuth` middleware to: `POST /senhas/chamar-proxima`, `POST /senhas/chamar-novamente`, `POST /senhas/iniciar-atendimento`, `POST /senhas/concluir`, `POST /senhas/ausente`, `POST /senhas/encaminhar`, `GET /senhas/espera`. Leave `gerar`, `ultimas`, `guiches-ativos` public. Dashboard already sends the token for all seven (verified `dashboard.html` lines 529/666/698/724/755/794/828).

**A2 — Protect the service catalog.** The real, frontend-used catalog endpoints are `/servicos` (not the dead `/atendimentos` mutations):
- `POST /servicos` → `requireAdmin`
- `DELETE /servicos/:id` → `requireAdmin`
- `GET /servicos` → `requireAuth`
- `POST /atendimentos` and `DELETE /atendimentos/:id` have no frontend caller (dead). Protect with `requireAdmin` as defense-in-depth and mark as removal candidates (removal deferred — out of scope).

config.html sends the token via `Auth.apiFetch` and is the admin-only page, so `requireAdmin` will not lock out legitimate use.

**A3 — Remove hardcoded JWT secret.** In `middleware/auth.js`, resolve the secret in order: (1) `process.env.JWT_SECRET` if set; (2) contents of `backend/.jwt-secret` if the file exists; (3) otherwise generate `crypto.randomBytes(32).toString('hex')`, write it to `backend/.jwt-secret`, and use it. Add `backend/.jwt-secret` to `.gitignore`. Remove the literal fallback string entirely. **Migration note:** first deploy invalidates existing tokens — operators re-login once (acceptable; tokens expire in 12h anyway).

### B — Correctness

**B1 — Honor the operator's classification.** `routes/senhas.js` `POST /senhas/concluir` currently hardcodes `classificacao = 1`. Use the body value: `parseInt(classificacao, 10)`, defaulting to `0` when absent/NaN (matches the legacy `/e-painel` `con` path which uses `parseInt(clas,10) || 0`).

**B2 — Atomic call-next.** Wrap the "select next ticket + UPDATE chamado=1" critical section of `POST /senhas/chamar-proxima` in a `BEGIN IMMEDIATE` transaction using `db.serialize`, mirroring the existing ticket-generation pattern (`routes/senhas.js:53`). The SELECT and the claiming UPDATE run inside the same immediate transaction so two concurrent guichês cannot claim the same `senha`. On any error, `ROLLBACK`. The subsequent `operacao` history update can remain outside the critical section.

**B3 — Guard service color.** Add `corSafe(cor)` in a new `backend/utils/format.js` (returns `(cor || 'cinza').toLowerCase()`) and apply it at every `.toLowerCase()` call site on `designacao_cor` / `servico_cor` (`routes/senhas.js` 107,168,189,293,519; `index.js` 194,271,315). Also normalize/validate `cor` in `POST /servicos`: reject empty, store uppercased (the handler already uppercases other fields).

**B4 — Enforce pause.** Export `isGuichePaused(guiche)` from `routes/atendimentos.js` (reads the existing in-memory `pausedGuiches` Map). In `POST /senhas/chamar-proxima`, after validating input and before claiming a ticket, if `isGuichePaused(String(guiche))` return `409` with `{ success:false, message:'Guichê pausado. Retome para chamar a próxima senha.' }`. In-memory only — pause state is intentionally not persisted across restarts (per decision; the A-4 startup recovery already resets stuck tickets).

### C — Cleanup

- **O1** — Extract `getLegacyTime` / `getDisplayDateTime` to `backend/utils/time.js`; import in `index.js` and `routes/senhas.js`; delete the local copies.
- **O2** — Extract AD filter to `backend/access-control.js::getAllowedAtendimentoIds(usuarioId)`. Returns `null` when no filtering applies (AD disabled, no usuarioId, or ADMIN) and an array of allowed `codigo_atendimento` otherwise (empty array = none allowed). Refactor `routes/atendimentos.js` (`/atendimentos`, `/atendimentos/agrupados`) and `routes/senhas.js` (`/senhas/espera`) to use it.
- **O3** — Remove the redundant `require('../db-helpers')` inside the `/senhas/espera` handler (`routes/senhas.js:137`); it shadows the top-level import and its aliases are unused.
- **O4** — In `POST /senhas/encaminhar`, replace `tempo_atendimento = 10` with the real elapsed calculation used by `concluir` (from `data_atendimento || data_chamada` to now), with the same fallback.

## Data Flow (unchanged)

Totem → `POST /senhas/gerar` (public) → `fila_senha` + `operacao` rows → Socket `nova-senha-espera`. Operator dashboard (authenticated) → `chamar-proxima` claims next → updates `fila_senha`/`operacao` → Socket `chamar-senha` + stats/guiches broadcasts → TV (public) renders. The fixes change guards and atomicity, not the flow or socket contract.

## Error Handling

- Auth failures: `401` (no/invalid token) / `403` (not admin) via existing middleware.
- Paused guichê: `409` with message.
- DB transaction failure in B2: `ROLLBACK` then `500` with the error message (existing pattern).
- `corSafe` prevents `TypeError` on null colors everywhere.

## Testing / Verification

No automated framework. Scripted smoke test:
1. Boot server; confirm clean startup and `.jwt-secret` is created when no env var is set.
2. Without a token: protected endpoints (`chamar-proxima`, `concluir`, `POST /servicos`, …) return 401/403; public endpoints (`gerar`, `ultimas`, `guiches-ativos`, `GET /atendimentos`) still return 200.
3. With an operator token (via dashboard or curl): full call→conclude flow works; concluded ticket logs the chosen `classificacao` (B1).
4. Pause a guichê, attempt `chamar-proxima` → 409 (B4); resume → works.
5. B2: fire two concurrent `chamar-proxima` for the same service and assert two distinct senhas (or one call + one "fila vazia"), never the same senha twice.
6. Totem ticket generation and TV display verified unbroken end-to-end.

## Out of Scope

- Deleting the dead `POST/DELETE /atendimentos` endpoints (only guarded here).
- Rate limiting on `/login`.
- Persisting pause state across restarts.
- Frontend changes (none required).
- The cross-app color-name inconsistency (`painel.html` uses English `'red'` while DB stores Portuguese `'VERMELHO'`) — noted, not addressed here.
