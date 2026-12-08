# Reports Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add CSV download and browser print to `relatorios.html`. No new backend endpoints.

**Architecture:** A module-level variable `_lastDetailedData` caches the last successful fetch from `/api/relatorios/detalhado`. Export reads from it and generates a CSV via `Blob`. Print uses `@media print` CSS — the page re-renders cleanly in print mode without navigating away.

**Tech Stack:** Vanilla JS, CSS `@media print`. No new dependencies.

---

## File Map

| File | Changes |
|---|---|
| `frontend/relatorios.html` | Cache variable; export function + button; print button; `@media print` CSS |

---

### Task 1: Cache detailed data on fetch

**Files:**
- Modify: `frontend/relatorios.html`

- [ ] **Step 1: Add module-level cache variable**

Find the opening `<script>` tag (bottom of the file). Add at the very top of the script, before any function:

```js
let _lastDetailedData = [];
```

- [ ] **Step 2: Populate cache after successful fetch**

Find this block (around line 618):
```js
const response = await Auth.apiFetch(`/api/relatorios/detalhado?${queryParams}`);
const data = await response.json();

tbody.innerHTML = '';
```

Add `_lastDetailedData = data;` after the assignment:
```js
const response = await Auth.apiFetch(`/api/relatorios/detalhado?${queryParams}`);
const data = await response.json();
_lastDetailedData = data;

tbody.innerHTML = '';
```

- [ ] **Step 3: Commit**

```bash
git add frontend/relatorios.html
git commit -m "feat(relatorios): cache last detailed fetch in _lastDetailedData"
```

---

### Task 2: CSV export function + button

**Files:**
- Modify: `frontend/relatorios.html`

- [ ] **Step 1: Add `exportCSV()` function to the script**

Add after the `_lastDetailedData = []` declaration:

```js
const STATUS_MAP = { 1: 'Em Atendimento', 2: 'Concluído', 3: 'Ausente' };

function exportCSV() {
  if (!_lastDetailedData.length) {
    showToast('Carregue os dados antes de exportar.', 'error');
    return;
  }
  const headers = ['Senha','Serviço','Operador','Guichê','Data Emissão','Hora Emissão','Hora Chamada','Espera (s)','Atend. (s)','Status'];
  const rows = _lastDetailedData.map(r => [
    r.identificador, r.servico_nome, r.operador_nome || '', r.guiche || '',
    r.data_impressao || '', r.hora_impressao || '', r.hora_chamada || '',
    r.tempo_chamada ?? '', r.tempo_atendimento ?? '',
    STATUS_MAP[r.codigo_operacao] || ''
  ]);
  const csv = [headers, ...rows]
    .map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `relatorio_${new Date().toISOString().slice(0,10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
```

- [ ] **Step 2: Add export + print buttons to the detailed table header**

Find the div containing the "Detalhamento dos Chamados" heading and `#total-registros` span (around line 262):

```html
<div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--b1); padding-bottom: 15px; margin-bottom: 15px;">
  <h3 ...>
    <i ...></i> Detalhamento dos Chamados
  </h3>
  <span id="total-registros" ...>0 registros</span>
</div>
```

Change the closing part to add the buttons between `#total-registros` and the closing `</div>`:

```html
<div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--b1); padding-bottom: 15px; margin-bottom: 15px;">
  <h3 style="font-size: 1.15rem; margin: 0;">
    <i class="fa-solid fa-table-list" style="color: var(--accent-strong);"></i> Detalhamento dos Chamados
  </h3>
  <div style="display: flex; align-items: center; gap: 10px;">
    <span id="total-registros" style="font-size: 0.82rem; font-weight: 600; color: var(--t1); background: var(--s3); padding: 5px 14px; border-radius: 20px; border: 1px solid var(--b1);">0 registros</span>
    <button onclick="exportCSV()" class="btn btn-secondary" id="btn-export-csv" style="padding: 6px 14px; font-size: 0.82rem;">
      <i class="fa-solid fa-file-csv" aria-hidden="true"></i> Exportar CSV
    </button>
    <button onclick="window.print()" class="btn btn-secondary" style="padding: 6px 14px; font-size: 0.82rem;">
      <i class="fa-solid fa-print" aria-hidden="true"></i> Imprimir
    </button>
  </div>
</div>
```

- [ ] **Step 3: Verify CSV download**

1. Open `http://localhost:8059/relatorios.html`
2. Apply a date range that returns data, click "Consultar"
3. Click "Exportar CSV"
4. File `relatorio_YYYY-MM-DD.csv` downloads
5. Open in Excel or LibreOffice — verify columns, UTF-8 accents, no broken characters
6. Click without loading data first — toast fires: "Carregue os dados antes de exportar."

- [ ] **Step 4: Commit**

```bash
git add frontend/relatorios.html
git commit -m "feat(relatorios): CSV export with STATUS_MAP and UTF-8 BOM"
```

---

### Task 3: Print CSS

**Files:**
- Modify: `frontend/relatorios.html`

- [ ] **Step 1: Add `.print-header` element to HTML**

Add immediately after `<body>` (before `<nav>`):

```html
<div class="print-header">
  <strong>Mafra Atende — Relatório de Atendimento</strong>
  <span id="print-date"></span>
</div>
```

Add a script line inside the existing `DOMContentLoaded` handler to set the print date:
```js
document.getElementById('print-date').textContent =
  ' — Emitido em ' + new Date().toLocaleDateString('pt-BR') + ' ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
```

- [ ] **Step 2: Add `@media print` CSS block**

Add inside the existing `<style>` tag, at the very end:

```css
/* ── Print styles ── */
.print-header {
  display: none;
  font-family: var(--font-title);
  font-size: 1rem;
  margin-bottom: 16px;
  padding-bottom: 8px;
  border-bottom: 2px solid #000;
  color: #000;
}

@media print {
  body { background: #fff !important; color: #000 !important; }
  .navbar, .filter-card, .charts-grid, .btn, #btn-export-csv,
  .stats-row .glass-panel > h3,
  .glass-panel:has(.chart-container) { display: none !important; }
  .print-header { display: block !important; }
  .glass-panel { background: transparent !important; border: none !important;
                 box-shadow: none !important; padding: 0 !important; }
  .table-container { max-height: none !important; overflow: visible !important; }
  .detailed-table th,
  .detailed-table td { color: #000 !important; border-color: #ccc !important; background: transparent !important; }
  .kpi-val { color: #000 !important; font-size: 1.5rem !important; }
  .status-badge { border: 1px solid #999 !important; color: #000 !important;
                  background: transparent !important; }
  @page { margin: 1.5cm; }
}
```

- [ ] **Step 3: Verify print layout**

1. Load data in relatorios.html
2. Click "Imprimir" (or Ctrl+P)
3. Print preview should show: print header, KPI values, detailed table
4. Nav, filters, and charts should be hidden

- [ ] **Step 4: Commit**

```bash
git add frontend/relatorios.html
git commit -m "feat(relatorios): print layout via @media print + print header element"
```
