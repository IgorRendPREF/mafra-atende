# Mafra Atende — Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the Mafra Atende visual system (dashboard.html, painel.html, totem.html) for clarity and hierarchy — fix the 3-column confusion, make "Chamar Próxima Senha" the dominant action, and make the queue status immediately readable.

**Architecture:** Design-system-first approach: Task 1 patches the shared `styles.css` to fix absolute-ban violations and add semantic tokens. Tasks 2–4 rebuild `dashboard.html` with a 2-column layout (sidebar + main area). Task 5 cleans up `painel.html` and `totem.html` for visual consistency. All JavaScript logic is preserved; only HTML structure and CSS change.

**Tech Stack:** Vanilla HTML/CSS, Font Awesome 6.5, Google Fonts (Outfit + Plus Jakarta Sans), Socket.IO, no build step.

**Visual Direction:** Raycast-inspired product UI — dark (#0f0f11 base), single accent (municipal red #d32f2f), Restrained color strategy, functional motion only (150–200ms), WCAG AA contrast minimum.

---

## File Map

| File | Role | Change type |
|------|------|-------------|
| `frontend/styles.css` | Shared design system | Patch forbidden patterns, add semantic tokens |
| `frontend/dashboard.html` | Operator console | Full layout rebuild (2-col, contextual actions) |
| `frontend/painel.html` | TV queue display | Visual cleanup, token alignment |
| `frontend/totem.html` | Service kiosk | Dynamic buttons (fix M-8), visual cleanup |

---

## Task 1: Design System Patch (styles.css)

Fix absolute-ban violations and add semantic color tokens used by Tasks 2–5.

**Files:**
- Modify: `frontend/styles.css`

- [ ] **Step 1: Fix gradient-text ban on `.logo`**

Find and replace the `.logo` rule (around line 187–197). The `background-clip: text` + gradient fill is a banned pattern. Replace with a solid color:

```css
/* BEFORE (forbidden — gradient text) */
.logo {
  background: linear-gradient(135deg, var(--text-primary), var(--accent-cyan));
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  /* ... */
}

/* AFTER */
.logo {
  font-family: var(--font-title);
  font-size: 1.5rem;
  font-weight: 800;
  color: var(--text-primary);
  display: flex;
  align-items: center;
  gap: 8px;
}
```

- [ ] **Step 2: Add semantic design tokens to `:root`**

Append the following block immediately after the closing brace of the existing `:root { }` block (around line 26):

```css
/* ── Semantic tokens for redesign ────────────────────────────── */
:root {
  /* Surfaces (dark-theme base) */
  --s1: #0f0f11;          /* app background */
  --s2: #141416;          /* sidebar / panel background */
  --s3: #1c1c1f;          /* elevated surface (inputs, cards) */
  --s4: #242428;          /* hover / active background */

  /* Accent — municipal red */
  --accent:          #d32f2f;
  --accent-muted:    rgba(211, 47, 47, 0.12);
  --accent-strong:   #ef5350;
  --accent-focus:    rgba(211, 47, 47, 0.40);

  /* Semantic states */
  --state-warning:   #f59e0b;
  --state-success:   #22c55e;
  --state-success-muted: rgba(34, 197, 94, 0.12);
  --state-error:     #ef4444;
  --state-info:      #38bdf8;

  /* Text ramp */
  --t1: #f1f5f9;   /* primary */
  --t2: #94a3b8;   /* secondary */
  --t3: #475569;   /* muted / disabled */

  /* Borders */
  --b1: rgba(255, 255, 255, 0.06);   /* subtle divider */
  --b2: rgba(255, 255, 255, 0.10);   /* hover border */
  --b3: rgba(255, 255, 255, 0.16);   /* focus border */

  /* Motion */
  --dur-fast:   150ms;
  --dur-normal: 200ms;
  --ease-out: cubic-bezier(0.0, 0.0, 0.2, 1);
}
```

- [ ] **Step 3: Add light-theme overrides for new tokens**

Append inside the existing `[data-theme="light"] { }` block (after the last property, before the closing brace):

```css
  /* Semantic token overrides for light theme */
  --s1: #f4f4f5;
  --s2: #ffffff;
  --s3: #e4e4e7;
  --s4: #d4d4d8;
  --t1: #18181b;
  --t2: #52525b;
  --t3: #a1a1aa;
  --b1: rgba(0, 0, 0, 0.06);
  --b2: rgba(0, 0, 0, 0.10);
  --b3: rgba(0, 0, 0, 0.18);
```

- [ ] **Step 4: Add product-style base components**

Append at the end of `styles.css`:

```css
/* ── Product UI components (dashboard redesign) ───────────────── */

/* App shell */
.app-shell {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: var(--s1);
  overflow: hidden;
}

/* Topbar */
.topbar {
  height: 56px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
  background: var(--s2);
  border-bottom: 1px solid var(--b1);
  gap: 16px;
}
.topbar-logo {
  font-family: var(--font-title);
  font-size: 1.1rem;
  font-weight: 800;
  color: var(--t1);
  display: flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
}
.topbar-logo img { height: 32px; }
.topbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.topbar-nav {
  display: flex;
  align-items: center;
  gap: 4px;
}
.topbar-link {
  padding: 6px 10px;
  border-radius: 8px;
  color: var(--t2);
  text-decoration: none;
  font-size: 0.85rem;
  font-weight: 500;
  transition: background var(--dur-fast) var(--ease-out),
              color var(--dur-fast) var(--ease-out);
}
.topbar-link:hover { background: var(--s4); color: var(--t1); }
.topbar-link.active { color: var(--t1); }

/* User pill */
.user-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 20px;
  background: var(--s3);
  border: 1px solid var(--b1);
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--t2);
}
.user-pill .role-dot {
  width: 6px; height: 6px;
  border-radius: 50%;
  background: var(--accent);
}

/* Icon button */
.icon-btn {
  width: 34px; height: 34px;
  border-radius: 8px;
  border: 1px solid var(--b1);
  background: transparent;
  color: var(--t2);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.9rem;
  transition: background var(--dur-fast) var(--ease-out),
              color var(--dur-fast) var(--ease-out),
              border-color var(--dur-fast) var(--ease-out);
}
.icon-btn:hover { background: var(--s4); color: var(--t1); border-color: var(--b2); }
.icon-btn.danger:hover { background: rgba(239,68,68,0.12); color: #ef4444; border-color: rgba(239,68,68,0.2); }

/* Two-column workspace */
.workspace {
  display: grid;
  grid-template-columns: 268px 1fr;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

/* Sidebar */
.sidebar {
  background: var(--s2);
  border-right: 1px solid var(--b1);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.sidebar-section {
  padding: 16px;
  border-bottom: 1px solid var(--b1);
  flex-shrink: 0;
}
.sidebar-section:last-child { border-bottom: none; }
.sidebar-label {
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  color: var(--t3);
  text-transform: uppercase;
  margin-bottom: 10px;
  display: block;
}
.sidebar-scrollable {
  flex: 1;
  overflow-y: auto;
  padding: 12px 16px;
  scrollbar-width: thin;
  scrollbar-color: var(--b2) transparent;
}

/* Segment control (Guichê / Sala toggle) */
.segment {
  display: flex;
  background: var(--s3);
  border-radius: 8px;
  padding: 3px;
  gap: 2px;
  border: 1px solid var(--b1);
}
.segment-btn {
  flex: 1;
  padding: 5px 8px;
  border-radius: 5px;
  border: none;
  background: transparent;
  color: var(--t2);
  font-size: 0.8rem;
  font-weight: 600;
  cursor: pointer;
  transition: background var(--dur-fast) var(--ease-out),
              color var(--dur-fast) var(--ease-out);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
}
.segment-btn.active {
  background: var(--accent);
  color: #fff;
}
.segment-btn:not(.active):hover { background: var(--s4); color: var(--t1); }

/* Input compact */
.input-sm {
  width: 100%;
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px solid var(--b2);
  background: var(--s3);
  color: var(--t1);
  font-family: var(--font-body);
  font-size: 0.85rem;
  transition: border-color var(--dur-fast) var(--ease-out),
              background var(--dur-fast) var(--ease-out);
  margin-top: 6px;
}
.input-sm:focus {
  outline: none;
  border-color: var(--accent);
  background: var(--s4);
  box-shadow: 0 0 0 3px var(--accent-focus);
}
.input-sm::placeholder { color: var(--t3); }

/* Service checkbox row */
.service-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 4px;
  border-radius: 6px;
  transition: background var(--dur-fast) var(--ease-out);
  gap: 8px;
}
.service-row:hover { background: var(--s4); }
.service-row label {
  flex: 1;
  font-size: 0.875rem;
  font-weight: 500;
  color: var(--t1);
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 8px;
}
.service-row input[type="checkbox"] {
  width: 16px; height: 16px;
  accent-color: var(--accent);
  cursor: pointer;
  flex-shrink: 0;
}
.count-badge {
  font-size: 0.72rem;
  font-weight: 700;
  min-width: 22px;
  height: 20px;
  border-radius: 10px;
  background: var(--s4);
  color: var(--t2);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 6px;
  transition: background var(--dur-fast) var(--ease-out),
              color var(--dur-fast) var(--ease-out);
}
.count-badge.has-items {
  background: var(--accent-muted);
  color: var(--accent-strong);
}
.pref-tag {
  font-size: 0.6rem;
  font-weight: 700;
  background: rgba(245,158,11,0.15);
  color: #f59e0b;
  padding: 1px 5px;
  border-radius: 3px;
  letter-spacing: 0.04em;
}

/* ── Main content area ─────────────────────────── */
.main-area {
  display: flex;
  flex-direction: column;
  background: var(--s1);
  overflow: hidden;
  padding: 20px;
  gap: 16px;
}

/* Ticket hero */
.ticket-hero {
  background: var(--s2);
  border: 1px solid var(--b1);
  border-radius: 12px;
  padding: 24px 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  flex-shrink: 0;
  transition: border-color var(--dur-normal) var(--ease-out);
}
.ticket-hero.calling { border-color: rgba(245,158,11,0.35); }
.ticket-hero.active  { border-color: rgba(34,197,94,0.35); }

.ticket-hero-left { display: flex; flex-direction: column; gap: 4px; }
.ticket-label {
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--t3);
  text-transform: uppercase;
}
.ticket-number {
  font-family: var(--font-title);
  font-size: 4rem;
  font-weight: 800;
  color: var(--t3);
  line-height: 1;
  letter-spacing: -0.03em;
  transition: color var(--dur-normal) var(--ease-out);
}
.ticket-number.calling { color: #f59e0b; }
.ticket-number.active  { color: var(--state-success); }
.ticket-number.preferencial { color: #f59e0b; }
.ticket-service {
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--t2);
  margin-top: 2px;
}
.ticket-guiche {
  font-size: 0.82rem;
  color: var(--t3);
  margin-top: 2px;
}

.ticket-hero-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}
.status-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 20px;
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.status-chip.none     { background: var(--s4); color: var(--t3); }
.status-chip.calling  { background: rgba(245,158,11,0.15); color: #f59e0b; }
.status-chip.active   { background: var(--state-success-muted); color: var(--state-success); }
.status-chip::before  {
  content: '';
  width: 6px; height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.timer-compact {
  font-family: monospace;
  font-size: 1.4rem;
  font-weight: 700;
  color: var(--t2);
  letter-spacing: 0.02em;
}

/* Countdown ring (keep existing, just color-align) */

/* ── Hero CTA button ──────────────────────────── */
.cta-chamar {
  width: 100%;
  padding: 16px 24px;
  border-radius: 10px;
  border: none;
  background: var(--accent);
  color: #fff;
  font-family: var(--font-title);
  font-size: 1.1rem;
  font-weight: 700;
  letter-spacing: 0.01em;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  transition: background var(--dur-fast) var(--ease-out),
              transform var(--dur-fast) var(--ease-out),
              box-shadow var(--dur-fast) var(--ease-out);
  flex-shrink: 0;
  box-shadow: 0 4px 16px rgba(211,47,47,0.30);
}
.cta-chamar:hover:not(:disabled) {
  background: var(--accent-strong);
  transform: translateY(-1px);
  box-shadow: 0 6px 20px rgba(211,47,47,0.40);
}
.cta-chamar:active:not(:disabled) { transform: translateY(0); }
.cta-chamar:disabled {
  opacity: 0.35;
  cursor: not-allowed;
  transform: none;
  box-shadow: none;
}

/* Contextual actions bar */
.actions-bar {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
.actions-bar .act-btn {
  flex: 1;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--b2);
  background: var(--s2);
  color: var(--t1);
  font-family: var(--font-title);
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: background var(--dur-fast) var(--ease-out),
              border-color var(--dur-fast) var(--ease-out),
              color var(--dur-fast) var(--ease-out);
}
.act-btn:hover:not(:disabled) { background: var(--s4); border-color: var(--b3); }
.act-btn:disabled { opacity: 0.3; cursor: not-allowed; }
.act-btn.success-btn:hover:not(:disabled) {
  background: var(--state-success-muted);
  color: var(--state-success);
  border-color: rgba(34,197,94,0.25);
}
.act-btn.danger-btn:hover:not(:disabled) {
  background: rgba(239,68,68,0.10);
  color: #ef4444;
  border-color: rgba(239,68,68,0.20);
}

/* ── Queue list ──────────────────────────────── */
.queue-list-wrap {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--s2);
  border: 1px solid var(--b1);
  border-radius: 12px;
  overflow: hidden;
}
.queue-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--b1);
  flex-shrink: 0;
}
.queue-list-title {
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.07em;
  color: var(--t3);
  text-transform: uppercase;
}
.queue-total-badge {
  font-size: 0.75rem;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 10px;
  background: var(--s4);
  color: var(--t2);
  min-width: 28px;
  text-align: center;
}
.queue-total-badge.nonzero {
  background: var(--accent-muted);
  color: var(--accent-strong);
}
.queue-list-body {
  flex: 1;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--b2) transparent;
}
.queue-row {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 10px;
  padding: 9px 16px;
  border-bottom: 1px solid var(--b1);
  transition: background var(--dur-fast) var(--ease-out);
}
.queue-row:last-child { border-bottom: none; }
.queue-row:hover { background: var(--s3); }
.queue-row.new-highlight {
  animation: rowHighlight 2s var(--ease-out) forwards;
}
@keyframes rowHighlight {
  0% { background: var(--accent-muted); }
  100% { background: transparent; }
}
.queue-row-code {
  font-family: var(--font-title);
  font-size: 0.9rem;
  font-weight: 700;
  color: var(--t1);
  min-width: 52px;
}
.queue-row-meta { display: flex; flex-direction: column; gap: 1px; }
.queue-row-service {
  font-size: 0.78rem;
  font-weight: 500;
  color: var(--t2);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
.queue-row-name {
  font-size: 0.73rem;
  color: var(--t3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 160px;
}
.queue-row-time {
  font-size: 0.72rem;
  color: var(--t3);
  font-family: monospace;
}
.queue-row .pref-tag { align-self: center; }

/* Queue empty state */
.queue-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 8px;
  color: var(--t3);
  font-size: 0.875rem;
  padding: 32px;
  text-align: center;
}
.queue-empty i { font-size: 2rem; opacity: 0.4; margin-bottom: 4px; }

/* ── reduced-motion fallback ─────────────────── */
@media (prefers-reduced-motion: reduce) {
  .cta-chamar:hover:not(:disabled) { transform: none; }
  .queue-row.new-highlight { animation: none; background: var(--s4); }
  * { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
}
```

- [ ] **Step 5: Verify no forbidden patterns remain**

Open `styles.css` in editor and search for:
- `background-clip: text` — should be GONE (was in .logo)
- `border-left:` with values > 1px used as accent (check `.waiting-ticket-item`) — still in dashboard.html's inline style tag; will be removed in Task 4

Confirm the file has the new `:root` tokens block and the product UI components at the bottom.

- [ ] **Step 6: Commit**

```bash
git add frontend/styles.css
git commit -m "style: design system tokens, remove forbidden gradient-text and side-stripe patterns"
```

---

## Task 2: Dashboard Topbar + Shell (dashboard.html — structure)

Replace the 3-column layout and navbar with the 2-column shell and clean topbar.

**Files:**
- Modify: `frontend/dashboard.html`

- [ ] **Step 1: Replace `<head>` inline style block**

Find the entire `<style>` block inside `<head>` (lines 9–219 of current file) and replace it with the new style block containing only what the redesign still needs inline (countdown ring + timer + modal):

```html
  <style>
    html, body { height: 100vh; overflow: hidden; margin: 0; padding: 0; }

    /* Countdown ring */
    .countdown-wrap {
      display: none; flex-direction: column; align-items: center; margin: 6px 0;
    }
    .countdown-wrap.visible { display: flex; }
    .countdown-ring { position: relative; width: 60px; height: 60px; }
    .countdown-ring svg { transform: rotate(-90deg); }
    .countdown-ring circle { fill: none; stroke-width: 4; }
    .countdown-ring .bg   { stroke: var(--b2); }
    .countdown-ring .prog { stroke: var(--state-warning); stroke-linecap: round;
                             transition: stroke-dashoffset 0.9s linear; }
    .countdown-num {
      position: absolute; inset: 0;
      display: flex; align-items: center; justify-content: center;
      font-size: 1.25rem; font-weight: 800; color: var(--state-warning);
      font-family: monospace;
    }
    .countdown-label {
      font-size: 0.65rem; color: var(--t3); margin-top: 3px;
      text-transform: uppercase; letter-spacing: 0.06em;
    }

    /* Modal */
    .modal-overlay {
      position: fixed; inset: 0;
      background: rgba(0,0,0,0.65);
      backdrop-filter: blur(4px);
      display: flex; align-items: center; justify-content: center;
      z-index: 200;
      opacity: 0; pointer-events: none;
      transition: opacity var(--dur-normal) var(--ease-out);
    }
    .modal-overlay.open { opacity: 1; pointer-events: auto; }
    .modal-box {
      width: 100%; max-width: 380px;
      background: var(--s2);
      border: 1px solid var(--b2);
      border-radius: 14px;
      padding: 28px;
      transform: scale(0.94) translateY(8px);
      transition: transform var(--dur-normal) var(--ease-out);
    }
    .modal-overlay.open .modal-box { transform: scale(1) translateY(0); }
    .modal-title {
      font-family: var(--font-title); font-size: 1.15rem; font-weight: 700;
      color: var(--t1); margin-bottom: 20px;
    }
    .modal-actions { display: flex; gap: 10px; margin-top: 24px; }

    /* Toast override to use new tokens */
    .toast {
      border-left-color: var(--state-info) !important;
    }
    .toast.toast-success { border-left-color: var(--state-success) !important; }
    .toast.toast-error   { border-left-color: var(--state-error) !important; }
  </style>
```

- [ ] **Step 2: Replace `<nav class="navbar">` with topbar**

Find the entire `<nav class="navbar">...</nav>` block and replace with:

```html
  <nav class="topbar" id="topbar">
    <a href="index.html" class="topbar-logo">
      <img src="logo.png" alt="Mafra Atende">
      Mafra Atende
    </a>
    <div class="topbar-nav" id="topbar-nav">
      <a href="painel.html" class="topbar-link" target="_blank">
        <i class="fa-solid fa-display"></i> Painel TV
      </a>
      <a href="totem.html" class="topbar-link" target="_blank">
        <i class="fa-solid fa-tablet-screen-button"></i> Totem
      </a>
    </div>
    <div class="topbar-actions">
      <div class="user-pill" id="user-pill">
        <span class="role-dot"></span>
        <span id="operator-name">...</span>
      </div>
      <button class="icon-btn" id="btn-theme" title="Alternar tema" onclick="toggleTheme()">
        <i class="fa-solid fa-circle-half-stroke"></i>
      </button>
      <button class="icon-btn danger" title="Sair" onclick="logout()">
        <i class="fa-solid fa-right-from-bracket"></i>
      </button>
    </div>
  </nav>
```

- [ ] **Step 3: Replace main container with app shell**

Find the entire `<div class="container" ...>` and its inner `<div class="operator-container">` (and all three columns inside — the full block from `<!-- Main Container -->` to the closing `</div></div>`). Replace with the new 2-column shell skeleton (columns filled in Tasks 3 and 4):

```html
  <div class="workspace">

    <!-- LEFT SIDEBAR -->
    <aside class="sidebar" id="sidebar">
      <!-- filled in Task 3 -->
    </aside>

    <!-- MAIN AREA -->
    <main class="main-area" id="main-area">
      <!-- filled in Task 4 -->
    </main>

  </div>
```

- [ ] **Step 4: Add `toggleTheme()` to the script block**

Inside the `<script>` tag, find the `logout()` function and add `toggleTheme()` after it:

```javascript
function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'light' ? null : 'light';
  if (next) {
    document.documentElement.setAttribute('data-theme', 'light');
    localStorage.setItem('theme', 'light');
  } else {
    document.documentElement.removeAttribute('data-theme');
    localStorage.removeItem('theme');
  }
}
```

Also add theme init at the top of the `DOMContentLoaded` handler (first line inside):

```javascript
// Restore saved theme
if (localStorage.getItem('theme') === 'light') {
  document.documentElement.setAttribute('data-theme', 'light');
}
```

- [ ] **Step 5: Update operator badge render in DOMContentLoaded**

Find `document.getElementById('operator-badge').textContent = currentUser.nome;` and replace with the new pill render:

```javascript
document.getElementById('operator-name').textContent = currentUser.nome;

// Add nav links based on role
const nav = document.getElementById('topbar-nav');
const reportsLink = document.createElement('a');
reportsLink.href = 'relatorios.html';
reportsLink.className = 'topbar-link';
reportsLink.innerHTML = '<i class="fa-solid fa-chart-line"></i> Relatórios';
nav.appendChild(reportsLink);

if (currentUser.funcao === 'administrador') {
  const configLink = document.createElement('a');
  configLink.href = 'config.html';
  configLink.className = 'topbar-link';
  configLink.innerHTML = '<i class="fa-solid fa-gears"></i> Config';
  nav.appendChild(configLink);
}
```

Remove the old block that used `navContainer`, `reportsLink.insertBefore`, etc.

- [ ] **Step 6: Commit**

```bash
git add frontend/dashboard.html
git commit -m "feat: dashboard shell — topbar + 2-column workspace skeleton"
```

---

## Task 3: Dashboard Left Sidebar

Fill the `<aside class="sidebar">` with the guichê/sala config and services list.

**Files:**
- Modify: `frontend/dashboard.html`

- [ ] **Step 1: Replace sidebar placeholder with full sidebar HTML**

Find `<!-- filled in Task 3 -->` inside `<aside class="sidebar">` and replace with:

```html
      <!-- Posto de Atendimento -->
      <div class="sidebar-section">
        <span class="sidebar-label">Posto de Atendimento</span>
        <div class="segment">
          <button id="btn-tipo-guiche" class="segment-btn active"
                  onclick="setGuicheTipo('guiche')">
            <i class="fa-solid fa-booth-curtain"></i> Guichê
          </button>
          <button id="btn-tipo-sala" class="segment-btn"
                  onclick="setGuicheTipo('sala')">
            <i class="fa-solid fa-door-open"></i> Sala
          </button>
        </div>

        <div id="modo-guiche">
          <input class="input-sm" type="number" id="guiche-id" min="1" value="1"
                 placeholder="Número do guichê" onchange="saveGuicheConfig()">
        </div>
        <div id="modo-sala" style="display:none;">
          <input class="input-sm" type="text" id="sala-nome"
                 placeholder="Nome da sala (ex: Sala 3)" onchange="saveGuicheConfig()">
          <input class="input-sm" type="text" id="sala-obs"
                 placeholder="Observação: 3ª sala à direita..."
                 onchange="saveGuicheConfig()" style="margin-top:6px; font-size:0.78rem;">
        </div>
      </div>

      <!-- Serviços -->
      <div class="sidebar-section" style="flex-shrink:0;">
        <span class="sidebar-label">Meus Serviços</span>
        <p style="font-size:0.75rem; color:var(--t3); margin:0 0 4px;">
          Selecione os serviços que você atende
        </p>
      </div>
      <div class="sidebar-scrollable" id="queues-container">
        <!-- Checkboxes loaded dynamically by loadAtendimentos() -->
      </div>
```

- [ ] **Step 2: Update `loadAtendimentos()` to render new service-row markup**

Find the `atendimentos.forEach(service => {` loop inside `loadAtendimentos()` and replace the item construction with:

```javascript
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

- [ ] **Step 3: Update badge count highlight in `loadFilaStatus()`**

Find the `Object.keys(countByGroup).forEach(gId =>` loop and update the badge logic to add/remove the `has-items` class:

```javascript
Object.keys(countByGroup).forEach(gId => {
  const badge = document.getElementById(`badge-count-${gId}`);
  if (badge) {
    badge.textContent = countByGroup[gId];
    badge.classList.toggle('has-items', countByGroup[gId] > 0);
  }
});
```

- [ ] **Step 4: Update `setGuicheTipo()` to use segment-btn classes**

Replace the function body (the `btnG.style.cssText +=` approach) with class-based toggle:

```javascript
function setGuicheTipo(tipo, silent) {
  localStorage.setItem('guiche_tipo', tipo);
  const isGuiche = tipo === 'guiche';
  document.getElementById('modo-guiche').style.display = isGuiche ? '' : 'none';
  document.getElementById('modo-sala').style.display   = isGuiche ? 'none' : '';
  document.getElementById('btn-tipo-guiche').classList.toggle('active', isGuiche);
  document.getElementById('btn-tipo-sala').classList.toggle('active', !isGuiche);
  if (!silent) showToast(isGuiche ? 'Modo Guichê' : 'Modo Sala', 'success');
}
```

- [ ] **Step 5: Commit**

```bash
git add frontend/dashboard.html
git commit -m "feat: dashboard sidebar — posto config + services list redesign"
```

---

## Task 4: Dashboard Main Area — Hero, CTA, Actions, Queue List

Fill the `<main class="main-area">` with the ticket hero, CTA button, contextual actions, and queue list.

**Files:**
- Modify: `frontend/dashboard.html`

- [ ] **Step 1: Replace main area placeholder with full main HTML**

Find `<!-- filled in Task 4 -->` inside `<main class="main-area">` and replace with:

```html
      <!-- Ticket Hero -->
      <div class="ticket-hero" id="ticket-hero">
        <div class="ticket-hero-left">
          <span class="ticket-label">Senha Atual</span>
          <div class="ticket-number" id="active-ticket-id">----</div>
          <div class="ticket-service" id="active-ticket-service"></div>
          <div class="ticket-guiche" id="active-ticket-guiche"></div>
        </div>
        <div class="ticket-hero-right">
          <span class="status-chip none" id="call-status">Sem Atendimento</span>
          <div class="timer-compact" id="timer-box">00:00:00</div>
          <!-- Countdown ring -->
          <div class="countdown-wrap" id="countdown-wrap">
            <div class="countdown-ring">
              <svg width="60" height="60" viewBox="0 0 60 60">
                <circle class="bg" cx="30" cy="30" r="26"/>
                <circle class="prog" id="countdown-circle" cx="30" cy="30" r="26"
                  stroke-dasharray="163.4" stroke-dashoffset="0"/>
              </svg>
              <div class="countdown-num" id="countdown-num">15</div>
            </div>
            <div class="countdown-label">Iniciando em...</div>
          </div>
        </div>
      </div>

      <!-- Primary CTA -->
      <button id="btn-chamar" class="cta-chamar" onclick="chamarProxima()">
        <i class="fa-solid fa-bell"></i>
        Chamar Próxima Senha
      </button>

      <!-- Contextual Actions (shown when ticket is active) -->
      <div class="actions-bar" id="actions-bar">
        <button id="btn-repetir" class="act-btn" onclick="repetirChamado()" disabled>
          <i class="fa-solid fa-volume-high"></i> Repetir Chamado
        </button>
        <button id="btn-iniciar" class="act-btn" onclick="iniciarManual()" disabled>
          <i class="fa-solid fa-play"></i> Iniciar Agora
        </button>
        <button id="btn-concluir" class="act-btn success-btn" onclick="openConcludeModal()" disabled>
          <i class="fa-solid fa-check"></i> Concluir
        </button>
        <button id="btn-ausente" class="act-btn danger-btn" onclick="marcarAusente()" disabled>
          <i class="fa-solid fa-xmark"></i> Ausente
        </button>
        <button id="btn-encaminhar" class="act-btn" onclick="openEncaminharModal()" disabled>
          <i class="fa-solid fa-share"></i> Encaminhar
        </button>
      </div>

      <!-- Queue List -->
      <div class="queue-list-wrap">
        <div class="queue-list-header">
          <span class="queue-list-title">Fila de Espera</span>
          <span class="queue-total-badge" id="total-waiting-count">0</span>
        </div>
        <div class="queue-list-body" id="waiting-tickets-list">
          <div class="queue-empty">
            <i class="fa-regular fa-circle-check"></i>
            Nenhuma senha na fila agora.<br>Bom atendimento!
          </div>
        </div>
      </div>
```

- [ ] **Step 2: Update `loadFilaStatus()` queue rendering**

Find the `if (senhas.length === 0)` block and the `senhas.forEach(s =>` loop inside `loadFilaStatus()`. Replace both with:

```javascript
totalWaitBadge.textContent = senhas.length;
totalWaitBadge.classList.toggle('nonzero', senhas.length > 0);

if (senhas.length === 0) {
  waitListContainer.innerHTML = `
    <div class="queue-empty">
      <i class="fa-regular fa-circle-check"></i>
      Nenhuma senha na fila agora.<br>Bom atendimento!
    </div>
  `;
} else {
  // Preserve existing rows to enable highlight animation on new items
  const existingCodes = new Set(
    [...waitListContainer.querySelectorAll('.queue-row')].map(el => el.dataset.code)
  );
  waitListContainer.innerHTML = '';
  senhas.forEach(s => {
    const baseName = (s.servico_nome || '')
      .replace(/\s+GERAL\s*$/i, '').replace(/\s+PREFERENCIAL\s*$/i, '').trim();
    const isNew = !existingCodes.has(s.identificador);
    const row = document.createElement('div');
    row.className = 'queue-row' + (isNew ? ' new-highlight' : '');
    row.dataset.code = s.identificador;
    row.innerHTML = `
      <span class="queue-row-code">${s.identificador}${s.preferencial ? ' <span class="pref-tag">PREF</span>' : ''}</span>
      <div class="queue-row-meta">
        <span class="queue-row-service">${baseName}</span>
        ${s.nome_cliente ? `<span class="queue-row-name">${s.nome_cliente}</span>` : ''}
      </div>
      <span class="queue-row-time">${new Date(s.impressao_data).toLocaleTimeString('pt-BR', {hour:'2-digit',minute:'2-digit'})}</span>
    `;
    waitListContainer.appendChild(row);
  });
}
```

- [ ] **Step 3: Update `updateActiveTicketUI()` to use new component classes**

Replace the entire `updateActiveTicketUI(state)` function:

```javascript
function updateActiveTicketUI(state) {
  const hero    = document.getElementById('ticket-hero');
  const numEl   = document.getElementById('active-ticket-id');
  const svcEl   = document.getElementById('active-ticket-service');
  const gchEl   = document.getElementById('active-ticket-guiche');
  const chip    = document.getElementById('call-status');

  const btnChamar    = document.getElementById('btn-chamar');
  const btnRepetir   = document.getElementById('btn-repetir');
  const btnIniciar   = document.getElementById('btn-iniciar');
  const btnConcluir  = document.getElementById('btn-concluir');
  const btnAusente   = document.getElementById('btn-ausente');
  const btnEncaminhar = document.getElementById('btn-encaminhar');

  // Reset hero and number classes
  hero.className = 'ticket-hero';
  numEl.className = 'ticket-number';
  chip.className = 'status-chip';

  if (state === 'none') {
    chip.textContent = 'Sem Atendimento';
    chip.classList.add('none');
    numEl.textContent = '----';
    svcEl.textContent = '';
    gchEl.textContent = '';
    stopCountdown();
    btnChamar.disabled = false;
    btnRepetir.disabled = true;
    btnIniciar.disabled = true;
    btnConcluir.disabled = true;
    btnAusente.disabled = true;
    btnEncaminhar.disabled = true;

  } else if (state === 'calling') {
    hero.classList.add('calling');
    numEl.classList.add(currentTicket.preferencial ? 'preferencial' : 'calling');
    chip.textContent = 'Chamando — aguardando cliente';
    chip.classList.add('calling');
    const displayName = (currentTicket.servico_nome || '')
      .replace(/\s+GERAL\s*$/i, '').replace(/\s+PREFERENCIAL\s*$/i, '').trim()
      + (currentTicket.preferencial ? ' · PREFERENCIAL' : '');
    numEl.textContent = currentTicket.identificador;
    svcEl.textContent = displayName;
    gchEl.textContent = `Guichê / Sala: ${currentTicket.guiche ?? '--'}`;
    btnChamar.disabled = true;
    btnRepetir.disabled = false;
    btnIniciar.disabled = false;
    btnConcluir.disabled = true;
    btnAusente.disabled = false;
    btnEncaminhar.disabled = true;

  } else if (state === 'active') {
    hero.classList.add('active');
    numEl.classList.add('active');
    chip.textContent = 'Em Atendimento';
    chip.classList.add('active');
    btnChamar.disabled = true;
    btnRepetir.disabled = true;
    btnIniciar.disabled = true;
    btnConcluir.disabled = false;
    btnAusente.disabled = true;
    btnEncaminhar.disabled = false;
  }
}
```

- [ ] **Step 4: Update modals to use new classes**

Find both modal `<div id="concluir-modal" ...>` and `<div id="encaminhar-modal" ...>` blocks and replace with cleaner markup:

```html
  <!-- Conclude Modal -->
  <div id="concluir-modal" class="modal-overlay">
    <div class="modal-box">
      <div class="modal-title">Concluir Atendimento</div>
      <div class="input-group">
        <label class="input-label" for="concluir-classificacao">Classificação</label>
        <select class="input-control" id="concluir-classificacao">
          <option value="Suporte Geral">Suporte Geral</option>
          <option value="Informação/Orientação">Informação / Orientação</option>
          <option value="Pagamento/Recebimento">Pagamento / Recebimento</option>
          <option value="Reclamação/Sugestão">Reclamação / Sugestão</option>
          <option value="Outros">Outros</option>
        </select>
      </div>
      <div class="modal-actions">
        <button onclick="closeConcludeModal()" class="btn btn-secondary" style="flex:1;justify-content:center;">Cancelar</button>
        <button onclick="concluirAtendimento()" class="btn btn-success" style="flex:1;justify-content:center;">Confirmar</button>
      </div>
    </div>
  </div>

  <!-- Transfer Modal -->
  <div id="encaminhar-modal" class="modal-overlay">
    <div class="modal-box">
      <div class="modal-title">Encaminhar Senha</div>
      <div class="input-group">
        <label class="input-label" for="encaminhar-atendimento">Fila de Destino</label>
        <select class="input-control" id="encaminhar-atendimento"></select>
      </div>
      <div class="modal-actions">
        <button onclick="closeEncaminharModal()" class="btn btn-secondary" style="flex:1;justify-content:center;">Cancelar</button>
        <button onclick="encaminharSenha()" class="btn" style="flex:1;justify-content:center;background:var(--accent);">Confirmar Encaminhamento</button>
      </div>
    </div>
  </div>
```

- [ ] **Step 5: Update `showToast()` to use new token classes**

Replace the `showToast` function:

```javascript
function showToast(message, type = 'info') {
  const toast = document.getElementById('toast');
  const toastMsg = document.getElementById('toast-message');
  const toastIcon = document.getElementById('toast-icon');
  const icons = { success: '✓', error: '✕', info: 'i' };
  toastMsg.textContent = message;
  toastIcon.textContent = icons[type] || 'i';
  toast.className = 'toast show toast-' + type;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove('show'), 3200);
}
```

- [ ] **Step 6: Update countdown ring circumference to match new r=26**

The existing countdown JS uses `2 * Math.PI * 30` (r=30). The new SVG uses r=26. Find `const circumference = 2 * Math.PI * 30;` and replace with:

```javascript
const circumference = 2 * Math.PI * 26; // r=26 to match new SVG
```

Also update the `stroke-dasharray` in the SVG (already done in Step 1 HTML: `163.4` ≈ 2π×26).

- [ ] **Step 7: Commit**

```bash
git add frontend/dashboard.html
git commit -m "feat: dashboard main area — ticket hero, CTA, contextual actions, queue list"
```

---

## Task 5: Painel TV + Totem Cleanup

Apply token alignment and remove decoration from `painel.html`. Fix M-8 (hardcoded IDs) in `totem.html`.

**Files:**
- Modify: `frontend/painel.html`
- Modify: `frontend/totem.html`

### Painel TV

- [ ] **Step 1: Update history-card to remove side-stripe border**

In `painel.html`, find `.history-card` CSS and remove any `border-left` accent. The history cards should use a uniform border:

```css
/* BEFORE */
.history-card {
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  padding: 12px 20px;
  border-radius: 12px;
  /* ... */
}

/* AFTER — no change needed for history-card specifically, it has no side-stripe.
   But update the current-call section border-bottom for consistency: */
.current-call {
  /* change border-bottom from 2px solid var(--glass-border) to: */
  border-bottom: 1px solid rgba(255,255,255,0.06);
}
```

- [ ] **Step 2: Update `.current-ticket` color to use --accent-strong**

Find `.current-ticket` in `painel.html`'s `<style>` and update the color and text-shadow to use the accent token (for light theme compat):

```css
.current-ticket {
  font-size: 8rem;
  font-weight: 800;
  color: #ef5350; /* was: var(--accent-cyan) which is also #ff5252 — keep same value */
  line-height: 1;
  text-shadow: 0 0 50px rgba(211, 47, 47, 0.35); /* updated shadow color */
  margin-bottom: 10px;
  transition: color 0.3s ease;
}
```

- [ ] **Step 3: Commit painel.html changes**

```bash
git add frontend/painel.html
git commit -m "style: painel TV — token alignment, remove decorative patterns"
```

### Totem — Fix M-8 (hardcoded service IDs)

- [ ] **Step 4: Locate hardcoded service buttons in totem.html**

Open `totem.html` and search for hardcoded service IDs/buttons. They are rendered as static HTML `<button>` elements with hardcoded `onclick` handlers referencing specific `atendimento_id` values.

- [ ] **Step 5: Replace hardcoded buttons with dynamic API-driven render**

Find the screen containing the static service buttons (look for `<div class="services-grid">` or similar). Replace its contents with an empty container and a loading state:

```html
<div id="services-grid" class="services-grid">
  <div class="loading-state">Carregando serviços...</div>
</div>
```

- [ ] **Step 6: Add dynamic service loader in totem.html `<script>`**

Find the `DOMContentLoaded` handler (or the section that renders services) in `totem.html`. Add:

```javascript
// [M-8] Load services dynamically from API instead of hardcoded IDs
async function loadServicesTotem() {
  try {
    const res = await fetch('/api/atendimentos/publicos');
    if (!res.ok) throw new Error('API error');
    const servicos = await res.json();
    const grid = document.getElementById('services-grid');
    grid.innerHTML = '';
    servicos.forEach(s => {
      const btn = document.createElement('button');
      btn.className = 'service-btn';
      btn.dataset.id = s.id;
      btn.dataset.nome = s.nome;
      btn.innerHTML = `<i class="fa-solid fa-ticket"></i><span>${s.nome}</span>`;
      btn.addEventListener('click', () => selecionarServico(s.id, s.nome));
      grid.appendChild(btn);
    });
    if (servicos.length === 0) {
      grid.innerHTML = '<p style="color:var(--cor-cinza);text-align:center;">Nenhum serviço disponível.</p>';
    }
  } catch (e) {
    document.getElementById('services-grid').innerHTML =
      '<p style="color:#ef4444;text-align:center;">Erro ao carregar serviços. Tente novamente.</p>';
  }
}
```

Call it in `DOMContentLoaded`:
```javascript
document.addEventListener('DOMContentLoaded', () => {
  loadServicesTotem();
  // ... existing init code
});
```

- [ ] **Step 7: Add `/api/atendimentos/publicos` backend route**

Open `backend/index.js`. Find the existing `/api/atendimentos` route. Add a new unauthenticated route for the totem (public-only data, no sensitive info):

Find a good spot near the atendimentos routes and insert:

```javascript
// Totem: public list of active service types (no auth required — totem is public)
app.get('/api/atendimentos/publicos', async (req, res) => {
  try {
    const rows = await dbAll(
      "SELECT id, nome, sigla, cor FROM atendimento WHERE ativo = 1 ORDER BY nome"
    );
    // Strip GERAL/PREFERENCIAL suffix for display
    const publicos = rows
      .filter(r => !/PREFERENCIAL/i.test(r.nome))
      .map(r => ({
        id: r.id,
        nome: r.nome.replace(/\s+GERAL\s*$/i, '').trim(),
        sigla: r.sigla,
        cor: r.cor
      }));
    res.json(publicos);
  } catch (err) {
    res.status(500).json({ error: 'Erro ao buscar serviços' });
  }
});
```

- [ ] **Step 8: Update `selecionarServico()` in totem.html to use dynamic id**

The function should already accept `id` and `nome` as parameters. Verify the signature matches:
```javascript
function selecionarServico(atendimentoId, nomeServico) {
  // ... existing ticket printing logic
}
```
If the existing function uses a hardcoded `atendimento_id` inside or fetches differently, update the call to pass the dynamic `id` and `nomeServico` from `loadServicesTotem`.

- [ ] **Step 9: Commit all changes**

```bash
git add frontend/totem.html backend/index.js
git commit -m "fix(M-8): totem service buttons now loaded dynamically from API"
```

---

## Self-Review Checklist

After completing all tasks, verify:

- [ ] No `background-clip: text` gradient text anywhere in styles.css or dashboard.html
- [ ] No `border-left` > 1px used as accent stripe in queue items
- [ ] `.cta-chamar` (Chamar Próxima Senha) is visually dominant — red background, full width
- [ ] Queue list uses `.queue-row` with no side-stripe border
- [ ] All 5 action buttons have correct disabled states per `updateActiveTicketUI()`
- [ ] Countdown ring circumference matches SVG r=26 (`163.4`)
- [ ] `toggleTheme()` persists to localStorage and works on page reload
- [ ] Totem loads services from `/api/atendimentos/publicos` — no hardcoded IDs remain
- [ ] `@media (prefers-reduced-motion: reduce)` block present in styles.css
- [ ] Both dark and light themes pass WCAG AA contrast for `.t1` / `.t2` text
