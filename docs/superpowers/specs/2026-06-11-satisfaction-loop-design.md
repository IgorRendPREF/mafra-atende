# Close the Satisfaction Loop (Theme A) — Design

**Date:** 2026-06-11
**Status:** Approved (design)
**Scope:** Backend integrity hardening for the satisfaction survey + a new satisfaction analytics report. Frontend kiosk flow already exists and needs no changes.

## Goal

Make the satisfaction survey produce trustworthy data and surface it to supervisors. Today `satisfacao.html` works end-to-end as a kiosk but (a) accepts ratings for any/old ticket and unlimited duplicates, and (b) no report ever reads the collected data.

## Context

- **Access model (decided):** a shared LAN tablet/kiosk near the exit, running `frontend/satisfacao.html`. That page is already complete for this use: senha entry via on-screen keypad → 5-emoji scale (1 Péssimo … 5 Excelente) + optional comment → submit → thank-you screen that auto-returns to start after 4s. It already sends `{ senha, operacao_id, operador, guiche, nota, comentarios }`. **No frontend changes required.**
- **Backend today:** `routes/satisfacao.js` has `GET /satisfacao/buscar-senha` (returns the last `operacao` row for a senha, joined to operador/atendimento) and `POST /satisfacao/avaliar` (inserts into `pesquisa_satisfacao`). Neither validates ticket state nor prevents duplicates.
- **Data:** `pesquisa_satisfacao(codigo, senha, codigo_operacao, operador, guiche, nota CHECK 1..5, comentarios, data_hora DEFAULT CURRENT_TIMESTAMP)`. `data_hora` is a real `'YYYY-MM-DD HH:MM:SS'` timestamp (unlike the legacy reports, which filter on `operacao.data_impressao`).
- **Reports today:** `routes/relatorios.js` exposes `/relatorios/{geral,por-servico,por-operador,detalhado}`; `relatorios.html` renders them with a shared date-range filter, CSV export, and print CSS. No satisfaction report exists.
- **Tests:** `npm test` (`node --test`) with the `_testenv.js` temp-DB harness is in place.

## Part 1 — Survey integrity (backend hardening)

Policy (confirmed): **one rating per senha, and only for tickets actually called today.**

**`GET /satisfacao/buscar-senha`** — add two guards to the existing query/handler:
1. Only match a ticket that was actually called and is from today: `WHERE o.senha = ? AND o.data_chamada IS NOT NULL AND date(o.data_impressao) = date('now')`. If no row, return the existing 404 shape with message "Senha não encontrada ou não atendida hoje."
2. If this ticket has already been rated, return a distinct response the kiosk can show — `{ success: false, alreadyRated: true, message: 'Esta senha já foi avaliada. Obrigado!' }` with HTTP 409. **Duplicate key:** senhas reset daily (the counter restarts), so the same senha string recurs every day — the check must be scoped to *this* ticket instance, not the senha forever. Match an existing `pesquisa_satisfacao` row by `codigo_operacao = <operacao_id>` (the unique per-ticket id from this same lookup); the `data_hora`-today scoping is implicit since `buscar-senha` only resolves today's called tickets.

**`POST /satisfacao/avaliar`** — defense in depth (authoritative at the write path, for the kiosk and any direct caller): before inserting, reject a duplicate. Use `codigo_operacao` as the key when provided (`WHERE codigo_operacao = ?`); when it is absent, fall back to `WHERE senha = ? AND date(data_hora) = date('now')` (so yesterday's identically-named senha never blocks today's). If a match exists, reject with HTTP 409 `{ success:false, message:'Esta senha já foi avaliada.' }`. Keep the existing insert otherwise.

No schema change. `nota` is already validated by the column `CHECK(nota BETWEEN 1 AND 5)`; keep the existing `parseInt` and required-field checks.

*(Optional, low priority)* add a link/button on the portal (`index.html`) for staff to open the kiosk page. Not required for the feature.

## Part 2 — Satisfaction report

**Endpoint:** `GET /api/relatorios/satisfacao` in `routes/relatorios.js`, following the structure of the existing report handlers. Query params: `data_inicial`, `data_final` (optional; default to today when absent, matching `/relatorios/geral`); optional `operador` and `codigo_atendimento` filters. All date filtering uses `date(ps.data_hora) BETWEEN ? AND ?` on `pesquisa_satisfacao` (NOT `data_impressao`, since this table has its own timestamp).

Response shape (single JSON object):
```
{
  resumo: { total, media, pct_satisfeito },          // count, avg nota (1 decimal), % with nota>=4
  distribuicao: [ { nota: 1..5, total, pct } ],        // one row per score, zero-filled
  por_operador: [ { operador, total, media } ],        // ordered by total desc (most responses first)
  por_servico:  [ { servico, total, media } ],         // joined to atendimento.nome_principal
  comentarios:  [ { nota, operador, guiche, servico, comentarios, data_hora } ]  // non-empty comments, recent first, capped (e.g. 200)
}
```
Joins: `pesquisa_satisfacao ps LEFT JOIN operacao o ON ps.codigo_operacao = o.codigo LEFT JOIN atendimento a ON o.codigo_atendimento = a.codigo`. `por_operador` groups by `ps.operador` (already stored on the rating); `por_servico` groups by the joined `a.nome_principal` (fallback label when null). Averages computed in SQL (`ROUND(AVG(nota),1)`); `distribuicao` zero-fills missing scores in JS so all of 1–5 appear.

**UI:** a new **"Satisfação"** tab/section in `relatorios.html`, consistent with the existing report sections: the shared date-range filter drives it; render the headline KPIs, the 1–5 distribution (bars or a simple table), the by-operator and by-service tables, and the comments feed. Wire it into the existing **CSV export** and **print** affordances so it behaves like the other reports. No new design tokens (use the current design system).

## Error handling

- Survey guards return friendly Portuguese messages (404 for not-found/not-served, 409 for already-rated). The kiosk already shows `data.message` for non-success and resets, so no frontend change is required.
- The report endpoint returns an empty-but-valid shape (zero totals, zero-filled distribution, empty arrays) when there are no ratings in range, so the UI renders cleanly with no data.

## Testing

Add `backend/satisfacao.test.js` to the suite (uses the `_testenv.js` harness; AD disabled by default):
- **buscar-senha:** seed a called-today ticket → 200 with ticketInfo; an unknown/never-called senha → 404; a senha already rated → 409 `alreadyRated`.
- **avaliar:** first rating → 200 success + row in `pesquisa_satisfacao`; second rating for the same senha → 409.
- **report:** insert a spread of ratings across operators/services → `GET /api/relatorios/satisfacao` returns correct `total`, `media`, `pct_satisfeito`, a fully zero-filled `distribuicao` (all 1–5 present), and per-operator/per-service aggregates; comments feed returns only non-empty comments.

Helper note: tests will insert `pesquisa_satisfacao` and supporting `operacao` rows directly (the harness already seeds operators/services), then call the endpoints via supertest.

## Out of Scope

- Any change to the survey's visual flow / emoji scale.
- QR codes / exposing the server to citizen phones (the access model is a LAN kiosk).
- Charts/graphs for satisfaction (Theme B will add the visualization layer; this report ships as KPIs + tables, consistent with the current reports).
- Editing/deleting ratings; per-rating moderation of comments.
- Peak-hours and other Theme B analytics.

## Verification

`npm test` passes including the new `satisfacao.test.js`. Manually: open `relatorios.html` → Satisfação tab shows KPIs/distribution/tables/comments and respects the date filter; CSV/print include the satisfaction data; the kiosk rejects a second rating of the same senha and a never-served senha with friendly messages.
