# Dashboard + TV Enhancements — Mafra Atende

**Goal:** Add operator pause (F3), real-time stats on the TV panel (F4), and multi-guichê display on the TV panel (F7).

**Architecture:**
- F3: new backend endpoint + in-memory pause state + Socket.IO event; dashboard adds "Pausar" button; TV panel renders paused badge on guichê cards.
- F4: new backend endpoint `/api/stats/hoje`; TV panel fetches on load and updates via Socket.IO on ticket events.
- F7: TV panel replaces single-ticket hero with auto-fit grid of active guichê cards; backend serves active state via `/api/senhas/guiches-ativos`.

**Tech Stack:** Node.js/Express, Socket.IO, vanilla JS/CSS.

---

## F3 — Operator Pause

### Backend

**In-memory pause state** (no new DB table — pauses don't survive restarts, which is correct):

```js
// index.js or services/socket.js
const pausedGuiches = new Map(); // guiche -> { motivo, desde }
```

**New endpoints:**

`POST /api/guiche/pausar`
- Body: `{ guiche, motivo }` — requires `requireAuth`
- Sets `pausedGuiches.set(guiche, { motivo, desde: new Date().toISOString() })`
- Emits Socket.IO event `guiche-status` with full pause map
- Response: `{ success: true }`

`POST /api/guiche/retomar`
- Body: `{ guiche }` — requires `requireAuth`
- Deletes from `pausedGuiches`
- Emits `guiche-status`
- Response: `{ success: true }`

`GET /api/guiche/status`
- Returns current pause map as array: `[{ guiche, motivo, desde }]`

### Dashboard UI

Add a "Pausar" button in the topbar (next to logout). When clicked, opens a small modal:

```
┌─────────────────────────┐
│  Pausar Guichê          │
│                         │
│  Motivo:                │
│  ○ Almoço               │
│  ○ Pausa                │
│  ○ Reunião              │
│  ○ Outro                │
│                         │
│  [Cancelar] [Pausar]    │
└─────────────────────────┘
```

While paused: button changes to "Retomar" (green). The "Chamar Próxima Senha" CTA is disabled and shows "Guichê pausado" badge.

### TV Panel

When receiving `guiche-status` event, update each guichê card:
- Paused: card gets `opacity: 0.55`, badge "PAUSADO" + motivo replaces the ticket number.
- Active: normal display.

---

## F4 — Real-Time Stats on TV

### Backend

`GET /api/stats/hoje`

```sql
SELECT
  COUNT(*) FILTER (WHERE data_chamada IS NOT NULL AND DATE(data_chamada) = DATE('now')) AS chamados_hoje,
  COUNT(*) FILTER (WHERE data_atendimento IS NOT NULL AND DATE(data_atendimento) = DATE('now')) AS atendidos_hoje,
  AVG(tempo_chamada) FILTER (WHERE tempo_chamada IS NOT NULL AND DATE(data_chamada) = DATE('now')) AS tempo_medio_espera,
  (SELECT COUNT(*) FROM fila_senha WHERE chamado = 0 AND excluido = 0 AND disponivel = 1) AS em_espera
FROM operacao
WHERE DATE(data_impressao) = DATE('now')
```

Returns `{ chamados_hoje, atendidos_hoje, tempo_medio_espera_min, em_espera }`.

Stats are emitted via Socket.IO as `stats-atualizadas` payload after every `chamar-senha`, `concluir`, and `ausente` event.

### TV Panel UI

Stats strip between active guichê grid and history section:

```
┌──────────┬────────────────┬──────────────────┐
│  Em fila │  Atendidos hoje│  Tempo médio espera│
│    12    │      47        │      8 min         │
└──────────┴────────────────┴──────────────────┘
```

Three `<span>` elements updated in place via `updateStats()`. Font: `var(--font-title)`, numbers in `var(--accent-strong)`.

---

## F7 — Multi-Guichê TV Display

### Backend

`GET /api/senhas/guiches-ativos`

Returns all tickets currently called (chamado = 1) but not yet concluded (data_atendimento IS NULL and excluido = 0), one per guichê (latest per guichê):

```sql
SELECT DISTINCT ON (chamado_guiche)
  fs.senha as identificador,
  fs.chamado_guiche as guiche,
  fs.chamado_operador as operador,
  a.nome_principal as servico_nome
FROM fila_senha fs
JOIN atendimento a ON fs.codigo_atendimento = a.codigo
WHERE fs.chamado = 1 AND fs.excluido = 0
  AND fs.data_atendimento IS NULL  -- not yet concluded
ORDER BY fs.chamado_guiche, fs.codigo DESC
```

Since SQLite doesn't have `DISTINCT ON`, use:
```sql
SELECT fs.senha as identificador, fs.chamado_guiche as guiche,
       fs.chamado_operador as operador, a.nome_principal as servico_nome
FROM fila_senha fs
JOIN atendimento a ON fs.codigo_atendimento = a.codigo
WHERE fs.chamado = 1 AND fs.disponivel = 1 AND fs.excluido = 0
  AND fs.codigo IN (
    SELECT MAX(codigo) FROM fila_senha
    WHERE chamado = 1 AND disponivel = 1 AND excluido = 0
    GROUP BY chamado_guiche
  )
ORDER BY fs.chamado_guiche
```

`disponivel = 1` is set to 0 on concluir/ausente — this correctly identifies tickets that have been called but not yet concluded.

Emitted via Socket.IO as `guiches-ativos` after every ticket call event.

### TV Panel UI

Replace the single `.current-call` section with a dynamic grid:

```css
.active-guiches-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
  padding: 20px;
  flex: 3;
  align-content: center;
}
```

Each card:
```html
<div class="guiche-card">
  <div class="gc-ticket">TG-001</div>
  <div class="gc-desk">GUICHÊ 1</div>
  <div class="gc-service">TRIBUTAÇÃO</div>  <!-- optional, small -->
</div>
```

**Single guichê fallback:** when only 1 card exists, `minmax(220px, 1fr)` expands it to fill the full width — same visual weight as the current hero display.

Blink animation on new call applies only to the updated card (not full screen).

---

## Files

| File | Changes |
|---|---|
| `backend/index.js` | Add `pausedGuiches` map; add `/api/guiche/pausar`, `/api/guiche/retomar`, `/api/guiche/status`, `/api/stats/hoje`, `/api/senhas/guiches-ativos`; emit `guiche-status`, `stats-atualizadas`, `guiches-ativos` events |
| `frontend/dashboard.html` | Add "Pausar/Retomar" button + modal; disable CTA while paused; listen to `guiche-status` socket event |
| `frontend/painel.html` | Replace `.current-call` with `.active-guiches-grid`; add stats strip; listen to `guiches-ativos`, `guiche-status`, `stats-atualizadas` events |

---

## Error handling

- Pause endpoint: if `guiche` missing from body → 400. If already paused → idempotent (overwrite motivo).
- Stats endpoint: if query fails → return zeros, not 500.
- `guiches-ativos` empty array → TV shows "Nenhum guichê ativo" placeholder (same as current `----` state).

## Testing

1. Dashboard: click "Pausar" → modal opens → select motivo → submit. Button changes to "Retomar". CTA is disabled.
2. TV: guichê card shows "PAUSADO — Almoço" overlay.
3. Dashboard: click "Retomar" → CTA re-enabled. TV card normalizes.
4. Open 2 dashboard tabs as different guichês (1 and 2), call tickets from each. TV shows 2 cards side by side.
5. Stats strip: call a ticket, conclude it — atendidos counter increments.
