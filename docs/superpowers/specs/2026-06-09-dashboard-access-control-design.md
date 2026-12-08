# Dashboard Access Control & UX Cleanup — Design Spec

**Date:** 2026-06-09
**Scope:** Dashboard "Meus Serviços" removal, reports filter verification, guichê persistence (Electron), AD NetworkError fix.

---

## Context

Mafra Atende is deployed with Active Directory **always enabled**. Operators are assigned to services via AD OUs mapped to service IDs in `config_ad_ou_atendimento`. Admins have unrestricted access.

Deployment target: Electron `.msi`, one Windows OS user account per operator — localStorage is naturally isolated per operator by the OS, no additional keying needed.

---

## Decision Log

| Item | Decision | Rationale |
|---|---|---|
| Guichê/sala localStorage persistence | No change | Electron + one OS user per operator = localStorage isolated by OS |
| Reports filtering | No change (already implemented) | Backend runs `getAllowedAtendimentoIds(usuarioId)` on all report routes; frontend sends `usuarioId` for non-admin users |
| "Meus Serviços" UI | Remove checkboxes; replace with read-only service chips | AD determines operator scope; manual selection contradicts the AD assignment model |
| AD test connection NetworkError | Fix via middleware ordering (already applied) | `req.body` undefined caused connection drop in Express 5; `cors()` + `express.json()` now mounted before all routes |

---

## Feature: "Meus Serviços" Redesign

### What changes

**Remove:**
- The instruction text "Selecione os serviços que você atende"
- All `<input type="checkbox">` elements per service
- `toggleServiceCheck(id)` function
- All `localStorage.getItem/setItem('service_check_${id}')` calls
- The `selectedIds` derivation from checked checkboxes

**Add:**
- A read-only chip strip replacing the old checkbox list
- Each chip shows the service name (from `agrupados?usuarioId`) with a colored dot using the service's `cor` field
- Chips are non-interactive (no hover state, no click handler)
- Label: "Meus Serviços" (kept), sub-label changes to "Serviços atribuídos pelo administrador via AD"

**Change:**
- `loadFilaStatus()`: derive `atendimentosIds` from ALL services returned by `agrupados?usuarioId` instead of the filtered-by-checkbox subset
- For admin users (no `usuarioId` filter), `agrupados` returns all services — `loadFilaStatus()` uses all of them (same as current behaviour for unchecked-all state)

### Data flow

```
DOMContentLoaded
  └─ loadMeusServicos()
       ├─ GET /api/atendimentos/agrupados?usuarioId=X   (non-admin)
       │    OR /api/atendimentos/agrupados               (admin)
       ├─ store result in module-level _meusServicos[]
       ├─ render read-only chips in #servicos-chips
       └─ call loadFilaStatus()

loadFilaStatus()
  └─ reads _meusServicos[] for atendimentosIds
  └─ GET /api/senhas/fila?...&atendimentosIds=...
```

### Chip design

```
[ ● Saúde ]  [ ● Tributos ]  [ ● Habitação ]
```

- Dot color = service's `cor` field
- Font: 0.75rem, weight 600
- Background: `rgba(255,255,255,0.06)`, border: `1px solid var(--b1)`, border-radius: 50px
- Padding: `4px 10px`
- No cursor change, no hover effect

### Admin vs operator

| User | `agrupados` call | Chips shown | Fila scope |
|---|---|---|---|
| Admin | No `usuarioId` param | All services | All tickets |
| Operator | `?usuarioId=X` | AD-assigned only | AD-assigned tickets only |

---

## Files Changed

| File | Change |
|---|---|
| `frontend/dashboard.html` | Remove checkbox UI, add chip strip, update `loadFilaStatus()` data source, rename `loadMeusServicos()` to return all services |

No backend changes required. All filtering already implemented.

---

## Out of Scope

- Guichê/sala persistence (no change needed)
- Reports filtering (already working)
- Non-AD deployment path (AD always on by design)
- Electron packaging (separate concern)
