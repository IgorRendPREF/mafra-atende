# Satisfaction Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the satisfaction survey produce trustworthy data (served-today, one-rating-per-ticket) and surface it to supervisors via a new satisfaction report.

**Architecture:** Two small backend guards in `routes/satisfacao.js`; a new read-only aggregation endpoint in `routes/relatorios.js`; a self-contained "Satisfação" section in `relatorios.html`. The kiosk frontend (`satisfacao.html`) is already complete and is NOT modified. Tests use the existing `node:test` + `_testenv.js` temp-DB harness.

**Tech Stack:** Node 18+ / Express 5, SQLite3, `node:test` + `supertest`, vanilla JS frontend.

**Spec:** `docs/superpowers/specs/2026-06-11-satisfaction-loop-design.md`

---

## File Map

| File | Change |
|---|---|
| `backend/routes/satisfacao.js` | Guard `buscar-senha` (served-today + alreadyRated 409); guard `avaliar` (duplicate 409) |
| `backend/routes/relatorios.js` | Add `GET /relatorios/satisfacao` aggregation endpoint |
| `backend/satisfacao.test.js` | **Create** — tests for both guards + the report |
| `frontend/relatorios.html` | Add a "Satisfação" section + `loadSatisfacao()` + CSV export, wired into the existing load/filter flow |

**Verification convention:** `npm test` runs `node --test`. "Boot the server" = `node backend/index.js` (port 8059); stop with `Get-Process node | Stop-Process -Force`; use `127.0.0.1` in fetch checks.

---

## Task 1: Survey integrity guards + tests

**Files:**
- Modify: `backend/routes/satisfacao.js`
- Create: `backend/satisfacao.test.js`

- [ ] **Step 1: Write the failing tests — create `backend/satisfacao.test.js`**

```js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown } = require('./_testenv');
const { dbRun, dbGet } = require('./db-helpers');

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Insert a "called today" operacao row for a senha and return its codigo (operacao_id).
async function seedCalledTicket(senha, { operador = 'TESTOP', guiche = '5', atendimento = null } = {}) {
  const svc = atendimento || (await dbGet("SELECT codigo FROM atendimento ORDER BY codigo ASC LIMIT 1")).codigo;
  const r = await dbRun(
    `INSERT INTO operacao (codigo_operacao, codigo_atendimento, senha, data_impressao, hora_impressao, data_chamada, hora_chamada, codigo_operador_chamada)
     VALUES (2, ?, ?, ?, '090000', ?, '090500', (SELECT codigo FROM operador WHERE nome='TESTOP'))`,
    [svc, senha.toUpperCase(), today(), today()]
  );
  return r.lastID;
}

before(setup);
after(teardown);

// Isolate tests: each shares the one process DB, so reset the volatile tables
// before each test (operators/services/config seeded by setup() stay).
beforeEach(async () => {
  await dbRun("DELETE FROM pesquisa_satisfacao");
  await dbRun("DELETE FROM operacao");
});

test('buscar-senha returns ticket info for a called-today ticket', async () => {
  await seedCalledTicket('TG010');
  const res = await request(app).get('/api/satisfacao/buscar-senha?senha=TG010');
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.ticketInfo.senha, 'TG010');
  assert.ok(res.body.ticketInfo.operacao_id);
});

test('buscar-senha 404s for an unknown / never-called senha', async () => {
  const res = await request(app).get('/api/satisfacao/buscar-senha?senha=ZZ999');
  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
});

test('avaliar stores a rating, then rejects a duplicate for the same ticket', async () => {
  const opId = await seedCalledTicket('TG011');
  const first = await request(app).post('/api/satisfacao/avaliar')
    .send({ senha: 'TG011', operacao_id: opId, operador: 'TESTOP', guiche: '5', nota: 5, comentarios: 'Ótimo' });
  assert.equal(first.status, 200);
  assert.equal(first.body.success, true);
  const stored = await dbGet("SELECT nota FROM pesquisa_satisfacao WHERE codigo_operacao = ?", [opId]);
  assert.equal(stored.nota, 5);

  const dup = await request(app).post('/api/satisfacao/avaliar')
    .send({ senha: 'TG011', operacao_id: opId, operador: 'TESTOP', guiche: '5', nota: 1 });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.success, false);
});

test('buscar-senha 409s (alreadyRated) once a ticket has been rated', async () => {
  const opId = await seedCalledTicket('TG012');
  await request(app).post('/api/satisfacao/avaliar')
    .send({ senha: 'TG012', operacao_id: opId, operador: 'TESTOP', guiche: '5', nota: 4 });
  const res = await request(app).get('/api/satisfacao/buscar-senha?senha=TG012');
  assert.equal(res.status, 409);
  assert.equal(res.body.alreadyRated, true);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npm test`
Expected: the new `satisfacao.test.js` has failures — the duplicate/alreadyRated cases fail because the current code neither restricts to served-today nor blocks duplicates (e.g. `dup` returns 200 instead of 409; `buscar-senha` returns 200 instead of 409). Other test files still pass.

- [ ] **Step 3: Implement the guards — update `backend/routes/satisfacao.js`**

First, update the import line at the top from:
```js
const { dbGet, dbAll, dbRun } = require('../db-helpers');
```
to (we need the local "today" string — `data_impressao` is stored as a local `YYYY-MM-DD`, so comparing against UTC `date('now')` would be wrong near midnight):
```js
const { dbGet, dbAll, dbRun, getLegacyDate } = require('../db-helpers');
```

Replace the entire `GET /satisfacao/buscar-senha` handler with:
```js
router.get('/satisfacao/buscar-senha', async (req, res) => {
  const { senha } = req.query;
  if (!senha) return res.status(400).json({ error: 'Senha é obrigatória' });

  try {
    // Only resolve a ticket that was actually called and is from today.
    const ticketInfo = await dbGet(`
      SELECT o.codigo as operacao_id, o.senha, o.guiche, op.nome as operador_nome, a.nome_principal as servico_nome
      FROM operacao o
      LEFT JOIN operador op ON o.codigo_operador_chamada = op.codigo
      LEFT JOIN atendimento a ON o.codigo_atendimento = a.codigo
      WHERE o.senha = ? AND o.data_chamada IS NOT NULL AND date(o.data_impressao) = ?
      ORDER BY o.codigo DESC LIMIT 1
    `, [senha.toUpperCase(), getLegacyDate()]);

    if (!ticketInfo) {
      return res.status(404).json({ success: false, message: 'Senha não encontrada ou não atendida hoje.' });
    }

    // One rating per ticket: block if this operação was already rated.
    const existing = await dbGet(
      "SELECT codigo FROM pesquisa_satisfacao WHERE codigo_operacao = ?",
      [ticketInfo.operacao_id]
    );
    if (existing) {
      return res.status(409).json({ success: false, alreadyRated: true, message: 'Esta senha já foi avaliada. Obrigado!' });
    }

    res.json({ success: true, ticketInfo });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

Replace the entire `POST /satisfacao/avaliar` handler with:
```js
router.post('/satisfacao/avaliar', async (req, res) => {
  const { senha, operacao_id, operador, guiche, nota, comentarios } = req.body;
  if (!senha || !nota) return res.status(400).json({ error: 'Senha e nota são obrigatórias' });

  try {
    // Reject duplicates. Prefer the unique per-ticket id; fall back to senha+today
    // (senhas reset daily, so an identically-named senha from another day must not block).
    let existing;
    if (operacao_id) {
      existing = await dbGet("SELECT codigo FROM pesquisa_satisfacao WHERE codigo_operacao = ?", [operacao_id]);
    } else {
      existing = await dbGet(
        "SELECT codigo FROM pesquisa_satisfacao WHERE senha = ? AND date(data_hora, 'localtime') = date('now', 'localtime')",
        [senha.toUpperCase()]
      );
    }
    if (existing) {
      return res.status(409).json({ success: false, message: 'Esta senha já foi avaliada.' });
    }

    await dbRun(`
      INSERT INTO pesquisa_satisfacao (senha, codigo_operacao, operador, guiche, nota, comentarios)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [senha.toUpperCase(), operacao_id || null, operador || null, guiche || null, parseInt(nota, 10), comentarios || '']);

    res.json({ success: true, message: 'Avaliação registrada com sucesso!' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npm test`
Expected: all files pass, `# fail 0`, including the four `satisfacao.test.js` tests.

- [ ] **Step 5: Commit**

```bash
git add backend/routes/satisfacao.js backend/satisfacao.test.js
git commit -m "feat(satisfacao): served-today lookup + one-rating-per-ticket guards + tests"
```
End the message with: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`

---

## Task 2: Satisfaction report endpoint + tests

**Files:**
- Modify: `backend/routes/relatorios.js`
- Modify: `backend/satisfacao.test.js`

`relatorios.js` already imports `getLegacyDate` (from `../db-helpers`) and `getAllowedAtendimentoIds` (from `../access-control`) — reuse them.

- [ ] **Step 1: Write the failing test — append to `backend/satisfacao.test.js`**

Add these at the end of the file (after the existing tests):
```js
test('relatorios/satisfacao aggregates totals, average, distribution, and comments', async () => {
  // Seed three called tickets + ratings: notas 5, 4, 2 (two satisfied → 67%).
  const a = await seedCalledTicket('TG020');
  const b = await seedCalledTicket('TG021');
  const c = await seedCalledTicket('TG022');
  await request(app).post('/api/satisfacao/avaliar').send({ senha: 'TG020', operacao_id: a, operador: 'TESTOP', guiche: '5', nota: 5, comentarios: 'Excelente' });
  await request(app).post('/api/satisfacao/avaliar').send({ senha: 'TG021', operacao_id: b, operador: 'TESTOP', guiche: '5', nota: 4, comentarios: '' });
  await request(app).post('/api/satisfacao/avaliar').send({ senha: 'TG022', operacao_id: c, operador: 'TESTOP', guiche: '5', nota: 2, comentarios: 'Demorou' });

  const t = today();
  const res = await request(app).get(`/api/relatorios/satisfacao?data_inicial=${t}&data_final=${t}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.resumo.total, 3);
  assert.equal(res.body.resumo.media, 3.7);            // (5+4+2)/3 = 3.67 → 3.7
  assert.equal(res.body.resumo.pct_satisfeito, 67);    // 2 of 3 >= 4
  // distribution is zero-filled for all 1..5
  assert.deepEqual(res.body.distribuicao.map(d => d.nota), [1, 2, 3, 4, 5]);
  const byNota = Object.fromEntries(res.body.distribuicao.map(d => [d.nota, d.total]));
  assert.equal(byNota[5], 1); assert.equal(byNota[4], 1); assert.equal(byNota[2], 1); assert.equal(byNota[1], 0);
  // only non-empty comments appear
  assert.equal(res.body.comentarios.length, 2);
  assert.ok(res.body.por_operador.some(o => o.operador === 'TESTOP' && o.total === 3));
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test`
Expected: the new report test fails with a 404 (endpoint not defined yet) or assertion error. Other tests still pass.

- [ ] **Step 3: Implement the endpoint — add to `backend/routes/relatorios.js`**

Add this handler (place it after the existing `/relatorios/detalhado` handler, before `module.exports`):
```js
router.get('/relatorios/satisfacao', async (req, res) => {
  const { data_inicial, data_final, codigo_atendimento, operador, usuarioId } = req.query;
  try {
    let where = [];
    let params = [];

    if (data_inicial && data_final) {
      where.push("date(ps.data_hora, 'localtime') BETWEEN ? AND ?");
      params.push(data_inicial, data_final);
    } else {
      const today = getLegacyDate();
      where.push("date(ps.data_hora, 'localtime') BETWEEN ? AND ?");
      params.push(today, today);
    }
    if (operador) { where.push("ps.operador = ?"); params.push(operador); }
    if (codigo_atendimento) { where.push("o.codigo_atendimento = ?"); params.push(codigo_atendimento); }

    // Enforce OU boundaries for non-admin operators (consistent with sibling reports).
    const allowedIds = await getAllowedAtendimentoIds(usuarioId);
    if (allowedIds !== null) {
      if (allowedIds.length === 0) {
        where.push("1 = 0");
      } else {
        const ph = allowedIds.map(() => '?').join(',');
        where.push(`o.codigo_atendimento IN (${ph})`);
        params.push(...allowedIds);
      }
    }

    const whereStr = `WHERE ${where.join(" AND ")}`;
    const base = `
      FROM pesquisa_satisfacao ps
      LEFT JOIN operacao o ON ps.codigo_operacao = o.codigo
      LEFT JOIN atendimento a ON o.codigo_atendimento = a.codigo
      ${whereStr}`;

    const resumo = await dbGet(
      `SELECT COUNT(*) as total, ROUND(AVG(ps.nota), 1) as media,
              ROUND(100.0 * SUM(CASE WHEN ps.nota >= 4 THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0), 0) as pct_satisfeito
       ${base}`, params);

    const distRows = await dbAll(`SELECT ps.nota as nota, COUNT(*) as total ${base} GROUP BY ps.nota`, params);
    const total = resumo.total || 0;
    const distMap = {};
    distRows.forEach(r => { distMap[r.nota] = r.total; });
    const distribuicao = [1, 2, 3, 4, 5].map(n => ({
      nota: n,
      total: distMap[n] || 0,
      pct: total ? Math.round(100 * (distMap[n] || 0) / total) : 0
    }));

    const por_operador = await dbAll(
      `SELECT ps.operador as operador, COUNT(*) as total, ROUND(AVG(ps.nota), 1) as media
       ${base} GROUP BY ps.operador ORDER BY total DESC LIMIT 20`, params);

    const por_servico = await dbAll(
      `SELECT TRIM(REPLACE(REPLACE(a.nome_principal, ' GERAL', ''), ' PREFERENCIAL', '')) as servico,
              COUNT(*) as total, ROUND(AVG(ps.nota), 1) as media
       ${base} GROUP BY TRIM(REPLACE(REPLACE(a.nome_principal, ' GERAL', ''), ' PREFERENCIAL', ''))
       ORDER BY total DESC LIMIT 20`, params);

    const comentarios = await dbAll(
      `SELECT ps.nota as nota, ps.operador as operador, ps.guiche as guiche,
              TRIM(REPLACE(REPLACE(a.nome_principal, ' GERAL', ''), ' PREFERENCIAL', '')) as servico,
              ps.comentarios as comentarios, ps.data_hora as data_hora
       ${base} AND TRIM(COALESCE(ps.comentarios, '')) <> ''
       ORDER BY ps.data_hora DESC LIMIT 200`, params);

    res.json({
      resumo: { total, media: resumo.media || 0, pct_satisfeito: resumo.pct_satisfeito || 0 },
      distribuicao,
      por_operador,
      por_servico,
      comentarios
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test`
Expected: all tests pass, `# fail 0`, including the new report aggregation test (`resumo.total=3`, `media=3.7`, `pct_satisfeito=67`, zero-filled distribution, 2 comments).

- [ ] **Step 5: Commit**

```bash
git add backend/routes/relatorios.js backend/satisfacao.test.js
git commit -m "feat(relatorios): satisfaction analytics endpoint (CSAT, distribution, by operator/service, comments)"
```
End with the Co-Authored-By trailer.

---

## Task 3: Satisfaction report UI in `relatorios.html`

**Files:**
- Modify: `frontend/relatorios.html`

Context to read first: the existing detailed-report section markup (around the `<table class="detailed-table">` near line 308), the `loadDetailedReport()` function, the init `.then()` chain (`loadFilterServices().then(() => { loadKPIs(); loadCharts(); loadDetailedReport(); })`, ~line 410), the filter-apply handler (search the file for other calls to `loadKPIs(` — there is a second call site that re-runs the loads when the user applies the date filter), `getQueryString(true)`, and `formatSeconds`. Match those patterns.

- [ ] **Step 1: Add the "Satisfação" section HTML**

Insert this block immediately AFTER the closing `</div>` of the existing detailed-report card/section (i.e., after the detailed table's container, near line 326–330). It reuses existing classes (`.table-container`, `.detailed-table`, `.btn`, `.btn-secondary`) and design tokens:
```html
    <!-- Satisfação -->
    <div class="report-card" style="margin-top: 24px;">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; margin-bottom:12px;">
        <h3 style="margin:0; font-size:1rem; color:var(--t1);">
          <i class="fa-solid fa-face-smile" style="color: var(--accent-strong);"></i> Satisfação dos Cidadãos
        </h3>
        <button onclick="exportSatisfacaoCSV()" class="btn btn-secondary" id="btn-export-satisfacao" style="padding: 6px 14px; font-size: 0.82rem;">
          <i class="fa-solid fa-file-csv"></i> Exportar CSV
        </button>
      </div>

      <!-- KPIs -->
      <div style="display:flex; gap:12px; flex-wrap:wrap; margin-bottom:16px;">
        <div class="kpi-box" style="flex:1; min-width:120px; background:var(--s2); border:1px solid var(--b1); border-radius:8px; padding:12px 16px;">
          <div style="font-size:0.72rem; color:var(--t3); text-transform:uppercase;">Respostas</div>
          <div id="sat-total" style="font-size:1.6rem; font-weight:700; color:var(--t1);">0</div>
        </div>
        <div class="kpi-box" style="flex:1; min-width:120px; background:var(--s2); border:1px solid var(--b1); border-radius:8px; padding:12px 16px;">
          <div style="font-size:0.72rem; color:var(--t3); text-transform:uppercase;">Nota média</div>
          <div id="sat-media" style="font-size:1.6rem; font-weight:700; color:var(--t1);">0,0</div>
        </div>
        <div class="kpi-box" style="flex:1; min-width:120px; background:var(--s2); border:1px solid var(--b1); border-radius:8px; padding:12px 16px;">
          <div style="font-size:0.72rem; color:var(--t3); text-transform:uppercase;">% Satisfeitos (≥4)</div>
          <div id="sat-pct" style="font-size:1.6rem; font-weight:700; color:var(--t1);">0%</div>
        </div>
      </div>

      <!-- Distribution -->
      <div class="table-container" style="margin-bottom:16px;">
        <table class="detailed-table">
          <thead><tr><th>Nota</th><th>Quantidade</th><th>%</th></tr></thead>
          <tbody id="sat-distribuicao"></tbody>
        </table>
      </div>

      <!-- By operator + by service -->
      <div style="display:flex; gap:16px; flex-wrap:wrap;">
        <div class="table-container" style="flex:1; min-width:260px;">
          <table class="detailed-table">
            <thead><tr><th>Operador</th><th>Respostas</th><th>Média</th></tr></thead>
            <tbody id="sat-por-operador"></tbody>
          </table>
        </div>
        <div class="table-container" style="flex:1; min-width:260px;">
          <table class="detailed-table">
            <thead><tr><th>Serviço</th><th>Respostas</th><th>Média</th></tr></thead>
            <tbody id="sat-por-servico"></tbody>
          </table>
        </div>
      </div>

      <!-- Comments -->
      <div class="table-container" style="margin-top:16px;">
        <table class="detailed-table">
          <thead><tr><th>Nota</th><th>Comentário</th><th>Operador</th><th>Guichê</th><th>Data</th></tr></thead>
          <tbody id="sat-comentarios"></tbody>
        </table>
      </div>
    </div>
```
(If the existing report sections use a different wrapper class than `.report-card`, use whatever class wraps the detailed-report section instead — keep it visually consistent with the page. The inline styles above are self-sufficient regardless.)

- [ ] **Step 2: Add the render + export functions**

Add these functions inside the `<script>` block (e.g. after `loadDetailedReport`). The emoji labels mirror the kiosk scale:
```js
    let _lastSatisfacao = null;

    const SAT_EMOJI = { 1: '😡 Péssimo', 2: '😕 Ruim', 3: '😐 Regular', 4: '🙂 Bom', 5: '😀 Excelente' };

    async function loadSatisfacao() {
      try {
        const response = await Auth.apiFetch(`/api/relatorios/satisfacao?${getQueryString(true)}`);
        const data = await response.json();
        _lastSatisfacao = data;

        document.getElementById('sat-total').textContent = data.resumo.total;
        document.getElementById('sat-media').textContent = String(data.resumo.media).replace('.', ',');
        document.getElementById('sat-pct').textContent = `${data.resumo.pct_satisfeito}%`;

        document.getElementById('sat-distribuicao').innerHTML = data.distribuicao
          .map(d => `<tr><td>${SAT_EMOJI[d.nota] || d.nota}</td><td>${d.total}</td><td>${d.pct}%</td></tr>`).join('');

        document.getElementById('sat-por-operador').innerHTML = data.por_operador.length
          ? data.por_operador.map(o => `<tr><td>${o.operador || '—'}</td><td>${o.total}</td><td>${String(o.media).replace('.', ',')}</td></tr>`).join('')
          : '<tr><td colspan="3" style="text-align:center; color:var(--t3);">Sem dados</td></tr>';

        document.getElementById('sat-por-servico').innerHTML = data.por_servico.length
          ? data.por_servico.map(s => `<tr><td>${s.servico || '—'}</td><td>${s.total}</td><td>${String(s.media).replace('.', ',')}</td></tr>`).join('')
          : '<tr><td colspan="3" style="text-align:center; color:var(--t3);">Sem dados</td></tr>';

        document.getElementById('sat-comentarios').innerHTML = data.comentarios.length
          ? data.comentarios.map(c => `<tr><td>${SAT_EMOJI[c.nota] || c.nota}</td><td>${escapeHtml(c.comentarios)}</td><td>${c.operador || '—'}</td><td>${c.guiche || '—'}</td><td>${c.data_hora || ''}</td></tr>`).join('')
          : '<tr><td colspan="5" style="text-align:center; color:var(--t3);">Sem comentários no período.</td></tr>';
      } catch (err) {
        console.error('Erro ao carregar satisfação:', err);
      }
    }

    // Minimal HTML-escape for free-text comments (avoid markup injection in the table).
    function escapeHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, ch => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
      ));
    }

    function exportSatisfacaoCSV() {
      if (!_lastSatisfacao || !_lastSatisfacao.comentarios.length) {
        showToast ? showToast('Sem comentários para exportar.') : alert('Sem comentários para exportar.');
        return;
      }
      const header = ['Nota', 'Comentario', 'Operador', 'Guiche', 'Servico', 'Data'];
      const rows = _lastSatisfacao.comentarios.map(c => [c.nota, c.comentarios || '', c.operador || '', c.guiche || '', c.servico || '', c.data_hora || '']);
      const csv = [header, ...rows]
        .map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
        .join('\n');
      const blob = new Blob(["﻿" + csv], { type: 'text/csv;charset=utf-8;' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `satisfacao_${getTodayString()}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    }
```
Note: if `relatorios.html` does not already define a `showToast`, the `showToast ? … : alert(…)` guard handles it. If it has its own CSV helper pattern you prefer, keep this self-contained function anyway — it only touches `_lastSatisfacao`.

- [ ] **Step 3: Wire `loadSatisfacao()` into the load flow**

In the init chain, change:
```js
      loadFilterServices().then(() => {
        loadKPIs();
        loadCharts();
        loadDetailedReport();
      });
```
to:
```js
      loadFilterServices().then(() => {
        loadKPIs();
        loadCharts();
        loadDetailedReport();
        loadSatisfacao();
      });
```
Then find the OTHER place that re-runs the reports when the user applies the date filter (search for the next call to `loadDetailedReport(` outside the init — it is in the filter-apply/`aplicarFiltro`-style handler) and add `loadSatisfacao();` immediately after the `loadDetailedReport();` call there too, so the satisfaction section refreshes with the filter.

- [ ] **Step 4: Verify the endpoint renders and the page serves**

Boot the server. Seed a quick rating and confirm the endpoint returns data, then confirm the page serves:
```bash
node --eval "(async()=>{const b='http://127.0.0.1:8059';const t=new Date().toISOString().slice(0,10);const r=await fetch(b+'/api/relatorios/satisfacao?data_inicial='+t+'&data_final='+t);const d=await r.json();console.log('endpoint status:', r.status, '| keys:', Object.keys(d).join(','), '| distribuicao len:', d.distribuicao && d.distribuicao.length);const p=await fetch(b+'/relatorios.html');console.log('relatorios.html status:', p.status);})().catch(e=>console.log('ERR',e.message));"
```
Expected: `endpoint status: 200 | keys: resumo,distribuicao,por_operador,por_servico,comentarios | distribuicao len: 5` and `relatorios.html status: 200`. Stop the server.

- [ ] **Step 5: Visual check (best-effort)**

Boot the server, open `http://127.0.0.1:8059/relatorios.html`, log in as ADMIN. Confirm: a "Satisfação dos Cidadãos" section appears below the detailed report with the three KPI boxes, a 5-row distribution table (emoji labels), the by-operator and by-service tables, and a comments table; changing the date filter and re-applying refreshes it; the "Exportar CSV" button downloads a file when comments exist. Stop the server.

- [ ] **Step 6: Commit**

```bash
git add frontend/relatorios.html
git commit -m "feat(relatorios): Satisfação section (KPIs, distribution, by operator/service, comments, CSV)"
```
End with the Co-Authored-By trailer.

---

## Final verification

- [ ] `npm test` → all files pass, `# fail 0` (units, auth, queue, ratelimit, satisfacao).
- [ ] Boot once; `relatorios.html` Satisfação section renders and respects the date filter; the kiosk rejects a never-served senha (404) and a second rating of the same ticket (409). Stop the server.
