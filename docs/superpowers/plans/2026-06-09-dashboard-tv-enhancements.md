# Dashboard + TV Enhancements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Operator pause/resume with TV badge (F3); real-time stats strip on TV (F4); multi-guichê grid on TV replacing single-ticket hero (F7).

**Architecture:**
- F3: In-memory `Map` in `index.js` tracks paused guichês. Two new authenticated endpoints. Socket.IO emits `guiche-status`. Dashboard adds pause modal; TV shows badge.
- F4: New `GET /api/stats/hoje` endpoint. TV fetches on load and receives `stats-atualizadas` socket event after each ticket action.
- F7: New `GET /api/senhas/guiches-ativos` endpoint. TV replaces `.current-call` hero with `auto-fit` grid. Single guichê expands to full width (same visual weight as before).

**Tech Stack:** Node.js/Express, Socket.IO, vanilla JS/CSS.

---

## File Map

| File | Changes |
|---|---|
| `backend/index.js` | Pause map + 3 pause endpoints; stats endpoint; guiches-ativos endpoint; emit new events |
| `frontend/dashboard.html` | Pause/Retomar button + modal; CTA disabled while paused |
| `frontend/painel.html` | Multi-guichê grid; stats strip; pause badge on cards |

---

### Task 1: Backend — pause state + endpoints

**Files:**
- Modify: `backend/index.js`

- [ ] **Step 1: Add in-memory pause map**

Find the line:
```js
const clientRegistrations = {};
```
Add immediately after:
```js
const pausedGuiches = new Map(); // guiche key -> { motivo, desde }
```

- [ ] **Step 2: Add pause/resume/status endpoints**

Add these three routes after the existing `/api/operadores` route (around line 409):

```js
// Guichê pause/resume
app.get('/api/guiche/status', (req, res) => {
  res.json([...pausedGuiches.entries()].map(([guiche, info]) => ({ guiche, ...info })));
});

app.post('/api/guiche/pausar', requireAuth, (req, res) => {
  const { guiche, motivo } = req.body;
  if (!guiche) return res.status(400).json({ error: 'guiche obrigatório' });
  pausedGuiches.set(String(guiche), { motivo: motivo || 'Pausa', desde: new Date().toISOString() });
  io.emit('guiche-status', [...pausedGuiches.entries()].map(([g, info]) => ({ guiche: g, ...info })));
  res.json({ success: true });
});

app.post('/api/guiche/retomar', requireAuth, (req, res) => {
  const { guiche } = req.body;
  if (!guiche) return res.status(400).json({ error: 'guiche obrigatório' });
  pausedGuiches.delete(String(guiche));
  io.emit('guiche-status', [...pausedGuiches.entries()].map(([g, info]) => ({ guiche: g, ...info })));
  res.json({ success: true });
});
```

- [ ] **Step 3: Verify via curl**

```bash
curl -s -X POST http://localhost:8059/api/guiche/pausar \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <token>" \
  -d '{"guiche":"1","motivo":"Almoço"}'
# Expected: {"success":true}

curl -s http://localhost:8059/api/guiche/status
# Expected: [{"guiche":"1","motivo":"Almoço","desde":"..."}]

curl -s -X POST http://localhost:8059/api/guiche/retomar \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <token>" \
  -d '{"guiche":"1"}'
# Expected: {"success":true}

curl -s http://localhost:8059/api/guiche/status
# Expected: []
```

- [ ] **Step 4: Commit**

```bash
git add backend/index.js
git commit -m "feat(backend): operator pause/resume endpoints + in-memory guiche state"
```

---

### Task 2: Backend — stats endpoint

**Files:**
- Modify: `backend/index.js`

- [ ] **Step 1: Add `/api/stats/hoje` endpoint**

Add after the pause endpoints:

```js
app.get('/api/stats/hoje', async (req, res) => {
  try {
    const today = getLegacyDate();
    const stats = await dbGet(`
      SELECT
        COUNT(CASE WHEN data_chamada IS NOT NULL THEN 1 END) as chamados_hoje,
        COUNT(CASE WHEN codigo_operacao = 2 THEN 1 END) as atendidos_hoje,
        CAST(AVG(CASE WHEN tempo_chamada IS NOT NULL AND tempo_chamada > 0 THEN tempo_chamada END) AS INTEGER) as tempo_medio_espera_s
      FROM operacao
      WHERE data_impressao = ?
    `, [today]);

    const em_espera = await dbGet(
      "SELECT COUNT(*) as n FROM fila_senha WHERE chamado = 0 AND excluido = 0 AND disponivel = 1"
    );

    res.json({
      chamados_hoje:        stats.chamados_hoje        || 0,
      atendidos_hoje:       stats.atendidos_hoje       || 0,
      tempo_medio_espera_s: stats.tempo_medio_espera_s || 0,
      em_espera:            em_espera.n                || 0
    });
  } catch (error) {
    res.json({ chamados_hoje: 0, atendidos_hoje: 0, tempo_medio_espera_s: 0, em_espera: 0 });
  }
});
```

- [ ] **Step 2: Emit stats after ticket events**

Create a helper function (add near `broadcastFilaStatus`):

```js
async function broadcastStats() {
  try {
    const today = getLegacyDate();
    const stats = await dbGet(`
      SELECT
        COUNT(CASE WHEN data_chamada IS NOT NULL THEN 1 END) as chamados_hoje,
        COUNT(CASE WHEN codigo_operacao = 2 THEN 1 END) as atendidos_hoje,
        CAST(AVG(CASE WHEN tempo_chamada IS NOT NULL AND tempo_chamada > 0 THEN tempo_chamada END) AS INTEGER) as tempo_medio_espera_s
      FROM operacao WHERE data_impressao = ?
    `, [today]);
    const em_espera = await dbGet(
      "SELECT COUNT(*) as n FROM fila_senha WHERE chamado = 0 AND excluido = 0 AND disponivel = 1"
    );
    io.emit('stats-atualizadas', {
      chamados_hoje:        stats.chamados_hoje        || 0,
      atendidos_hoje:       stats.atendidos_hoje       || 0,
      tempo_medio_espera_s: stats.tempo_medio_espera_s || 0,
      em_espera:            em_espera.n                || 0
    });
  } catch {}
}
```

Find the 4 occurrences of `io.emit('chamar-senha', ...)` and add `broadcastStats()` call after each:
```js
io.emit('chamar-senha', resultTicket);
broadcastStats(); // add this line
```

Also add `broadcastStats()` after the `concluir` and `ausente` endpoint's `broadcastFilaStatus()` calls.

- [ ] **Step 3: Verify**

```bash
curl -s http://localhost:8059/api/stats/hoje
# Expected: {"chamados_hoje":N,"atendidos_hoje":N,"tempo_medio_espera_s":N,"em_espera":N}
```

- [ ] **Step 4: Commit**

```bash
git add backend/index.js
git commit -m "feat(backend): /api/stats/hoje endpoint + broadcastStats() after ticket events"
```

---

### Task 3: Backend — guiches-ativos endpoint

**Files:**
- Modify: `backend/index.js`

- [ ] **Step 1: Add `/api/senhas/guiches-ativos` endpoint**

Add after `/api/senhas/ultimas`:

```js
app.get('/api/senhas/guiches-ativos', async (req, res) => {
  try {
    const ativos = await dbAll(`
      SELECT fs.senha as identificador, fs.chamado_guiche as guiche,
             fs.chamado_operador as operador,
             REPLACE(REPLACE(a.nome_principal,' GERAL',''),' PREFERENCIAL','') as servico_nome
      FROM fila_senha fs
      JOIN atendimento a ON fs.codigo_atendimento = a.codigo
      WHERE fs.chamado = 1 AND fs.disponivel = 1 AND fs.excluido = 0
        AND fs.codigo IN (
          SELECT MAX(codigo) FROM fila_senha
          WHERE chamado = 1 AND disponivel = 1 AND excluido = 0
          GROUP BY chamado_guiche
        )
      ORDER BY fs.chamado_guiche
    `);
    res.json(ativos);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});
```

- [ ] **Step 2: Emit `guiches-ativos` after call events**

Add a `broadcastGuichesAtivos` helper:

```js
async function broadcastGuichesAtivos() {
  try {
    const ativos = await dbAll(`
      SELECT fs.senha as identificador, fs.chamado_guiche as guiche,
             fs.chamado_operador as operador,
             REPLACE(REPLACE(a.nome_principal,' GERAL',''),' PREFERENCIAL','') as servico_nome
      FROM fila_senha fs
      JOIN atendimento a ON fs.codigo_atendimento = a.codigo
      WHERE fs.chamado = 1 AND fs.disponivel = 1 AND fs.excluido = 0
        AND fs.codigo IN (
          SELECT MAX(codigo) FROM fila_senha
          WHERE chamado = 1 AND disponivel = 1 AND excluido = 0
          GROUP BY chamado_guiche
        )
      ORDER BY fs.chamado_guiche
    `);
    io.emit('guiches-ativos', ativos);
  } catch {}
}
```

Add `broadcastGuichesAtivos()` alongside each existing `broadcastStats()` call (after chamar-senha, concluir, ausente).

- [ ] **Step 3: Verify**

```bash
curl -s http://localhost:8059/api/senhas/guiches-ativos
# Expected: [] (empty if no active calls) or array of active guichê objects
```

- [ ] **Step 4: Commit**

```bash
git add backend/index.js
git commit -m "feat(backend): /api/senhas/guiches-ativos endpoint + broadcastGuichesAtivos"
```

---

### Task 4: Dashboard — pause button + modal

**Files:**
- Modify: `frontend/dashboard.html`

- [ ] **Step 1: Add pause button to topbar**

Find the topbar buttons area (near logout button). Add a pause button:

```html
<button id="btn-pausar" class="btn btn-secondary" onclick="togglePausa()" title="Pausar guichê" aria-label="Pausar guichê">
  <i class="fa-solid fa-pause" aria-hidden="true"></i>
  <span id="btn-pausar-label">Pausar</span>
</button>
```

- [ ] **Step 2: Add pause modal HTML**

Add before the closing `</body>`:

```html
<div id="pausa-modal" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="pausa-modal-title">
  <div class="modal-box" style="max-width: 400px;">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px;">
      <div id="pausa-modal-title" class="modal-title" style="margin:0;">Pausar Guichê</div>
      <button onclick="closePausaModal()" class="icon-btn" aria-label="Fechar">
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
    </div>
    <p style="color:var(--t2);margin-bottom:16px;">Selecione o motivo da pausa:</p>
    <div style="display:flex;flex-direction:column;gap:10px;" id="pausa-motivos">
      <label class="pausa-opt"><input type="radio" name="motivo" value="Almoço" checked> Almoço</label>
      <label class="pausa-opt"><input type="radio" name="motivo" value="Pausa"> Pausa</label>
      <label class="pausa-opt"><input type="radio" name="motivo" value="Reunião"> Reunião</label>
      <label class="pausa-opt"><input type="radio" name="motivo" value="Outro"> Outro</label>
    </div>
    <div class="modal-actions" style="margin-top:20px;">
      <button onclick="closePausaModal()" class="btn btn-secondary" style="flex:1;justify-content:center;">Cancelar</button>
      <button onclick="confirmarPausa()" class="btn" style="flex:1;justify-content:center;">
        <i class="fa-solid fa-pause" aria-hidden="true"></i> Pausar
      </button>
    </div>
  </div>
</div>
```

Add CSS for `.pausa-opt` in the `<style>` block:
```css
.pausa-opt {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 14px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--b1); color: var(--t1);
  transition: background 0.15s;
}
.pausa-opt:hover { background: var(--s4); }
.pausa-opt input { accent-color: var(--accent); }
```

- [ ] **Step 3: Add pause JS logic**

Add to the script block:

```js
let _guichePausado = false;

function togglePausa() {
  if (_guichePausado) {
    retomar();
  } else {
    document.getElementById('pausa-modal').classList.add('open');
  }
}

function closePausaModal() {
  document.getElementById('pausa-modal').classList.remove('open');
}

async function confirmarPausa() {
  const motivo = document.querySelector('input[name="motivo"]:checked')?.value || 'Pausa';
  const guiche = document.getElementById('guiche-display')?.textContent?.trim() ||
                 localStorage.getItem('guiche') || '1';
  try {
    await Auth.apiFetch('/api/guiche/pausar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guiche, motivo })
    });
    _guichePausado = true;
    document.getElementById('btn-pausar-label').textContent = 'Retomar';
    document.getElementById('btn-pausar').classList.remove('btn-secondary');
    document.getElementById('btn-pausar').classList.add('btn-success');
    document.getElementById('btn-pausar').querySelector('i').className = 'fa-solid fa-play';
    const cta = document.getElementById('btn-chamar');
    if (cta) { cta.disabled = true; cta.title = 'Guichê pausado'; }
    closePausaModal();
    showToast(`Guichê pausado — ${motivo}`, 'success');
  } catch { showToast('Erro ao pausar.', 'error'); }
}

async function retomar() {
  const guiche = document.getElementById('guiche-display')?.textContent?.trim() ||
                 localStorage.getItem('guiche') || '1';
  try {
    await Auth.apiFetch('/api/guiche/retomar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guiche })
    });
    _guichePausado = false;
    document.getElementById('btn-pausar-label').textContent = 'Pausar';
    document.getElementById('btn-pausar').classList.add('btn-secondary');
    document.getElementById('btn-pausar').classList.remove('btn-success');
    document.getElementById('btn-pausar').querySelector('i').className = 'fa-solid fa-pause';
    const cta = document.getElementById('btn-chamar');
    if (cta) { cta.disabled = false; cta.title = ''; }
    showToast('Guichê retomado.', 'success');
  } catch { showToast('Erro ao retomar.', 'error'); }
}
```

Also add ESC handler for the new modal:
```js
// In the existing keydown handler, add:
if (e.key === 'Escape') { closePausaModal(); /* ... existing closes */ }
```

- [ ] **Step 4: Commit**

```bash
git add frontend/dashboard.html
git commit -m "feat(dashboard): operator pause/resume button and modal"
```

---

### Task 5: TV Panel — multi-guichê grid + stats strip

**Files:**
- Modify: `frontend/painel.html`

- [ ] **Step 1: Replace `.current-call` section with guichê grid**

Find the `.current-call` div and replace it entirely:

```html
<!-- Before -->
<div class="current-call" id="call-box">
  <div class="title">Senha Chamada</div>
  <div class="current-ticket" id="current-ticket">----</div>
  <div class="current-desk">GUICHÊ: <span id="current-desk">--</span></div>
</div>

<!-- After -->
<div class="active-guiches-section" id="call-box">
  <div class="title">Atendendo Agora</div>
  <div class="active-guiches-grid" id="active-guiches-grid">
    <div class="guiche-card guiche-card--empty">
      <div class="gc-ticket">----</div>
      <div class="gc-desk">--</div>
    </div>
  </div>
</div>
```

- [ ] **Step 2: Add stats strip HTML**

Add between `.active-guiches-section` and `.history-calls`:

```html
<div class="stats-strip" id="stats-strip">
  <div class="stat-item">
    <span class="stat-val" id="stat-espera">--</span>
    <span class="stat-lbl">Em fila</span>
  </div>
  <div class="stat-item">
    <span class="stat-val" id="stat-atendidos">--</span>
    <span class="stat-lbl">Atendidos hoje</span>
  </div>
  <div class="stat-item">
    <span class="stat-val" id="stat-tempo">--</span>
    <span class="stat-lbl">Espera média</span>
  </div>
</div>
```

- [ ] **Step 3: Add CSS for new elements**

Add to the `<style>` block:

```css
/* Active guichê section */
.active-guiches-section {
  flex: 3;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 16px 20px 8px;
  border-bottom: 1px solid rgba(255,255,255,0.06);
}
.active-guiches-section .title {
  font-size: 1.1rem;
  color: var(--t2);
  text-transform: uppercase;
  letter-spacing: 0.1em;
  margin-bottom: 12px;
}
.active-guiches-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
  flex: 1;
  align-content: center;
}
.guiche-card {
  background: var(--s3);
  border: 1px solid var(--b1);
  border-radius: 12px;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  transition: var(--transition-smooth);
  position: relative;
}
.guiche-card--paused { opacity: 0.55; }
.guiche-card--paused::after {
  content: attr(data-motivo);
  position: absolute;
  top: 8px; right: 10px;
  font-size: 0.65rem;
  font-weight: 700;
  color: var(--state-warning);
  text-transform: uppercase;
  letter-spacing: 0.08em;
}
.gc-ticket {
  font-size: 3.5rem;
  font-weight: 800;
  color: var(--accent-strong);
  line-height: 1;
  font-family: var(--font-title);
}
.gc-desk {
  font-size: 1.1rem;
  font-weight: 600;
  color: var(--t1);
  margin-top: 6px;
}
.gc-service {
  font-size: 0.72rem;
  color: var(--t3);
  margin-top: 4px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
/* When a single card — expand to hero size */
.active-guiches-grid:has(.guiche-card:only-child) .gc-ticket { font-size: 7rem; }
.active-guiches-grid:has(.guiche-card:only-child) .gc-desk   { font-size: 2.5rem; }

/* Stats strip */
.stats-strip {
  display: flex;
  justify-content: space-around;
  align-items: center;
  padding: 8px 20px;
  background: var(--s3);
  border-bottom: 1px solid var(--b1);
}
.stat-item { text-align: center; }
.stat-val {
  display: block;
  font-size: 1.5rem;
  font-weight: 800;
  color: var(--accent-strong);
  font-family: var(--font-title);
}
.stat-lbl {
  display: block;
  font-size: 0.68rem;
  color: var(--t3);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

/* Card flash — only the updated card blinks */
.guiche-card.flash-highlight { animation: flashScreen 0.5s ease-in-out 3; }
```

- [ ] **Step 4: Add JS to load and update guichê grid + stats**

Replace the existing `updateUI()` function and add new helpers:

```js
function formatGuicheLabel(val) {
  if (!val && val !== 0) return '--';
  return isNaN(parseInt(val)) ? String(val) : `Guichê ${val}`;
}

function renderGuichesAtivos(ativos, pausados) {
  const grid = document.getElementById('active-guiches-grid');
  if (!ativos || ativos.length === 0) {
    grid.innerHTML = `<div class="guiche-card guiche-card--empty">
      <div class="gc-ticket">----</div><div class="gc-desk">--</div></div>`;
    return;
  }
  grid.innerHTML = '';
  ativos.forEach(g => {
    const isPaused = pausados && pausados.some(p => String(p.guiche) === String(g.guiche));
    const card = document.createElement('div');
    card.className = 'guiche-card' + (isPaused ? ' guiche-card--paused' : '');
    if (isPaused) {
      const p = pausados.find(p => String(p.guiche) === String(g.guiche));
      card.dataset.motivo = 'Pausado — ' + (p?.motivo || '');
    }
    card.innerHTML = `
      <div class="gc-ticket">${g.identificador}</div>
      <div class="gc-desk">${formatGuicheLabel(g.guiche)}</div>
      <div class="gc-service">${(g.servico_nome || '').replace(/ (GERAL|PREFERENCIAL)$/i,'')}</div>
    `;
    grid.appendChild(card);
  });
}

function updateStats(stats) {
  document.getElementById('stat-espera').textContent    = stats.em_espera ?? '--';
  document.getElementById('stat-atendidos').textContent = stats.atendidos_hoje ?? '--';
  const mins = stats.tempo_medio_espera_s
    ? Math.round(stats.tempo_medio_espera_s / 60) + ' min'
    : '--';
  document.getElementById('stat-tempo').textContent = mins;
}

let _pausados = [];
let _ativos   = [];

// Keep the existing updateUI for history section only
function updateHistorico(history) {
  const grid = document.getElementById('history-grid');
  grid.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const item = history[i];
    const card = document.createElement('div');
    card.className = 'history-card slide-in';
    card.innerHTML = `
      <span class="history-ticket" style="color:${item ? 'var(--accent-strong)' : 'var(--t3)'}">
        ${item ? item.identificador : '----'}
      </span>
      <span class="history-desk">${item ? formatGuicheLabel(item.guiche) : '--'}</span>
    `;
    grid.appendChild(card);
  }
}
```

- [ ] **Step 5: Update socket handlers and DOMContentLoaded**

Replace the existing `socket.on('chamar-senha', ...)` handler and update `DOMContentLoaded`:

```js
document.addEventListener('DOMContentLoaded', () => {
  // Load history
  fetch('/api/senhas/ultimas')
    .then(r => r.json())
    .then(data => { if (data?.length) updateHistorico(data.slice(1, 5)); });

  // Load active guichês
  fetch('/api/senhas/guiches-ativos')
    .then(r => r.json())
    .then(data => { _ativos = data; renderGuichesAtivos(_ativos, _pausados); });

  // Load stats
  fetch('/api/stats/hoje')
    .then(r => r.json())
    .then(updateStats);

  // Load pause status
  fetch('/api/guiche/status')
    .then(r => r.json())
    .then(data => { _pausados = data; renderGuichesAtivos(_ativos, _pausados); });

  // Config (letreiro + video) — unchanged
  fetch('/api/config').then(r => r.json()).then(updateConfig);
});

socket.on('chamar-senha', () => {
  fetch('/api/senhas/ultimas').then(r => r.json()).then(data => {
    if (data?.length) {
      updateHistorico(data.slice(1, 5));
      triggerAlert(data[0]);
    }
  });
  fetch('/api/senhas/guiches-ativos').then(r => r.json()).then(data => {
    _ativos = data; renderGuichesAtivos(_ativos, _pausados);
  });
});

socket.on('guiches-ativos', data => {
  _ativos = data; renderGuichesAtivos(_ativos, _pausados);
});

socket.on('stats-atualizadas', updateStats);

socket.on('guiche-status', data => {
  _pausados = data; renderGuichesAtivos(_ativos, _pausados);
});
```

Also update `triggerAlert` — remove the `call-box` flash (that div no longer exists as a single box), instead flash only the most-recently-updated card:

```js
function triggerAlert(ticket) {
  // Flash the card for this guichê
  const cards = document.querySelectorAll('.guiche-card');
  cards.forEach(c => {
    if (c.querySelector('.gc-desk')?.textContent?.includes(String(ticket.guiche))) {
      c.classList.add('flash-highlight');
      setTimeout(() => c.classList.remove('flash-highlight'), 1500);
    }
  });
  playChime();
  setTimeout(() => speakTicket(ticket), 800);
}
```

- [ ] **Step 6: Verify in browser**

1. Open `http://localhost:8059/painel.html` — shows active guichê grid (empty state if no active calls)
2. Call a ticket from dashboard — grid updates with the ticket; history updates; stats increment
3. Open 2 dashboard tabs as guichê 1 and guichê 2, call from each — TV shows 2 side-by-side cards
4. Pause guichê 1 from dashboard — TV shows faded card with "PAUSADO — Almoço" label
5. With only 1 active card, it expands to hero size (large font)

- [ ] **Step 7: Commit**

```bash
git add frontend/painel.html
git commit -m "feat(painel-tv): multi-guichê grid, stats strip, pause badge (F3+F4+F7)"
```
