# Reports Analytics (Theme B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add peak-hours/staffing analytics to the reports page and fix the existing charts breaking offline by vendoring Chart.js locally.

**Architecture:** Vendor Chart.js via `express.static` (like Font Awesome); add a `GET /api/relatorios/horarios` aggregation endpoint; add a "Movimento por Horário" section to `relatorios.html` (two Chart.js bar charts + busiest-hour/weekday KPIs) wired into the existing date-filter load flow.

**Tech Stack:** Node 18+/Express 5, SQLite3, Chart.js (vendored), vanilla JS, `node:test` + `supertest`.

**Spec:** `docs/superpowers/specs/2026-06-12-reports-analytics-design.md`

---

## File Map

| File | Change |
|---|---|
| `package.json` / `package-lock.json` | add `chart.js` dependency |
| `backend/index.js` | serve `/vendor/chartjs` from `node_modules/chart.js/dist` |
| `frontend/relatorios.html` | local Chart.js `<script>`; new "Movimento por Horário" section + `loadHorarios()`; wire into load flow |
| `backend/routes/relatorios.js` | new `GET /relatorios/horarios` endpoint |
| `backend/relatorios-horarios.test.js` | **Create** — endpoint test |

**Verify conventions:** `npm test` = `node --test`. Boot = `node backend/index.js` (port 8059); stop `Get-Process node | Stop-Process -Force`; fetch via `127.0.0.1`.

---

## Task 1: Vendor Chart.js locally

**Files:**
- Modify: `package.json`, `package-lock.json`, `backend/index.js`, `frontend/relatorios.html`

- [ ] **Step 1: Install Chart.js**

```bash
npm install --save chart.js
```
Expected: adds `chart.js` to dependencies, no errors.

- [ ] **Step 2: Confirm the UMD dist filename**

```bash
node --eval "console.log(require('fs').readdirSync('node_modules/chart.js/dist').filter(f=>f.includes('umd')))"
```
Expected: includes `chart.umd.js` (Chart.js v4). Use that exact filename in Steps 3–4. (If it differs, use the actual `*.umd.js` name consistently.)

- [ ] **Step 3: Serve the vendored lib in `backend/index.js`**

Find:
```js
// Serve Font Awesome locally (LAN fallback — no CDN dependency)
app.use('/vendor/fa', express.static(path.join(__dirname, '../node_modules/@fortawesome/fontawesome-free')));
```
Add immediately after it:
```js
// Serve Chart.js locally (LAN — no CDN dependency)
app.use('/vendor/chartjs', express.static(path.join(__dirname, '../node_modules/chart.js/dist')));
```

- [ ] **Step 4: Point the report page at the local lib**

In `frontend/relatorios.html`, replace:
```html
  <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
```
with:
```html
  <script src="/vendor/chartjs/chart.umd.js"></script>
```

- [ ] **Step 5: Verify the lib serves and the existing charts still load**

Boot the server, then:
```bash
node --eval "(async()=>{const b='http://127.0.0.1:8059';const lib=await fetch(b+'/vendor/chartjs/chart.umd.js');const page=await fetch(b+'/relatorios.html');console.log('chart.umd.js:', lib.status, '| content-type:', (lib.headers.get('content-type')||''), '| relatorios.html:', page.status);})().catch(e=>console.log('ERR',e.message));"
```
Expected: `chart.umd.js: 200 | content-type: ...javascript... | relatorios.html: 200`. (Best-effort: open `relatorios.html` in a browser — the three existing charts render with no console CDN error.) Stop the server.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json backend/index.js frontend/relatorios.html
git commit -m "fix(relatorios): vendor Chart.js locally (offline LAN); drop CDN dependency"
```
End the message with: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`

---

## Task 2: Peak-hours endpoint + test

**Files:**
- Modify: `backend/routes/relatorios.js`
- Create: `backend/relatorios-horarios.test.js`

`relatorios.js` already imports `getLegacyDate` (from `../db-helpers`) and `getAllowedAtendimentoIds` (from `../access-control`).

- [ ] **Step 1: Write the failing test — create `backend/relatorios-horarios.test.js`**

```js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown } = require('./_testenv');
const { dbGet, dbRun } = require('./db-helpers');

before(setup);
after(teardown);
beforeEach(async () => { await dbRun("DELETE FROM operacao"); });

test('relatorios/horarios buckets called tickets by hour and weekday (zero-filled)', async () => {
  const svc = (await dbGet("SELECT codigo FROM atendimento ORDER BY codigo ASC LIMIT 1")).codigo;
  const d = '2026-06-10';
  const ins = (hora) => dbRun(
    `INSERT INTO operacao (codigo_operacao, codigo_atendimento, senha, data_impressao, hora_impressao, data_chamada, hora_chamada)
     VALUES (1, ?, 'X', ?, ?, ?, ?)`,
    [svc, d, hora, d, hora]
  );
  await ins('083000'); // 08h
  await ins('083500'); // 08h
  await ins('143000'); // 14h

  const res = await request(app).get(`/api/relatorios/horarios?data_inicial=${d}&data_final=${d}`);
  assert.equal(res.status, 200);

  assert.equal(res.body.por_hora.length, 24);
  const byHora = Object.fromEntries(res.body.por_hora.map(h => [h.hora, h.total]));
  assert.equal(byHora[8], 2);
  assert.equal(byHora[14], 1);
  assert.equal(byHora[0], 0);

  assert.equal(res.body.por_dia_semana.length, 7);
  const dow = new Date(d + 'T12:00:00').getDay(); // 0=Sun, matches SQLite strftime('%w')
  const byDow = Object.fromEntries(res.body.por_dia_semana.map(x => [x.dow, x.total]));
  assert.equal(byDow[dow], 3);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test`
Expected: the new test fails with 404 (endpoint not defined). Other files pass.

- [ ] **Step 3: Implement the endpoint — add to `backend/routes/relatorios.js`**

Add this handler after the existing `/relatorios/satisfacao` handler and before `module.exports = router;`:
```js
router.get('/relatorios/horarios', async (req, res) => {
  const { data_inicial, data_final, codigo_atendimento, usuarioId } = req.query;
  try {
    // Count CALLED tickets in the date range (data_impressao is local 'YYYY-MM-DD';
    // hora_chamada is local 'HHMMSS' — both local, no UTC adjustment needed).
    let where = ["data_chamada IS NOT NULL"];
    let params = [];

    if (data_inicial && data_final) {
      where.push("data_impressao BETWEEN ? AND ?");
      params.push(data_inicial, data_final);
    } else {
      const today = getLegacyDate();
      where.push("data_impressao BETWEEN ? AND ?");
      params.push(today, today);
    }

    if (codigo_atendimento) {
      const ids = String(codigo_atendimento).split(',').map(v => parseInt(v.trim(), 10)).filter(Boolean);
      if (ids.length === 1) { where.push("codigo_atendimento = ?"); params.push(ids[0]); }
      else if (ids.length > 1) { const ph = ids.map(() => '?').join(','); where.push(`codigo_atendimento IN (${ph})`); params.push(...ids); }
    }

    const allowedIds = await getAllowedAtendimentoIds(usuarioId);
    if (allowedIds !== null) {
      if (allowedIds.length === 0) { where.push("1 = 0"); }
      else { const ph = allowedIds.map(() => '?').join(','); where.push(`codigo_atendimento IN (${ph})`); params.push(...allowedIds); }
    }

    const whereStr = `WHERE ${where.join(" AND ")}`;

    const horaRows = await dbAll(
      `SELECT CAST(substr(hora_chamada, 1, 2) AS INTEGER) as hora, COUNT(*) as total
       FROM operacao ${whereStr} GROUP BY hora`, params);
    const dowRows = await dbAll(
      `SELECT CAST(strftime('%w', data_impressao) AS INTEGER) as dow, COUNT(*) as total
       FROM operacao ${whereStr} GROUP BY dow`, params);

    const horaMap = {};
    horaRows.forEach(r => { if (r.hora !== null) horaMap[r.hora] = r.total; });
    const por_hora = Array.from({ length: 24 }, (_, h) => ({ hora: h, total: horaMap[h] || 0 }));

    const dowMap = {};
    dowRows.forEach(r => { if (r.dow !== null) dowMap[r.dow] = r.total; });
    const por_dia_semana = Array.from({ length: 7 }, (_, d) => ({ dow: d, total: dowMap[d] || 0 }));

    res.json({ por_hora, por_dia_semana });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test`
Expected: all pass, `# fail 0`, including the horarios test (`por_hora` 24 entries with hour 8=2, 14=1; `por_dia_semana` 7 entries with the computed weekday = 3).

- [ ] **Step 5: Commit**

```bash
git add backend/routes/relatorios.js backend/relatorios-horarios.test.js
git commit -m "feat(relatorios): peak-hours endpoint (volume by hour-of-day + weekday)"
```
End with the Co-Authored-By trailer.

---

## Task 3: "Movimento por Horário" UI section

**Files:**
- Modify: `frontend/relatorios.html`

Context: chart instances are declared near line 429 (`let chartFila = null; let chartEspera = null; let chartOperador = null;`). The reports load on init via `loadFilterServices().then(() => { loadKPIs(); loadCharts(); loadDetailedReport(); loadSatisfacao(); });` and re-run in the `#filter-form` submit handler (`document.getElementById('filter-form').addEventListener('submit', …)`), where `loadSatisfacao();` is also called. `loadCharts()` shows the chart pattern (destroy-before-recreate, `new Chart(ctx, {type:'bar', …})`). `Auth.apiFetch` + `getQueryString(true)` are used for all report fetches.

- [ ] **Step 1: Add the section HTML**

Insert this block immediately AFTER the operator-productivity chart panel (the `<div class="glass-panel ...">` containing `<canvas id="chart-operadores">`, which closes around line 289) and BEFORE the `<!-- Detailed Report Panel -->`:
```html
    <!-- Movimento por Horário -->
    <div class="glass-panel slide-in" style="animation-delay: 0.27s; margin-bottom: 25px;">
      <h3 style="font-size: 1.15rem; margin-bottom: 20px; border-bottom: 1px solid var(--b1); padding-bottom: 10px;">
        <i class="fa-solid fa-clock" style="color: var(--accent-strong); margin-right: 6px;"></i> Movimento por Horário
      </h3>
      <div style="display:flex; gap:12px; flex-wrap:wrap; margin-bottom:20px;">
        <div style="flex:1; min-width:160px; background:var(--s2); border:1px solid var(--b1); border-radius:8px; padding:12px 16px;">
          <div style="font-size:0.72rem; color:var(--t3); text-transform:uppercase;">Horário de pico</div>
          <div id="kpi-pico-hora" style="font-size:1.6rem; font-weight:700; color:var(--t1);">—</div>
        </div>
        <div style="flex:1; min-width:160px; background:var(--s2); border:1px solid var(--b1); border-radius:8px; padding:12px 16px;">
          <div style="font-size:0.72rem; color:var(--t3); text-transform:uppercase;">Dia mais movimentado</div>
          <div id="kpi-pico-dia" style="font-size:1.6rem; font-weight:700; color:var(--t1);">—</div>
        </div>
      </div>
      <div class="chart-container" style="height: 280px; margin-bottom: 24px;">
        <canvas id="chart-por-hora"></canvas>
      </div>
      <div class="chart-container" style="height: 260px;">
        <canvas id="chart-por-dow"></canvas>
      </div>
    </div>
```

- [ ] **Step 2: Declare the new chart instances**

Find:
```js
    let chartFila = null;
    let chartEspera = null;
    let chartOperador = null;
```
Replace with:
```js
    let chartFila = null;
    let chartEspera = null;
    let chartOperador = null;
    let chartHora = null;
    let chartDow = null;
    const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
```

- [ ] **Step 3: Add `loadHorarios()`**

Add this function in the `<script>` block right after the `loadCharts()` function (find the end of `loadCharts` — the `}` that closes it — and insert after it):
```js
    // Peak-hours analytics: volume by hour-of-day + weekday, with busiest-hour/day KPIs.
    async function loadHorarios() {
      try {
        const res = await Auth.apiFetch(`/api/relatorios/horarios?${getQueryString(true)}`);
        const data = await res.json();

        const peakHora = data.por_hora.reduce((a, b) => (b.total > a.total ? b : a), { hora: null, total: -1 });
        const peakDow = data.por_dia_semana.reduce((a, b) => (b.total > a.total ? b : a), { dow: null, total: -1 });
        document.getElementById('kpi-pico-hora').textContent = peakHora.total > 0 ? `${String(peakHora.hora).padStart(2, '0')}h` : '—';
        document.getElementById('kpi-pico-dia').textContent = peakDow.total > 0 ? WEEKDAYS[peakDow.dow] : '—';

        if (chartHora) chartHora.destroy();
        if (chartDow) chartDow.destroy();

        const barOptions = {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { labels: { color: 'var(--t1)', font: { family: 'Plus Jakarta Sans', size: 11 } } } },
          scales: {
            x: { ticks: { color: 'var(--t2)' }, grid: { color: 'rgba(255,255,255,0.04)' } },
            y: { beginAtZero: true, ticks: { color: 'var(--t2)', precision: 0 }, grid: { color: 'rgba(255,255,255,0.04)' } }
          }
        };

        const ctxH = document.getElementById('chart-por-hora').getContext('2d');
        chartHora = new Chart(ctxH, {
          type: 'bar',
          data: {
            labels: data.por_hora.map(h => `${String(h.hora).padStart(2, '0')}h`),
            datasets: [{ label: 'Atendimentos por hora', data: data.por_hora.map(h => h.total), backgroundColor: 'rgba(25, 118, 210, 0.7)', borderColor: 'var(--b1)', borderWidth: 1, borderRadius: 4 }]
          },
          options: barOptions
        });

        const ctxD = document.getElementById('chart-por-dow').getContext('2d');
        chartDow = new Chart(ctxD, {
          type: 'bar',
          data: {
            labels: data.por_dia_semana.map(x => WEEKDAYS[x.dow]),
            datasets: [{ label: 'Atendimentos por dia da semana', data: data.por_dia_semana.map(x => x.total), backgroundColor: 'rgba(46, 125, 50, 0.7)', borderColor: 'var(--b1)', borderWidth: 1, borderRadius: 4 }]
          },
          options: barOptions
        });
      } catch (err) {
        console.error('Erro ao carregar horários:', err);
      }
    }
```

- [ ] **Step 4: Wire `loadHorarios()` into both load sites**

There are exactly two `loadSatisfacao();` calls — one in the init `loadFilterServices().then(() => { … })` chain and one in the `#filter-form` submit handler. After EACH `loadSatisfacao();`, add `loadHorarios();` on the next line (same indentation). Both call sites must end up calling `loadHorarios()` so the section loads on first render and refreshes on date-filter change.

- [ ] **Step 5: Verify the page serves and the endpoint feeds it**

`npm test` → still `# fail 0` (no backend logic change beyond Task 2). Boot the server, then:
```bash
node --eval "(async()=>{const b='http://127.0.0.1:8059';const t=new Date().toLocaleDateString('en-CA');const e=await fetch(b+'/api/relatorios/horarios?data_inicial='+t+'&data_final='+t);const j=await e.json();console.log('endpoint:', e.status, '| por_hora:', j.por_hora&&j.por_hora.length, '| por_dia_semana:', j.por_dia_semana&&j.por_dia_semana.length);const p=await fetch(b+'/relatorios.html');console.log('relatorios.html:', p.status);})().catch(e=>console.log('ERR',e.message));"
```
Expected: `endpoint: 200 | por_hora: 24 | por_dia_semana: 7` and `relatorios.html: 200`. (Best-effort: open `relatorios.html` as ADMIN — the "Movimento por Horário" section shows two bar charts + the two KPI cards, and changing the date filter refreshes them.) Stop the server.

- [ ] **Step 6: Commit**

```bash
git add frontend/relatorios.html
git commit -m "feat(relatorios): Movimento por Horário section (hour/weekday bars + peak KPIs)"
```
End with the Co-Authored-By trailer.

---

## Final verification

- [ ] `npm test` → all pass, `# fail 0` (incl. the horarios endpoint test).
- [ ] Boot once; `/vendor/chartjs/chart.umd.js` → 200, `/api/relatorios/horarios` → 200 with 24/7 buckets, `relatorios.html` → 200. Stop the server.
