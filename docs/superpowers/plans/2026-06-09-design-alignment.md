# Design Alignment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Align `relatorios.html`, `satisfacao.html`, and `index.html` to the shared design system — local FA, no direct font imports, legacy token references cleaned. Add responsive grid to totem service buttons.

**Architecture:** Pure HTML/CSS edits. No JS logic changes, no backend changes. `satisfacao.html` currently has no `styles.css` link and a full scoped `:root` — it gets connected to the design system. `relatorios.html` and `index.html` already use `styles.css` but still reference old token names that remain defined as aliases in styles.css.

**Tech Stack:** CSS custom properties, HTML. No new dependencies.

---

## File Map

| File | Change type |
|---|---|
| `frontend/relatorios.html` | FA CDN → local; old token names → semantic tokens |
| `frontend/satisfacao.html` | Add `styles.css`; remove font imports; FA local; remove scoped `:root`; token sweep |
| `frontend/index.html` | FA CDN → local; old token names → semantic tokens |
| `frontend/totem.html` | Responsive `.services-grid` breakpoint |

---

### Task 1: Fix `relatorios.html`

**Files:**
- Modify: `frontend/relatorios.html`

- [ ] **Step 1: Replace FA CDN link with local vendor**

Find line 8:
```html
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css">
```
Replace with:
```html
<link rel="stylesheet" href="/vendor/fa/css/all.min.css" id="fa-css"
      onerror="this.onerror=null;this.href='https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css'">
```

- [ ] **Step 2: Token sweep — replace all old token references**

Replace every occurrence (use replace-all):

| Find | Replace |
|---|---|
| `var(--accent-cyan)` | `var(--accent-strong)` |
| `var(--accent-green)` | `var(--state-success)` |
| `var(--accent-blue)` | `var(--accent)` |
| `var(--text-primary)` | `var(--t1)` |
| `var(--text-secondary)` | `var(--t2)` |
| `var(--text-muted)` | `var(--t3)` |
| `var(--glass-border)` | `var(--b1)` |
| `var(--bg-tertiary)` | `var(--s3)` |
| `var(--bg-secondary)` | `var(--s2)` |
| `var(--bg-primary)` | `var(--s1)` |

This covers all occurrences in both the `<style>` block and inline `style=""` attributes.

- [ ] **Step 3: Verify in browser**

Open `http://localhost:8059/relatorios.html`. Verify:
- All text visible, icons render (check FA icons in nav and filter bar)
- KPI values colored correctly (atendidas = green, tempo = accent)
- Table header/rows readable

- [ ] **Step 4: Commit**

```bash
git add frontend/relatorios.html
git commit -m "style: align relatorios.html to design system tokens + local FA"
```

---

### Task 2: Fix `satisfacao.html`

**Files:**
- Modify: `frontend/satisfacao.html`

- [ ] **Step 1: Add `styles.css` link and replace FA + font imports**

Replace the entire block (lines 7–11):
```html
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800&family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css">
```
With:
```html
    <link rel="stylesheet" href="styles.css">
    <link rel="stylesheet" href="/vendor/fa/css/all.min.css" id="fa-css"
          onerror="this.onerror=null;this.href='https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.2/css/all.min.css'">
```

- [ ] **Step 2: Remove scoped `:root` block**

Remove the entire `:root { ... }` block inside the `<style>` tag (lines 15–30 approximately). It defines `--bg-primary`, `--bg-secondary`, `--bg-tertiary`, `--accent-blue`, `--accent-cyan`, `--accent-green`, `--text-primary`, `--text-secondary`, `--text-muted`, `--glass-bg`, `--glass-border`, `--raio`, `--transition-smooth`. All of these are now provided by `styles.css`.

After deletion, the `<style>` block should start directly with `html, body { ... }`.

- [ ] **Step 3: Replace `--raio` with `--border-radius` throughout the file**

Replace all occurrences (replace-all): `var(--raio)` → `var(--border-radius)`

- [ ] **Step 4: Remove direct font-family declarations**

Find and remove any `font-family: 'Outfit', sans-serif` or `font-family: 'Plus Jakarta Sans', sans-serif` that duplicate what styles.css provides. Replace with `var(--font-title)` and `var(--font-body)` respectively.

Examples:
```css
/* Before */
font-family: 'Outfit', sans-serif;
/* After */
font-family: var(--font-title);

/* Before */
font-family: 'Plus Jakarta Sans', sans-serif;
/* After */
font-family: var(--font-body);
```

- [ ] **Step 5: Replace remaining old token references**

Same mapping as Task 1 Step 2. Also replace:
- `linear-gradient(135deg, var(--accent-blue), var(--accent-cyan))` → `var(--accent)` (used on the submit button background)

- [ ] **Step 6: Verify in browser**

Open `http://localhost:8059/satisfacao.html`. Check:
- Page renders (dark background, text readable)
- Header shows logo and title
- Step 1 input and keypad display correctly
- Emoji buttons on step 2 render
- Confirmation step (step 3) shows checkmark and message

- [ ] **Step 7: Commit**

```bash
git add frontend/satisfacao.html
git commit -m "style: connect satisfacao.html to design system (styles.css, local FA, token sweep)"
```

---

### Task 3: Fix `index.html`

**Files:**
- Modify: `frontend/index.html`

- [ ] **Step 1: Check for CDN FA link**

Read the `<head>` of `index.html`. If a CDN FA link is present, replace with local vendor (same pattern as Tasks 1 and 2). If already using `/vendor/fa`, skip.

- [ ] **Step 2: Token sweep**

Apply same mapping as Task 1 Step 2 to all `style=""` attributes and any inline `<style>` block. Key occurrences found: `--text-primary`, `--accent-cyan`, `--accent-blue`, `--text-secondary` in the logo, button gradient, and toast.

Replace:
- `linear-gradient(135deg, var(--accent-blue), var(--accent-cyan))` → `var(--accent)`

- [ ] **Step 3: Verify in browser**

Open `http://localhost:8059/index.html`. Check login form renders, button styled correctly, logo visible.

- [ ] **Step 4: Commit**

```bash
git add frontend/index.html
git commit -m "style: align index.html to design system tokens + local FA"
```

---

### Task 4: Responsive totem service grid

**Files:**
- Modify: `frontend/totem.html`

- [ ] **Step 1: Add responsive breakpoint to `.services-grid`**

Find the `.services-grid` CSS rule:
```css
.services-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 20px;
    ...
}
```

Add a responsive override immediately after:
```css
@media (max-width: 768px) {
    .services-grid {
        grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    }
}
@media (max-width: 480px) {
    .services-grid {
        grid-template-columns: repeat(2, 1fr);
        gap: 12px;
    }
    .service-btn {
        min-height: 100px;
        font-size: 1.1rem;
    }
    .service-btn i {
        font-size: 2rem;
    }
}
```

- [ ] **Step 2: Verify**

Resize the browser to 768px wide. Service buttons should reflow to 2–3 columns without horizontal scroll. At 480px, exactly 2 columns.

- [ ] **Step 3: Commit**

```bash
git add frontend/totem.html
git commit -m "style: responsive service grid on totem for narrow screens"
```
