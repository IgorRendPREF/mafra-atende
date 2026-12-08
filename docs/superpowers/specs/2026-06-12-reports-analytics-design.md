# Reports Analytics (Theme B) — Design

**Date:** 2026-06-12
**Status:** Approved (design)
**Scope:** Add peak-hours / staffing analytics to the reports page, and fix the latent offline-LAN failure of the existing charts by vendoring Chart.js locally.

## Context

- `frontend/relatorios.html` already renders three Chart.js charts via `loadCharts()`, but loads the library from a **CDN** (`<script src="https://cdn.jsdelivr.net/npm/chart.js">`). On an isolated municipal LAN this fails silently (the `catch` logs "Erro ao renderizar gráficos") — so the charts don't work where the app actually runs.
- Font Awesome is already vendored: `index.js` does `app.use('/vendor/fa', express.static(path.join(__dirname, '../node_modules/@fortawesome/fontawesome-free')))`.
- Report endpoints in `routes/relatorios.js` follow a pattern: date-range filter (`data_inicial`/`data_final`, default today via `getLegacyDate()`), optional `codigo_atendimento` (comma-separated → `IN (...)`), and OU enforcement via `getAllowedAtendimentoIds(usuarioId)`.
- `operacao` timestamps: `data_impressao`/`data_chamada` are **local** `YYYY-MM-DD` strings; `hora_chamada`/`hora_impressao` are **local** `HHMMSS` strings. A called ticket has `data_chamada IS NOT NULL`.
- The reports UI loads sections via `loadFilterServices().then(() => { loadKPIs(); loadCharts(); loadDetailedReport(); loadSatisfacao(); })` and re-runs them on the date-filter submit; queries are built with `getQueryString(true)`.
- Tests: `node:test` + `supertest`, harness `backend/_testenv.js` (temp DB, seeded `TESTOP`/`ADMIN`), `npm test`.

## Part 1 — Vendor Chart.js locally (prerequisite fix)

- `npm install --save chart.js`.
- In `backend/index.js`, add (next to the FA line): `app.use('/vendor/chartjs', express.static(path.join(__dirname, '../node_modules/chart.js/dist')));`
- In `frontend/relatorios.html`, replace `<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>` with the local UMD build, e.g. `<script src="/vendor/chartjs/chart.umd.js"></script>` (confirm the exact dist filename after install — Chart.js v4 ships `dist/chart.umd.js`).
- No change to `loadCharts()` — the global `Chart` is still defined, now served locally so the existing three charts work offline.

## Part 2 — Peak-hours endpoint

`GET /api/relatorios/horarios` in `routes/relatorios.js`, mirroring the existing handlers (date default = today; comma-separated `codigo_atendimento` → `IN (...)`; OU enforcement). Counts **called** tickets (`data_chamada IS NOT NULL`) in range. Response:
```
{
  por_hora:        [ { hora: 0..23, total } ],   // zero-filled all 24 hours
  por_dia_semana:  [ { dow: 0..6, total } ]      // zero-filled Sun(0)..Sat(6)
}
```
SQL: filter on `data_impressao BETWEEN ? AND ?` (consistent with sibling reports); group hour via `CAST(substr(hora_chamada,1,2) AS INTEGER)`; group weekday via `CAST(strftime('%w', data_impressao) AS INTEGER)`. Zero-fill the missing hours/weekdays in JS so the charts always show full axes. (Both `hora_chamada` and `data_impressao` are local, so no UTC adjustment.)

## Part 3 — UI: "Movimento por Horário" section

Add a section to `relatorios.html` consistent with the existing `.charts-grid`/`.chart-box` styling and the satisfaction section pattern:
- **KPI row:** two cards — *Horário de pico* (the hour with the most calls, formatted `HHh`) and *Dia mais movimentado* (busiest weekday name in pt-BR), derived in JS from the endpoint data. Show `—` when there's no data.
- **Two bar charts** (Chart.js): volume by hour-of-day (24 bars) and volume by weekday (7 bars), in canvases inside `.chart-box` containers.
- A `loadHorarios()` function fetches `/api/relatorios/horarios?${getQueryString(true)}`, renders the KPIs and (re)creates the two charts (destroying prior instances on re-filter, as `loadCharts()` already does for its charts). Wire `loadHorarios()` into both the init `.then(...)` chain and the date-filter submit handler, right after `loadSatisfacao()`.
- Weekday labels: `['Dom','Seg','Ter','Qua','Qui','Sex','Sáb']` indexed by `dow`.

## Error handling
- Endpoint returns the zero-filled shape (all 24 hours / 7 days at 0) when there are no tickets in range, so charts render empty axes cleanly.
- `loadHorarios()` wraps fetch/render in try/catch and logs (like `loadCharts()`); a failure leaves the rest of the page working.

## Testing
- `backend/relatorios-horarios.test.js` (or append to an existing report test): seed a few **called** `operacao` rows at known hours and dates (controlling `hora_chamada` and `data_impressao`), call `GET /api/relatorios/horarios?data_inicial=…&data_final=…`, and assert: `por_hora` has 24 entries with the right counts in the right hour buckets and 0 elsewhere; `por_dia_semana` has 7 entries with the correct weekday bucket. Confirms zero-filling and bucketing.
- Charts + vendoring: verified by booting and confirming `/vendor/chartjs/chart.umd.js` serves 200 and `relatorios.html` serves 200; best-effort visual check that the four charts render.

## Out of scope
- Hour×weekday **heatmap** (bars are the staffing answer; heatmap is much more code for marginal gain).
- Configurable SLA / wait-time-target KPI.
- Satisfaction-over-time trend chart (belongs with the satisfaction report; possible later add).
- Any change to the existing three charts beyond the vendoring swap.

## Verification checklist
- `npm test` green incl. the new horarios test.
- `/vendor/chartjs/chart.umd.js` → 200; `relatorios.html` → 200; the existing 3 charts + 2 new charts render (no CDN dependency).
- Peak-hour / busiest-weekday KPIs reflect the data and respect the date filter; empty range renders cleanly.
