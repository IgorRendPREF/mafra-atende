# Reports Export — Mafra Atende

**Goal:** Add CSV export and browser print to `relatorios.html`. No new backend endpoints.

**Architecture:** Both features are pure frontend. The detailed table data is already fetched from `/api/relatorios/detalhado` and rendered in the DOM. A module-level JS variable caches the last fetch result; export and print read from it. Print uses `@media print` CSS — no separate page, no PDF library.

**Tech Stack:** Vanilla JS (`Blob`, `URL.createObjectURL`), CSS `@media print`. No new dependencies.

---

## F1 — CSV Export

### Data source

`relatorios.html` already calls `/api/relatorios/detalhado` and renders rows in `#detail-table-body`. The fetch result must be stored in a module-level variable `let _lastDetailedData = []` and populated on every successful fetch.

### CSV generation (client-side)

API response fields (from `/api/relatorios/detalhado`):
`identificador`, `servico_nome`, `operador_nome`, `guiche`, `data_impressao`, `hora_impressao`, `data_chamada`, `hora_chamada`, `tempo_chamada` (seconds), `tempo_atendimento` (seconds), `codigo_operacao` (1=em atend., 2=concluído, 3=ausente).

```js
const STATUS_MAP = { 1: 'Em Atendimento', 2: 'Concluído', 3: 'Ausente' };

function exportCSV() {
  if (!_lastDetailedData.length) {
    showToast('Nenhum dado para exportar.', 'error');
    return;
  }
  const headers = ['Senha', 'Serviço', 'Operador', 'Guichê', 'Data', 'Hora Impressão', 'Hora Chamada', 'Espera (s)', 'Atend. (s)', 'Status'];
  const rows = _lastDetailedData.map(r => [
    r.identificador, r.servico_nome, r.operador_nome, r.guiche,
    r.data_impressao, r.hora_impressao, r.hora_chamada,
    r.tempo_chamada ?? '', r.tempo_atendimento ?? '',
    STATUS_MAP[r.codigo_operacao] ?? ''
  ]);
  const csv = [headers, ...rows]
    .map(row => row.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `relatorio_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
```

`﻿` BOM prefix ensures Excel opens UTF-8 correctly.

### UI

Add an "Exportar CSV" button next to the existing filter controls. Disabled state when `_lastDetailedData` is empty. Button uses `.btn .btn-secondary` classes.

---

## F5 — Print

### CSS

Add a `@media print` block that:
- Hides: `.navbar`, `.filter-bar`, `.charts-grid`, `.btn`, `.stats-row`
- Shows a compact KPI summary (inline, horizontal)
- Forces the `.table-container` max-height to `none` so the full table prints
- Sets `color: #000; background: #fff` on body and table cells
- Adds a page header with "Mafra Atende — Relatório de Atendimento" and print date

```css
@media print {
  .navbar, .filter-bar, .charts-grid, .btn, #export-btn, #print-btn { display: none !important; }
  body { background: #fff; color: #000; }
  .kpi-val { color: #000; }
  .table-container { max-height: none; overflow: visible; }
  .detailed-table th, .detailed-table td { color: #000; border-color: #ccc; }
  .print-header { display: block; }
}
.print-header { display: none; }
```

### UI

Add a "Imprimir" button (`.btn .btn-secondary`) next to "Exportar CSV". Calls `window.print()`.

---

## Files

| File | Changes |
|---|---|
| `frontend/relatorios.html` | Add `_lastDetailedData` variable; populate on fetch; add `exportCSV()` and print button; add `@media print` CSS block; add `.print-header` element |

---

## Error handling

- Empty data: export button is disabled; if called with empty array, shows toast.
- Network failure on fetch: existing error handling unchanged; `_lastDetailedData` stays empty.

## Testing

1. Load reports with a date range that returns data. Click "Exportar CSV" — file downloads with correct headers, UTF-8 encoding, correct data.
2. Open in Excel/LibreOffice — verify accented characters display correctly (BOM needed).
3. Click "Imprimir" — print dialog opens, nav/charts hidden, table visible and unstyled.
4. Export with no data loaded — button is disabled or toast fires.
