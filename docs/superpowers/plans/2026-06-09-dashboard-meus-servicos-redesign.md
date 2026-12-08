# Dashboard "Meus Serviços" Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the manual checkbox service-selector in the dashboard sidebar with a read-only AD-assigned service chip strip, removing operator ability to self-select services.

**Architecture:** Single-file frontend change. `loadAtendimentos()` already fetches AD-filtered services via `GET /api/atendimentos/agrupados?usuarioId=X` — we keep that call and just change the rendering from checkboxes to read-only chips. `chamarProxima()` stops reading checked checkboxes and instead uses all services in the `atendimentos` array. No backend changes.

**Tech Stack:** Vanilla HTML/CSS/JS, existing design tokens in `styles.css`, DOM manipulation via `createElement`/`textContent`.

---

## File Map

| File | Change |
|---|---|
| `frontend/styles.css` | Remove `.service-row` checkbox styles; add `.servico-chips-container`, `.servico-chip`, `.chip-dot` |
| `frontend/dashboard.html` | Update sidebar HTML sub-label; replace checkbox rendering with chip rendering in `loadAtendimentos()`; delete `toggleServiceCheck()`; replace checkbox-reading `selectedIds` loop in `chamarProxima()` |

---

## Task 1: Update styles.css — swap service-row for chip styles

**Files:**
- Modify: `frontend/styles.css`

- [ ] **Step 1: Find and remove the `.service-row` block in `styles.css`**

Open `C:\Users\Igor.PREFMAFRA\Desktop\painel\NEW\frontend\styles.css`. Find the block starting at `.service-row {` (around line 516). It spans from `.service-row {` through `.service-row input[type="checkbox"] { ... }`. Remove all of it — these selectors:
- `.service-row { ... }`
- `.service-row:hover { ... }`
- `.service-row label { ... }`
- `.service-row input[type="checkbox"] { ... }`

- [ ] **Step 2: Add the chip styles in place of the removed block**

In `styles.css`, where the `.service-row` block was, add:

```css
.servico-chips-container {
  padding: 12px 16px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-content: flex-start;
}
.servico-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: rgba(255,255,255,0.06);
  border: 1px solid var(--b1);
  border-radius: 50px;
  padding: 4px 10px;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--t1);
}
.chip-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
```

- [ ] **Step 3: Verify no syntax errors in styles.css**

Open `styles.css` and confirm the file has no unclosed braces around the edited area. Visually scan the 10 lines before and after your edit.

- [ ] **Step 4: Commit**

```bash
git add frontend/styles.css
git commit -m "style(dashboard): replace service-row checkbox styles with servico-chip styles"
```

---

## Task 2: Update dashboard.html — sidebar HTML + chip rendering

**Files:**
- Modify: `frontend/dashboard.html`

- [ ] **Step 1: Update the sidebar sub-label and container class**

Find this block (around line 146–155):

```html
      <!-- Serviços -->
      <div class="sidebar-section" style="flex-shrink:0;">
        <span class="sidebar-label">Meus Serviços</span>
        <p style="font-size:0.75rem; color:var(--t3); margin:0 0 4px;">
          Selecione os serviços que você atende
        </p>
      </div>
      <div class="sidebar-scrollable" id="queues-container">
        <!-- Checkboxes loaded dynamically -->
      </div>
```

Replace it with:

```html
      <!-- Serviços -->
      <div class="sidebar-section" style="flex-shrink:0;">
        <span class="sidebar-label">Meus Serviços</span>
        <p style="font-size:0.75rem; color:var(--t3); margin:0 0 4px;">
          Serviços atribuídos pelo administrador via AD
        </p>
      </div>
      <div class="servico-chips-container" id="queues-container">
        <!-- Chips loaded dynamically -->
      </div>
```

- [ ] **Step 2: Replace checkbox rendering with chip rendering in `loadAtendimentos()`**

Find the `atendimentos.forEach(service => { ... })` block (around lines 493–512) that currently builds a `div.service-row` with a checkbox. It looks like:

```js
        atendimentos.forEach(service => {
          const item = document.createElement('div');
          item.className = 'service-row';
          item.dataset.allIds = JSON.stringify(service.all_ids);

          const isChecked = localStorage.getItem(`service_check_${service.id}`) !== 'false';
          const hasPref = service.ids_preferencial && service.ids_preferencial.length > 0;
          const prefTag = hasPref ? `<span class="pref-tag">+PREF</span>` : '';

          item.innerHTML = `
            <input type="checkbox" id="check-${service.id}" value="${service.id}"
              data-all-ids='${JSON.stringify(service.all_ids)}'
              ${isChecked ? 'checked' : ''}
              onchange="toggleServiceCheck(${service.id})">
            <label for="check-${service.id}">
              ${service.nome} ${prefTag}
            </label>
            <span class="count-badge" id="badge-count-${service.id}">0</span>
          `;
          container.appendChild(item);
        });
```

Replace the entire `atendimentos.forEach` block with:

```js
        atendimentos.forEach(service => {
          const chip = document.createElement('div');
          chip.className = 'servico-chip';

          const dot = document.createElement('span');
          dot.className = 'chip-dot';
          dot.style.background = service.cor || 'var(--accent)';

          const nome = document.createElement('span');
          nome.textContent = service.nome.replace(/\s+(GERAL|PREFERENCIAL)\s*$/i, '').trim();

          const badge = document.createElement('span');
          badge.className = 'count-badge';
          badge.id = `badge-count-${service.id}`;
          badge.textContent = '0';

          chip.appendChild(dot);
          chip.appendChild(nome);
          chip.appendChild(badge);
          container.appendChild(chip);
        });
```

- [ ] **Step 3: Also update the comment above the forEach to match**

Find the comment (around line 477):
```js
        // Populate queues checkbox in configurations
```
Change it to:
```js
        // Render assigned-service chips
```

- [ ] **Step 4: Commit**

```bash
git add frontend/dashboard.html
git commit -m "feat(dashboard): replace Meus Servicos checkboxes with read-only AD service chips"
```

---

## Task 3: Remove `toggleServiceCheck` + fix `chamarProxima` selectedIds

**Files:**
- Modify: `frontend/dashboard.html`

- [ ] **Step 1: Delete `toggleServiceCheck()`**

Find and remove the entire function (around lines 519–523):

```js
    function toggleServiceCheck(id) {
      const checkbox = document.getElementById(`check-${id}`);
      localStorage.setItem(`service_check_${id}`, checkbox.checked);
      loadFilaStatus();
    }
```

Delete all 4 lines.

- [ ] **Step 2: Replace the `selectedIds` loop in `chamarProxima()`**

Find this block (around lines 650–666) inside `chamarProxima()`:

```js
      // Get ALL ids (GERAL + PREFERENCIAL) from checked grouped services
      const selectedIds = [];
      atendimentos.forEach(a => {
        const chk = document.getElementById(`check-${a.id}`);
        if (chk && chk.checked) {
          // Expand to include both GERAL and PREFERENCIAL IDs
          const allIds = a.all_ids || [a.id];
          allIds.forEach(id => {
            if (!selectedIds.includes(id)) selectedIds.push(id);
          });
        }
      });

      if (selectedIds.length === 0) {
        showToast('Selecione ao menos um serviço no painel lateral!', 'error');
        return;
      }
```

Replace with:

```js
      // Use all AD-assigned services (no manual selection)
      const selectedIds = [];
      atendimentos.forEach(a => {
        (a.all_ids || [a.id]).forEach(id => {
          if (!selectedIds.includes(id)) selectedIds.push(id);
        });
      });

      if (selectedIds.length === 0) {
        showToast('Nenhum serviço atribuído. Contacte o administrador.', 'error');
        return;
      }
```

- [ ] **Step 3: Search for any remaining references to `service_check_` in dashboard.html**

Run: `Select-String -Path frontend/dashboard.html -Pattern "service_check_|toggleServiceCheck|check-\$\{"`

Expected: no matches. If any remain, remove them.

- [ ] **Step 4: Verify the file has no syntax errors**

Open DevTools or run a quick node check on the JS by inspecting the `<script>` block. Alternatively, start the server and open the dashboard in a browser — no console errors should appear.

- [ ] **Step 5: Commit**

```bash
git add frontend/dashboard.html
git commit -m "refactor(dashboard): remove toggleServiceCheck; chamar-proxima uses all AD services"
```

---

## Task 4: Smoke test

**Files:** None (verification only)

- [ ] **Step 1: Start the server**

```bash
node backend/index.js
```

Expected startup lines:
```
[backup] Scheduled daily backup at 02:00 America/Sao_Paulo
[TCP] Servidor TCP rodando na porta 6502
Servidor rodando em: http://localhost:8059
```

- [ ] **Step 2: Open dashboard and verify chip strip**

Open `http://localhost:8059/dashboard.html`. Log in as an operator.

Expected:
- "Meus Serviços" section shows sub-label "Serviços atribuídos pelo administrador via AD"
- Service chips appear (colored dot + service name + count badge)
- No checkboxes anywhere in the sidebar
- Count badges update as the queue changes (show a number > 0 if there are waiting tickets)

- [ ] **Step 3: Verify chamar-proxima still works**

Click "Chamar Próxima". Expected: a ticket is called without any "selecione um serviço" toast. The call works automatically using all AD-assigned services.

- [ ] **Step 4: Verify admin sees all services**

Log in as admin. Expected: all services appear as chips (no OU restriction). Calling next ticket works.

- [ ] **Step 5: Stop the server**

```bash
Get-Process node | Stop-Process -Force
```
