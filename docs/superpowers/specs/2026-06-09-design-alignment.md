# Design Alignment — Mafra Atende

**Goal:** Bring `relatorios.html`, `satisfacao.html`, and `index.html` onto the shared design system (semantic tokens, local FA, shared fonts via `styles.css`). Add responsive grid to the totem service buttons.

**Architecture:** Token-swap pass only — no layout changes, no new JS logic. Every legacy custom property is replaced with its semantic equivalent from `styles.css`. Direct Google Font imports are removed; `styles.css` already imports them. FA CDN links are swapped to `/vendor/fa` with CDN `onerror` fallback (same pattern as `dashboard.html`).

**Tech Stack:** CSS custom properties only. No JS changes.

---

## Token mapping

| Legacy token | Replacement |
|---|---|
| `--bg-primary` | `var(--s1)` |
| `--bg-secondary` | `var(--s2)` |
| `--bg-tertiary` | `var(--s3)` |
| `--text-primary` | `var(--t1)` |
| `--text-secondary` | `var(--t2)` |
| `--text-muted` | `var(--t3)` |
| `--glass-bg` | `var(--s3)` |
| `--glass-border` | `var(--b1)` |
| `--accent-blue` | `var(--accent)` |
| `--accent-cyan` | `var(--accent-strong)` |
| `--accent-green` | `var(--state-success)` |
| `--raio` | `var(--border-radius)` |
| `--card-shadow` | `0 12px 40px rgba(0,0,0,0.35)` (inline — no shared token) |

Inline hardcoded hex colors used as text/bg are also replaced where a semantic token fits.

---

## Files

| File | Changes |
|---|---|
| `frontend/relatorios.html` | Token swap; FA CDN → `/vendor/fa` with onerror; remove scoped `:root` block |
| `frontend/satisfacao.html` | Token swap; remove `<link>` imports for Outfit/Plus Jakarta Sans; FA CDN → `/vendor/fa` with onerror; remove scoped `:root` block; `--raio` → `--border-radius` |
| `frontend/index.html` | Token check; FA CDN → `/vendor/fa` with onerror if not already done |
| `frontend/totem.html` | Responsive service button grid: `repeat(auto-fit, minmax(160px, 1fr))` under `@media (max-width: 768px)` |

---

## D4 — Responsive totem detail

The service button grid currently uses a fixed column count. Add:

```css
@media (max-width: 768px) {
  .service-grid {
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  }
}
```

Buttons must remain touch-friendly: minimum 48px height, font-size no smaller than 0.9rem.

---

## Error handling

No runtime changes — pure CSS/HTML. No error paths introduced.

## Testing

1. Open each page, verify no `var(--bg-primary)` fallback (grey/broken) visible.
2. Disconnect internet; verify FA icons still render (local vendor serving).
3. Resize totem to 768px; verify service buttons reflow without overflow.
4. `relatorios.html` and `satisfacao.html` must look visually identical to before except for any previously broken token references.
