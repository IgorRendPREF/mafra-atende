# Sala por número (sala0N.wav) + verificação da observação — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No modo Sala o atendente escolhe um número (1–3); o painel mostra "Sala N" e o áudio toca `sala0N.wav`. Confirmar de ponta a ponta que a observação aparece no painel.

**Architecture:** Sem flag `tipo` e sem coluna de banco: o dashboard grava a sala como o rótulo de texto `"Sala N"` no campo `guiche` existente. `formatGuiche` já exibe texto cru ("Sala 3"); `buildSequence` extrai o número do rótulo e emite o clipe `sala0N`. Duas mudanças: `audio-sequence.js` (áudio, TDD) e `dashboard.html` (input da sala). Backend inalterado.

**Tech Stack:** HTML/JS vanilla, socket.io (cliente), Express (`node backend/index.js`), `node --test` + assert.

## Global Constraints

- Trabalhar em `master`. Commits pt-BR terminando com `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- Sem migração/coluna de banco. Sem flag `tipo`. Backend não muda.
- Não quebrar `npm test`.
- Áudio da sala: clipes `sala01.wav`, `sala02.wav`, `sala03.wav` (zero-pad 2 dígitos). Número 1–3; fora disso → fallback `sala.wav`.
- Rótulo exibido e gravado: **"Sala N"** (capitalizado, ex.: "Sala 3").
- Input da sala limitado a 1–3 (via `<select>`).
- Texto do operador exibido via `textContent`.
- Verificação manual exige reiniciar `node backend/index.js`.

---

### Task 1: Áudio da sala por número em `buildSequence` (TDD)

**Files:**
- Modify: `frontend/audio-sequence.js` (função `buildSequence`, ramo `{guiche}`)
- Test: `frontend/audio-sequence.test.js` (adicionar casos)

**Interfaces:**
- Consumes: `buildSequence(tokens, ticket)`, `isSalaGuiche(g)` (já existem); `ticket.guiche` agora pode ser `"Sala N"`.
- Produces: `{guiche}` para `"Sala N"` (1–3) → `['sala0N']`; sala sem dígito ou fora de 1–3 → `['sala']`; guichê numérico inalterado.

- [ ] **Step 1: Escrever os testes que falham**

Em `frontend/audio-sequence.test.js`, adicionar ao final:

```js
test('buildSequence: "Sala 1" toca o clipe sala01', () => {
  assert.deepEqual(buildSequence(['{guiche}'], { sigla: 'X', numero: 1, guiche: 'Sala 1' }), ['sala01']);
});

test('buildSequence: "Sala 3" toca o clipe sala03', () => {
  assert.deepEqual(buildSequence(['{guiche}'], { sigla: 'X', numero: 1, guiche: 'Sala 3' }), ['sala03']);
});

test('buildSequence: sala com template padrão usa sala0N', () => {
  const tokens = ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'];
  const out = buildSequence(tokens, { sigla: 'TG', numero: 5, guiche: 'Sala 2' });
  assert.deepEqual(out, ['dingdong', 't', 'g', '5', 'sala02']);
});
```

> Nota: NÃO duplicar o caso de fallback — já existe um teste com `guiche: 'SALA Protocolo'` esperando `['sala']` no arquivo, e o fallback abaixo o preserva.

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `node --test frontend/audio-sequence.test.js`
Expected: FAIL — hoje o ramo de sala emite sempre `['sala']`, então "Sala 1"/"Sala 3"/"Sala 2" saem como `['sala']` em vez de `['sala01']`/`['sala03']`/`['sala02']`.

- [ ] **Step 3: Implementar a extração do número no ramo `{guiche}`**

Em `frontend/audio-sequence.js`, no `buildSequence`, localizar o ramo do token `{guiche}` (hoje):

```js
      } else if (tok === '{guiche}') {
        const g = t.guiche;
        if (g === undefined || g === null || String(g).trim() === '') return;
        if (isSalaGuiche(g)) out.push('sala');             // sala → toca sala.wav
        else out.push.apply(out, spellNumber(Number(g)));  // guichê → soletra o número
      } else if (tok === 'guiche' && isSalaGuiche(t.guiche)) {
```

e trocar o corpo do `if (isSalaGuiche(g))` para extrair o número e escolher o clipe dedicado:

```js
      } else if (tok === '{guiche}') {
        const g = t.guiche;
        if (g === undefined || g === null || String(g).trim() === '') return;
        if (isSalaGuiche(g)) {
          const m = String(g).match(/(\d{1,2})/);          // ex.: "Sala 3" → 3
          const n = m ? parseInt(m[1], 10) : 0;
          if (n >= 1 && n <= 3) out.push('sala0' + n);      // sala01/02/03
          else out.push('sala');                            // fallback genérico
        } else {
          out.push.apply(out, spellNumber(Number(g)));      // guichê → soletra o número
        }
      } else if (tok === 'guiche' && isSalaGuiche(t.guiche)) {
```

> O resto da função (incluindo o `return` do token literal `'guiche'` em chamada de sala) permanece igual.

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `node --test frontend/audio-sequence.test.js`
Expected: PASS — todos os casos (novos e antigos) ok.

- [ ] **Step 5: Rodar a suíte inteira**

Run: `npm test`
Expected: tudo verde.

- [ ] **Step 6: Commit**

```bash
git add frontend/audio-sequence.js frontend/audio-sequence.test.js
git commit -m "feat(audio): sala por numero toca clipe sala0N (1-3) com fallback

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Input de número da sala no dashboard

**Files:**
- Modify: `frontend/dashboard.html` (HTML `#modo-sala` ~137-143; init em `DOMContentLoaded` ~430-433; `saveGuicheConfig` ~626-636; `chamarProxima` ~647-650)

**Interfaces:**
- Consumes: `buildSequence` da Task 1 (via painel); `formatGuiche` (painel) que mostra "Sala N".
- Produces: em modo sala, `chamarProxima` envia `guiche = "Sala " + numero` (numero ∈ {1,2,3}) e `observacao` (como hoje).

- [ ] **Step 1: Trocar o campo de nome da sala por um seletor de número (1–3)**

Em `frontend/dashboard.html`, no bloco `#modo-sala` (~137-143), trocar:

```html
        <div id="modo-sala" style="display:none;">
          <input class="input-sm" type="text" id="sala-nome"
                 placeholder="Nome da sala (ex: Sala 3)" onchange="saveGuicheConfig()">
          <input class="input-sm" type="text" id="sala-obs"
                 placeholder="Observação: 3ª sala à direita..."
                 onchange="saveGuicheConfig()" style="margin-top:6px; font-size:0.78rem;">
        </div>
```

por:

```html
        <div id="modo-sala" style="display:none;">
          <select class="input-sm" id="sala-numero" onchange="saveGuicheConfig()">
            <option value="1">Sala 1</option>
            <option value="2">Sala 2</option>
            <option value="3">Sala 3</option>
          </select>
          <input class="input-sm" type="text" id="sala-obs"
                 placeholder="Observação: 3ª sala à direita..."
                 onchange="saveGuicheConfig()" style="margin-top:6px; font-size:0.78rem;">
        </div>
```

- [ ] **Step 2: Restaurar o número da sala no init (`DOMContentLoaded`)**

Em `frontend/dashboard.html` (~430-433), trocar o ramo `else` do restore:

```js
      } else {
        document.getElementById('sala-nome').value = localStorage.getItem('sala_nome') || '';
        document.getElementById('sala-obs').value  = localStorage.getItem('sala_obs')  || '';
      }
```

por:

```js
      } else {
        document.getElementById('sala-numero').value = localStorage.getItem('sala_numero') || '1';
        document.getElementById('sala-obs').value    = localStorage.getItem('sala_obs')    || '';
      }
```

- [ ] **Step 3: Persistir o número da sala no `saveGuicheConfig`**

Em `frontend/dashboard.html` (~626-636), trocar o ramo `else`:

```js
      } else {
        localStorage.setItem('sala_nome', document.getElementById('sala-nome').value);
        localStorage.setItem('sala_obs',  document.getElementById('sala-obs').value);
        showToast('Sala atualizada!', 'success');
      }
```

por:

```js
      } else {
        localStorage.setItem('sala_numero', document.getElementById('sala-numero').value);
        localStorage.setItem('sala_obs',    document.getElementById('sala-obs').value);
        showToast('Sala atualizada!', 'success');
      }
```

- [ ] **Step 4: Montar `guiche = "Sala N"` no `chamarProxima`**

Em `frontend/dashboard.html`, em `chamarProxima` (~647-653), trocar:

```js
    const guicheTipo = localStorage.getItem('guiche_tipo') || 'guiche';
    const guiche = guicheTipo === 'sala'
      ? (document.getElementById('sala-nome').value.trim() || 'Sala')
      : document.getElementById('guiche-id').value;
    const observacao = guicheTipo === 'sala'
      ? document.getElementById('sala-obs').value.trim()
      : '';
```

por:

```js
    const guicheTipo = localStorage.getItem('guiche_tipo') || 'guiche';
    const guiche = guicheTipo === 'sala'
      ? ('Sala ' + (document.getElementById('sala-numero').value || '1'))
      : document.getElementById('guiche-id').value;
    const observacao = guicheTipo === 'sala'
      ? document.getElementById('sala-obs').value.trim()
      : '';
```

> O corpo do POST já envia `guiche: guicheTipo === 'sala' ? guiche : parseInt(guiche)` e `observacao` — não mudar. `repetirChamado` já envia `observacao` e reusa `guiche` do banco — não mudar.

- [ ] **Step 5: Verificar sintaxe e ausência de referências mortas**

```bash
node -e 'const fs=require("fs"),vm=require("vm");const h=fs.readFileSync("frontend/dashboard.html","utf8");const re=/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;let m,i=0,bad=0;while((m=re.exec(h))){i++;try{new vm.Script(m[1])}catch(e){bad++;console.log("block",i,"ERR",e.message)}}console.log("blocks",i,"errors",bad)'
```
Expected: `blocks 1 errors 0`

```bash
grep -nE "sala-nome|sala_nome" frontend/dashboard.html || echo "NO sala-nome REFS"
```
Expected: `NO sala-nome REFS` (o campo antigo e a chave de localStorage foram removidos).

Run: `npm test`
Expected: suíte de backend verde.

- [ ] **Step 6: Verificação manual (REINICIAR o backend)**

> A observação só passa a aparecer com o backend reiniciado (o `senhas.js` com o passthrough de `observacao` precisa estar carregado).

1. Parar e reiniciar `node backend/index.js`.
2. Abrir `painel.html` (clicar uma vez p/ liberar áudio em navegador) e o dashboard.
3. Dashboard → **Sala** → escolher **Sala 3** + observação "3ª sala à direita" → Chamar.
4. Painel: hero mostra serviço + senha + **"Sala 3"** + **observação**; áudio toca `sala03.wav` ("sala três"), sem "guichê". ✅ confirma observação + sala por número.
5. **Repetir**: hero/áudio repetem com a observação.
6. Dashboard → **Guichê** (ex.: 5) → Chamar: hero "Guichê 5", sem observação; áudio "…guichê cinco".
7. Console (painel e dashboard) sem erros.

- [ ] **Step 7: Commit**

```bash
git add frontend/dashboard.html
git commit -m "feat(dashboard): modo sala usa numero (1-3) -> 'Sala N' no guiche

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Notas de fechamento

- **Observação:** sem mudança de código — a cadeia já está correta. O ponto crítico é **reiniciar `node backend/index.js`** (Task 2, Step 6); a verificação prova a observação ponta-a-ponta.
- **Sem migração/tipo:** o rótulo "Sala N" no campo `guiche` resolve exibição (`formatGuiche`) e áudio (`buildSequence` extrai o número) de forma consistente em hero, histórico e reload.
- **Dados legados:** salas antigas gravadas como "SALA Protocolo" continuam tocando o `sala.wav` genérico (fallback) e exibindo o nome — sem quebra.
- **Fora de 1–3:** o `<select>` impede; o fallback no áudio é só uma rede de segurança.
