# Totem + Audio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add last-4-tickets history strip on totem home screen (F6) and per-service audio themes on the TV panel (F8).

**Architecture:**
- F6: Totem fetches `/api/senhas/ultimas` on load and updates on `chamar-senha` socket. Four chips rendered in `#screen-home`. Backend needs `a.som` added to that endpoint's SELECT.
- F8: `atendimento.som` column already exists. Five `AudioContext`-based theme functions in `painel.html`. Config modal gains a `<select>` for the sound. `POST /api/atendimentos` and the service `PATCH` endpoint store the selected sound. `triggerAlert` dispatches to the correct theme function.

**Tech Stack:** Vanilla JS, Web Audio API (AudioContext), SQLite (existing `som` column), Socket.IO.

---

## File Map

| File | Changes |
|---|---|
| `backend/index.js` | Add `a.som` to `/api/senhas/ultimas` SELECT |
| `frontend/totem.html` | History strip HTML + CSS + JS socket handler |
| `frontend/config.html` | Sound picker `<select>` in service modal; persist `som` on save |
| `frontend/painel.html` | 5 audio theme functions; update `triggerAlert` dispatch |

---

### Task 1: Add `som` to `/api/senhas/ultimas`

**Files:**
- Modify: `backend/index.js`

- [ ] **Step 1: Find the `/api/senhas/ultimas` route**

Open `backend/index.js`. Search for `ultimas`. The route is around line 879. It does a JOIN between `operacao` and `atendimento` and returns: `identificador`, `guiche`, `servico_nome`, `servico_cor`.

Current SELECT excerpt (find the exact text):
```js
SELECT o.identificador, o.chamado_guiche as guiche,
       a.nome_principal as servico_nome, a.cor as servico_cor
FROM operacao o
JOIN atendimento a ON o.codigo_atendimento = a.codigo
```

- [ ] **Step 2: Add `a.som` to the SELECT**

Replace the SELECT line to include `a.som`:
```js
SELECT o.identificador, o.chamado_guiche as guiche,
       a.nome_principal as servico_nome, a.cor as servico_cor,
       COALESCE(a.som, 'chime') as som
FROM operacao o
JOIN atendimento a ON o.codigo_atendimento = a.codigo
```

`COALESCE` ensures rows where `som IS NULL` return `'chime'` (the default theme) rather than `null`.

- [ ] **Step 3: Verify via curl**

```bash
curl -s http://localhost:8059/api/senhas/ultimas | node -e "const d=require('fs').readFileSync('/dev/stdin','utf8'); console.log(JSON.parse(d).slice(0,2))"
```

Expected: each object includes `"som": "chime"` (or whatever value is set for that service).

- [ ] **Step 4: Commit**

```bash
git add backend/index.js
git commit -m "feat(backend): add som field to /api/senhas/ultimas response"
```

---

### Task 2: Totem history strip (F6)

**Files:**
- Modify: `frontend/totem.html`

- [ ] **Step 1: Add history strip HTML to `#screen-home`**

Find the `#screen-home` div. It contains the services grid. Add the history strip BEFORE the closing `</div>` of `#screen-home`:

```html
<!-- Last 4 tickets strip -->
<div class="totem-history-strip" id="totem-history" aria-live="polite" aria-label="Últimas senhas chamadas">
  <div class="totem-history-label">
    <i class="fa-solid fa-clock-rotate-left" aria-hidden="true"></i> Últimas chamadas
  </div>
  <div class="totem-history-chips" id="totem-history-chips">
    <!-- chips injected by JS -->
  </div>
</div>
```

- [ ] **Step 2: Add CSS for the history strip**

Add inside the `<style>` block (at the end, before `</style>`):

```css
.totem-history-strip {
  width: 100%;
  padding: 16px 24px 20px;
  background: rgba(255,255,255,0.03);
  border-top: 1px solid rgba(255,255,255,0.08);
  box-sizing: border-box;
}
.totem-history-label {
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--t3, #8892a4);
  text-transform: uppercase;
  letter-spacing: 0.1em;
  margin-bottom: 10px;
}
.totem-history-chips {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.history-chip {
  display: flex;
  align-items: center;
  gap: 8px;
  background: rgba(255,255,255,0.07);
  border: 1px solid rgba(255,255,255,0.12);
  border-radius: 50px;
  padding: 6px 14px;
  font-size: 0.92rem;
  font-weight: 700;
  color: var(--t1, #e8eaf0);
  transition: opacity 0.3s;
}
.history-chip .chip-desk {
  font-size: 0.72rem;
  font-weight: 500;
  color: var(--t3, #8892a4);
}
.history-chip--new {
  animation: chipPop 0.4s cubic-bezier(0.22, 1, 0.36, 1);
}
@keyframes chipPop {
  from { transform: scale(0.85); opacity: 0; }
  to   { transform: scale(1);    opacity: 1; }
}
```

- [ ] **Step 3: Add JS to load and update history**

Find the existing `<script>` tag at the bottom of `totem.html`. Add a `loadTotemHistorico` function and socket listener:

```js
function renderHistoryChips(tickets) {
  const container = document.getElementById('totem-history-chips');
  if (!container) return;
  const slice = (tickets || []).slice(0, 4);
  if (!slice.length) {
    container.innerHTML = '<span style="color:var(--t3,#8892a4);font-size:0.85rem">Nenhuma senha chamada ainda</span>';
    return;
  }
  container.innerHTML = '';
  slice.forEach((t, i) => {
    const chip = document.createElement('div');
    chip.className = 'history-chip' + (i === 0 ? ' history-chip--new' : '');
    chip.setAttribute('aria-label', `Senha ${t.identificador}, guichê ${t.guiche}`);
    const guicheLabel = t.guiche && !isNaN(parseInt(t.guiche)) ? `Guichê ${t.guiche}` : (t.guiche || '--');
    chip.innerHTML = `
      <span>${t.identificador}</span>
      <span class="chip-desk">${guicheLabel}</span>
    `;
    container.appendChild(chip);
  });
}

function loadTotemHistorico() {
  fetch('/api/senhas/ultimas')
    .then(r => r.json())
    .then(data => renderHistoryChips(data))
    .catch(() => {});
}
```

Inside the existing `DOMContentLoaded` handler (or add one if missing), call `loadTotemHistorico()`:
```js
document.addEventListener('DOMContentLoaded', () => {
  loadTotemHistorico();
  // ... existing init code ...
});
```

Add a socket listener for `chamar-senha` to refresh the strip:
```js
socket.on('chamar-senha', () => {
  loadTotemHistorico();
});
```

If a `chamar-senha` listener already exists, add `loadTotemHistorico()` inside it.

- [ ] **Step 4: Verify**

1. Open `http://localhost:8059/totem.html`
2. If tickets exist in the DB, history strip shows last 4 as chips
3. Call a ticket from the dashboard — new chip appears at position 0 with animation; old chips shift right

- [ ] **Step 5: Commit**

```bash
git add frontend/totem.html
git commit -m "feat(totem): last-4 tickets history strip on home screen (F6)"
```

---

### Task 3: Per-service sound picker in config

**Files:**
- Modify: `frontend/config.html`

- [ ] **Step 1: Add sound `<select>` to the service modal**

Find the service modal form (the one with `atd-nome`, `atd-sigla-geral`, `atd-sigla-pref`). Add the sound picker field after the sigla fields:

```html
<div class="form-group">
  <label for="atd-som">Som ao chamar</label>
  <select id="atd-som" name="atd-som" class="form-control">
    <option value="chime">Chime (padrão)</option>
    <option value="bell">Sino</option>
    <option value="duplo">Duplo</option>
    <option value="fanfarra">Fanfarra</option>
    <option value="silencioso">Silencioso</option>
  </select>
</div>
```

- [ ] **Step 2: Populate `som` field when opening modal**

Find the `openAtdModal(service)` function. Add:

```js
document.getElementById('atd-som').value = service.som || 'chime';
```

- [ ] **Step 3: Include `som` when saving**

Find the `saveServico()` function. It currently reads `sigla_geral`, `sigla_pref`, etc. Add:

```js
const som = document.getElementById('atd-som').value || 'chime';
```

Include `som` in the POST body:
```js
body: JSON.stringify({
  id: atdId, id_pref: atdIdPref,
  nome, sigla_geral, sigla_pref,
  num_ini, num_max, icone,
  som
})
```

- [ ] **Step 4: Verify `som` is returned by `/api/servicos`**

The `GET /api/servicos` route reads from `atendimento`. The `som` column exists on this table. Add `a.som` to the SELECT in `GET /api/servicos` if not already present:

Open `backend/index.js`, find the `/api/servicos` GET route. The current SELECT reads `nome_principal`, `prefixo`, etc. Add `COALESCE(som, 'chime') as som` and wire it into the groups object:

```js
// In the forEach where groups are built, in the non-PREF branch:
groups[base].som = s.som;
```

Also update `POST /api/servicos` to accept and store `som`:

```js
const { id, id_pref, nome, sigla_geral, sigla_pref, num_ini, num_max, icone, som } = req.body;
```

When calling `INSERT OR REPLACE INTO atendimento`, add `som` to the columns and values list.

When calling `UPDATE atendimento SET ...`, add `som = ?` and include it in the values array.

- [ ] **Step 5: Verify round-trip**

1. Open `http://localhost:8059/config.html`
2. Open a service modal — sound picker appears, defaults to "Chime"
3. Change to "Fanfarra", save
4. Reopen the same service modal — picker shows "Fanfarra"
5. Check via `curl http://localhost:8059/api/servicos` — the service object has `"som":"fanfarra"`

- [ ] **Step 6: Commit**

```bash
git add frontend/config.html backend/index.js
git commit -m "feat(config): per-service sound picker; persist som in /api/servicos"
```

---

### Task 4: TV panel — 5 audio themes + dispatch (F8)

**Files:**
- Modify: `frontend/painel.html`

- [ ] **Step 1: Add `SOUND_FNS` dispatch table and 5 theme functions**

Find the existing `getAudioCtx()` function and `playChime()` in `painel.html`. Replace `playChime()` and add 4 new theme functions, then add the dispatch table.

```js
// Theme: chime (default — a clean single ding, ~880Hz)
function playSoundChime(ctx) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.connect(gain); gain.connect(ctx.destination);
  osc.type = 'sine';
  osc.frequency.setValueAtTime(880, ctx.currentTime);
  osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.4);
  gain.gain.setValueAtTime(0.6, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
  osc.start(); osc.stop(ctx.currentTime + 0.6);
}

// Theme: bell (a warmer bell, 523Hz + 659Hz harmonics)
function playSoundBell(ctx) {
  [[523, 0.5], [659, 0.25], [784, 0.15]].forEach(([freq, vol]) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(vol, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.2);
    osc.start(); osc.stop(ctx.currentTime + 1.2);
  });
}

// Theme: duplo (two rising dings)
function playSoundDuplo(ctx) {
  [0, 0.25].forEach(delay => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime + delay);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + delay + 0.2);
    gain.gain.setValueAtTime(0.5, ctx.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + 0.4);
    osc.start(ctx.currentTime + delay); osc.stop(ctx.currentTime + delay + 0.4);
  });
}

// Theme: fanfarra (3-note ascending fanfare)
function playSoundFanfarra(ctx) {
  [[0, 523], [0.18, 659], [0.36, 784]].forEach(([delay, freq]) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
    gain.gain.setValueAtTime(0.3, ctx.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + 0.25);
    osc.start(ctx.currentTime + delay); osc.stop(ctx.currentTime + delay + 0.25);
  });
}

// Theme: silencioso (no sound — respects the setting intentionally)
function playSoundSilencioso(_ctx) { /* intentionally silent */ }

// Dispatch table
const SOUND_FNS = {
  chime:      playSoundChime,
  bell:       playSoundBell,
  duplo:      playSoundDuplo,
  fanfarra:   playSoundFanfarra,
  silencioso: playSoundSilencioso,
};

function playChime(som) {
  const ctx = getAudioCtx();
  const fn = SOUND_FNS[som] || SOUND_FNS.chime;
  fn(ctx);
}
```

Note: The existing `playChime()` function (no args) still works — it will call `SOUND_FNS.chime`. The new signature `playChime(som)` is backwards-compatible.

- [ ] **Step 2: Update `triggerAlert` to pass `som` from ticket data**

Find the existing `triggerAlert(ticket)` function:

```js
function triggerAlert(ticket) {
  // existing flash + speak logic ...
  playChime();
  // ...
}
```

Change `playChime()` to `playChime(ticket.som)`:

```js
function triggerAlert(ticket) {
  // existing flash + speak logic unchanged ...
  playChime(ticket.som);
  // ...
}
```

`ticket.som` comes from `/api/senhas/ultimas` which now includes the `som` field (Task 1). When `som` is `undefined` or `null`, `playChime` falls back to the `chime` theme.

- [ ] **Step 3: Verify audio themes**

1. Open `http://localhost:8059/painel.html` in the browser
2. Open DevTools Console
3. Manually call each theme to audition:
   ```js
   const ctx = getAudioCtx();
   playSoundChime(ctx);    // single ding
   playSoundBell(ctx);     // warm bell
   playSoundDuplo(ctx);    // two rising pings
   playSoundFanfarra(ctx); // 3-note fanfare
   playSoundSilencioso(ctx); // silence
   ```
4. Set a service to "Fanfarra" in config, call a ticket from dashboard — TV plays fanfare
5. Set same service to "Silencioso", call again — no sound

- [ ] **Step 4: Commit**

```bash
git add frontend/painel.html
git commit -m "feat(painel): 5 AudioContext sound themes + per-ticket dispatch via SOUND_FNS (F8)"
```
