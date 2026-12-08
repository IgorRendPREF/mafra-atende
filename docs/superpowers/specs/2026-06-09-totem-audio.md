# Totem History + Audio Customization — Mafra Atende

**Goal:** Show last called tickets on the totem home screen (F6) so citizens can check if their number was called; allow admins to assign a sound theme per service (F8) played by the TV panel when that service's ticket is called.

**Architecture:**
- F6: totem home screen gets a fixed bottom strip fed by `/api/senhas/ultimas` (existing endpoint) + Socket.IO `chamar-senha` event. No new backend work.
- F8: `atendimento.som` column already exists. Admin picks a theme in `config.html`; the theme name is saved as the `som` value. `painel.html` reads `som` from the socket payload and plays the matching AudioContext function.

**Tech Stack:** Vanilla JS, Web Audio API. No new dependencies.

---

## F6 — Totem Ticket History Strip

### Where it lives

Fixed strip anchored to the bottom of `.screen#screen-home` (the main home screen with the two big buttons). It does not appear on service selection screens or the print modal.

### Design

```
┌──────────────────────────────────────────────┐
│  ÚLTIMAS CHAMADAS                            │
│  TG-001 · Guichê 1   PG-003 · Guichê 2      │
│  TP-008 · Guichê 1   PP-012 · Guichê 3      │
└──────────────────────────────────────────────┘
```

- Background: `var(--s2)`, border-top: `1px solid var(--b1)`
- Height: ~80px, `overflow: hidden`
- Chips: `var(--s3)` background, `var(--t2)` text, `var(--border-radius)` corners
- Max 4 chips in a `display: flex; flex-wrap: wrap; gap: 8px` row

### JS

```js
async function loadHistoricoTotem() {
  try {
    const res = await fetch('/api/senhas/ultimas');
    const data = await res.json();
    renderHistorico(data.slice(0, 4));
  } catch {}
}

function renderHistorico(tickets) {
  const strip = document.getElementById('historico-strip');
  strip.innerHTML = tickets.length
    ? tickets.map(t => `
        <span class="hist-chip">
          ${t.identificador} · ${formatGuiche(t.guiche)}
        </span>`).join('')
    : '<span style="color:var(--t3);font-size:0.85rem;">Nenhuma chamada ainda hoje</span>';
}

// Update on new call
socket.on('chamar-senha', () => loadHistoricoTotem());
```

`loadHistoricoTotem()` is called on `DOMContentLoaded`.

---

## F8 — Audio Theme per Service

### Sound themes

Five themes, all generated via `AudioContext` (no audio files to serve):

| Theme key | Sound description | Implementation |
|---|---|---|
| `chime` | Current 3-tone ascending (C5→E5→G5) | Existing `playChime()` — unchanged |
| `bell` | Single sustained bell tone (A4, 0.8s) | New `playBell()` |
| `duplo` | Two short beeps (G5, G5, 100ms apart) | New `playDuplo()` |
| `fanfarra` | 4-note ascending sequence (C5→E5→G5→C6) | New `playFanfarra()` |
| `silencioso` | No sound | `null` — skip playback |

All share the same `getAudioCtx()` singleton already in `painel.html`.

### Data flow

1. Admin sets `som` value (`chime`, `bell`, `duplo`, `fanfarra`, or `silencioso`) per service in `config.html`.
2. `POST /api/atendimentos` already saves any field passed — **but `som` is not currently included in the update body**. The endpoint must be updated to accept and persist `som`.
3. When `chamar-senha` event fires in `painel.html`, the payload includes the ticket's `atendimentoId`. The `GET /api/senhas/ultimas` response must include `som` from the associated service.
4. `painel.html` dispatches to the correct play function based on `som` value.

### Backend changes

`GET /api/senhas/ultimas`: add `a.som` to the JOIN query so the ticket payload carries the service's sound theme.

`POST /api/atendimentos`: accept `som` in request body; add to UPDATE and INSERT statements.

### Config page UI

In the service add/edit modal, add a "Som de Chamada" row below the icon picker:

```html
<div class="input-group">
  <label class="input-label">Som de Chamada</label>
  <select class="input-control" id="atd-som">
    <option value="chime">Chime (padrão)</option>
    <option value="bell">Sininho</option>
    <option value="duplo">Duplo</option>
    <option value="fanfarra">Fanfarra</option>
    <option value="silencioso">Silencioso</option>
  </select>
</div>
```

`openAtdModal()` populates it from `service.som`; `saveServico()` reads and sends it.

### painel.html changes

```js
const SOUND_FNS = {
  chime:      playChime,
  bell:       playBell,
  duplo:      playDuplo,
  fanfarra:   playFanfarra,
  silencioso: null,
};

function triggerAlert(ticket) {
  // Flash screen
  const box = document.getElementById('call-box');
  box.classList.add('flash-highlight');
  setTimeout(() => box.classList.remove('flash-highlight'), 1500);
  // Play theme for this service
  const fn = SOUND_FNS[ticket.som] ?? playChime;
  if (fn) fn();
  // TTS after chime
  setTimeout(() => speakTicket(ticket), 800);
}
```

---

## Files

| File | Changes |
|---|---|
| `frontend/totem.html` | Add `#historico-strip` element to `#screen-home`; add `loadHistoricoTotem()`, `renderHistorico()`; call on load + socket event |
| `frontend/config.html` | Add "Som de Chamada" select to service modal; populate/read in `openAtdModal`/`saveServico` |
| `frontend/painel.html` | Add `playBell()`, `playDuplo()`, `playFanfarra()`; update `triggerAlert()` to dispatch by `ticket.som`; update `updateUI()` to store `som` per ticket |
| `backend/index.js` | `GET /api/senhas/ultimas`: JOIN `atendimento a` to include `a.som`; `POST /api/atendimentos`: persist `som` field |

---

## Error handling

- F6: fetch failure is silently ignored (strip stays empty — non-critical).
- F8: unknown `som` value falls back to `playChime` (defensive default in `SOUND_FNS` lookup).
- AudioContext blocked by browser policy (no user gesture): existing `getAudioCtx()` with `resume()` handles this.

## Testing

1. Totem: open home screen — strip shows last 4 called tickets (or empty state message). Call a ticket from dashboard — strip updates.
2. Config: edit a service, change sound to "Fanfarra", save. Call that service's ticket from dashboard. TV plays the 4-note sequence instead of chime.
3. Set a service to "Silencioso" — ticket called, no audio, but TTS and screen flash still fire.
4. Two services with different sounds: call each — correct theme plays for each.
