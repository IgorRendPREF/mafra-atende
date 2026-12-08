# Painel: Sala no áudio/tela, totem sem histórico, fix Chamadas Anteriores — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corrigir o histórico "Chamadas Anteriores" do painel, remover "Últimas chamadas" do totem, e fazer o modo SALA refletir no áudio (anuncia só "sala") e exibir o nome da sala + observação no painel.

**Architecture:** Mudanças cirúrgicas no front (painel.html, totem.html, dashboard.html) e no módulo puro de áudio (audio-sequence.js), mais um passthrough de `observacao` em duas rotas de senhas.js. A detecção sala vs guichê é feita pelo valor de `guiche` (numérico = guichê; texto = sala). A observação é efêmera — trafega no payload do socket `chamar-senha` e num mapa em memória no painel, sem coluna nova no banco.

**Tech Stack:** Node 20, Express 5, sqlite3, socket.io, HTML/JS vanilla, `node --test` + supertest. Áudio por WAV via `frontend/audio-sequence.js` (puro) + `frontend/audio-player.js` (Web Audio).

## Global Constraints

- Trabalhar em `master`. Commits frequentes em pt-BR, terminando com a linha `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- Sem migração de banco neste plano.
- Não quebrar a suíte (`npm test`).
- Detecção de sala: `guiche` presente, não-vazio e **não-numérico** ⇒ sala.
- Áudio da sala: anuncia apenas `sala` (toca `sala.wav`), sem número.
- Mapa de observação no painel é keyed por `String(guiche)` (o backend grava `chamado_guiche` como string; o payload do guichê manda número).

---

### Task 1: Corrigir "Chamadas Anteriores" (crash no updateUI)

**Files:**
- Modify: `frontend/painel.html` (função `updateUI` ~linhas 512-534; call sites em `DOMContentLoaded` ~linha 441 e no socket `chamar-senha` ~linha 482)

**Interfaces:**
- Consumes: `/api/senhas/ultimas` (array de senhas chamadas, desc), elemento `#history-grid`, função `formatGuiche`.
- Produces: `updateUI(history)` — renderiza só o histórico; não toca em `current-ticket`/`current-desk` (inexistentes).

**Causa-raiz:** `updateUI` faz `document.getElementById('current-ticket').textContent = ...` num elemento que não existe mais → `TypeError` → o loop do `history-grid` (logo abaixo) nunca roda → cards ficam em `----`.

- [ ] **Step 1: Substituir a função `updateUI`**

Em `frontend/painel.html`, trocar a função inteira (de `function updateUI(active, history) {` até o `}` que fecha, ~512-534) por:

```js
    function updateUI(history) {
      const grid = document.getElementById('history-grid');
      grid.innerHTML = '';

      for (let i = 0; i < 4; i++) {
        const item = history[i];
        const card = document.createElement('div');
        card.className = 'history-card slide-in';
        card.innerHTML = `
          <span class="history-ticket" style="color: ${item ? (item.servico_cor === 'vermelho' ? 'var(--accent)' : 'var(--accent-strong)') : 'var(--t3)'}">
            ${item ? item.identificador : '----'}
          </span>
          <span class="history-desk">${item ? formatGuiche(item.guiche) : '--'}</span>
        `;
        grid.appendChild(card);
      }
    }
```

- [ ] **Step 2: Atualizar o call site do `DOMContentLoaded`**

Em `frontend/painel.html` (~437-443), trocar:

```js
      fetch('/api/senhas/ultimas')
        .then(res => res.json())
        .then(data => {
          if (data && data.length > 0) {
            updateUI(data[0], data.slice(1, 5));
          }
        });
```

por:

```js
      fetch('/api/senhas/ultimas')
        .then(res => res.json())
        .then(data => {
          updateUI(Array.isArray(data) ? data.slice(1, 5) : []);
        });
```

- [ ] **Step 3: Atualizar o call site do socket `chamar-senha`**

Em `frontend/painel.html` (~478-484), trocar:

```js
      fetch('/api/senhas/ultimas')
        .then(res => res.json())
        .then(data => {
          if (data && data.length > 0) {
            updateUI(data[0], data.slice(1, 5));
          }
        });
```

por:

```js
      fetch('/api/senhas/ultimas')
        .then(res => res.json())
        .then(data => {
          updateUI(Array.isArray(data) ? data.slice(1, 5) : []);
        });
```

- [ ] **Step 4: Verificação manual**

1. Subir o servidor (`node backend/index.js`) e abrir `http://localhost:8059/painel.html`.
2. Pelo dashboard, fazer **2+ chamadas** em guichês diferentes.
3. Confirmar que "Chamadas Anteriores" mostra as senhas anteriores (não fica em `----`).
4. Console do navegador sem `TypeError`.

- [ ] **Step 5: Commit**

```bash
git add frontend/painel.html
git commit -m "fix(painel): Chamadas Anteriores nao renderizava (crash no updateUI em elemento inexistente)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Remover "Últimas chamadas" do totem

**Files:**
- Modify: `frontend/totem.html` (CSS ~384-428; HTML ~455-462; JS `renderHistoryChips`/`loadTotemHistorico` ~586-616; call no `DOMContentLoaded` ~621; listener socket ~708-709)

**Interfaces:**
- Consumes: nada novo.
- Produces: totem sem a faixa de histórico; `/api/senhas/ultimas` permanece (usado pelo painel).

- [ ] **Step 1: Remover o bloco HTML da faixa**

Em `frontend/totem.html`, remover (~455-462):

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

- [ ] **Step 2: Remover o CSS da faixa**

Em `frontend/totem.html`, remover os blocos (~384-428): `.totem-history-strip`, `.totem-history-label`, `.totem-history-chips`, `.history-chip`, `.history-chip .chip-desk`, `.history-chip--new` e o `@keyframes chipPop`.

- [ ] **Step 3: Remover as funções JS e a chamada de init**

Em `frontend/totem.html`, remover as funções `renderHistoryChips(...)` (~586-609) e `loadTotemHistorico()` (~611-616). No `DOMContentLoaded` (~618-622), remover a linha `loadTotemHistorico();`. Resultado do handler:

```js
        document.addEventListener('DOMContentLoaded', () => {
          loadServicesTotem();
          loadServicesTotemPref();
        });
```

- [ ] **Step 4: Remover o listener socket que atualizava o histórico**

Em `frontend/totem.html` (~708-709), remover o handler:

```js
        socket.on('chamar-senha', () => {
            loadTotemHistorico();
        });
```

> Se esse `socket.on('chamar-senha', ...)` for o único uso do socket no totem, deixar o `const socket = io();` quieto não causa erro; não precisa removê-lo.

- [ ] **Step 5: Verificação manual**

1. Abrir `http://localhost:8059/totem.html`.
2. Confirmar que a faixa "Últimas chamadas" sumiu e os botões de serviço continuam funcionando.
3. Console sem erros (`renderHistoryChips`/`loadTotemHistorico` não referenciados).

- [ ] **Step 6: Commit**

```bash
git add frontend/totem.html
git commit -m "feat(totem): remove faixa 'Ultimas chamadas'

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 3: Sala no áudio (buildSequence) — TDD

**Files:**
- Modify: `frontend/audio-sequence.js` (função `buildSequence` ~48-66)
- Test: `frontend/audio-sequence.test.js` (adicionar casos)

**Interfaces:**
- Consumes: `buildSequence(tokens, ticket)` com `ticket.guiche`.
- Produces: para `{guiche}` não-numérico → `['sala']`; token literal `'guiche'` é pulado em chamada de sala; comportamento numérico inalterado.

- [ ] **Step 1: Escrever os testes que falham**

Em `frontend/audio-sequence.test.js`, adicionar ao final:

```js
test('buildSequence: {guiche} de sala (texto) vira ["sala"]', () => {
  assert.deepEqual(buildSequence(['{guiche}'], { sigla: 'X', numero: 1, guiche: 'SALA Protocolo' }), ['sala']);
});

test('buildSequence: token literal "guiche" é pulado em chamada de sala', () => {
  assert.deepEqual(buildSequence(['guiche', '{guiche}'], { sigla: 'X', numero: 1, guiche: 'SALA Protocolo' }), ['sala']);
});

test('buildSequence: chamada de sala com template padrão anuncia só sala', () => {
  const tokens = ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'];
  const out = buildSequence(tokens, { sigla: 'TG', numero: 5, guiche: 'SALA Protocolo' });
  assert.deepEqual(out, ['dingdong', 't', 'g', '5', 'sala']);
});

test('buildSequence: guichê numérico mantém "guiche" + número', () => {
  const tokens = ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'];
  const out = buildSequence(tokens, { sigla: 'TG', numero: 5, guiche: 2 });
  assert.deepEqual(out, ['dingdong', 't', 'g', '5', 'guiche', '2']);
});
```

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `node --test frontend/audio-sequence.test.js`
Expected: FAIL — os casos de sala saem com o nome literal (`'SALA Protocolo'`) e o `'guiche'` não é pulado.

- [ ] **Step 3: Implementar a lógica de sala em buildSequence**

Em `frontend/audio-sequence.js`, adicionar um helper antes de `buildSequence` (logo após `spellSigla`, ~46):

```js
  // guiche não-numérico (e não-vazio) ⇒ é uma sala.
  function isSalaGuiche(g) {
    return g !== undefined && g !== null && String(g).trim() !== '' && isNaN(Number(g));
  }
```

E substituir a função `buildSequence` (corpo do forEach) por:

```js
  // tokens: array de strings. ticket: { sigla, numero, guiche }.
  function buildSequence(tokens, ticket) {
    const t = ticket || {};
    const out = [];
    (tokens || []).forEach(function (tok) {
      if (tok === '{sigla}') {
        out.push.apply(out, spellSigla(t.sigla));
      } else if (tok === '{numero}') {
        out.push.apply(out, spellNumber(t.numero));
      } else if (tok === '{guiche}') {
        const g = t.guiche;
        if (g === undefined || g === null || String(g).trim() === '') return;
        if (isSalaGuiche(g)) out.push('sala');             // sala → toca sala.wav
        else out.push.apply(out, spellNumber(Number(g)));  // guichê → soletra o número
      } else if (tok === 'guiche' && isSalaGuiche(t.guiche)) {
        return;                                            // não anuncia "guichê" em sala
      } else {
        out.push(tok); // nome literal de arquivo
      }
    });
    return out;
  }
```

E incluir `isSalaGuiche` no objeto retornado (~68) para ficar testável/reutilizável:

```js
  return { spellNumber: spellNumber, spellSigla: spellSigla, buildSequence: buildSequence, isSalaGuiche: isSalaGuiche };
```

- [ ] **Step 4: Rodar e confirmar que passa**

Run: `node --test frontend/audio-sequence.test.js`
Expected: PASS — todos os casos (novos e antigos) ok.

- [ ] **Step 5: Rodar a suíte inteira**

Run: `npm test`
Expected: tudo verde (nenhuma regressão).

- [ ] **Step 6: Commit**

```bash
git add frontend/audio-sequence.js frontend/audio-sequence.test.js
git commit -m "feat(audio): chamada de sala anuncia so 'sala' (buildSequence)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 4: Backend — passthrough de `observacao` (TDD)

**Files:**
- Modify: `backend/routes/senhas.js` (POST `/senhas/chamar-proxima` ~214 e `resultTicket` ~294-307; POST `/senhas/chamar-novamente` ~322 e `resultTicket` ~348-360)
- Test: `backend/observacao.test.js` (create)

**Interfaces:**
- Consumes: harness `_testenv`, `db-helpers`.
- Produces: `chamar-proxima` e `chamar-novamente` aceitam `observacao` (string) no body e a devolvem em `res.body.ticket.observacao` (e no payload socket `chamar-senha`). Ausente → `''`.

- [ ] **Step 1: Escrever o teste que falha**

Create `backend/observacao.test.js`:

```js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, OP_PW } = require('./_testenv');
const { dbGet } = require('./db-helpers');

let token, operadorId, svcId;
before(async () => {
  await setup();
  const l = await login('TESTOP', OP_PW); token = l.token; operadorId = l.user.id;
  const svc = await dbGet("SELECT codigo FROM atendimento WHERE nome_principal LIKE '%GERAL%' ORDER BY codigo ASC LIMIT 1");
  svcId = svc.codigo;
});
after(teardown);
const auth = () => ({ Authorization: `Bearer ${token}` });

test('chamar-proxima devolve observacao no ticket', async () => {
  await request(app).post('/api/senhas/gerar').send({ atendimentoId: svcId });
  const res = await request(app).post('/api/senhas/chamar-proxima').set(auth())
    .send({ operadorId, guiche: 'SALA Protocolo', atendimentosIds: [svcId], observacao: '3a sala a direita' });
  assert.equal(res.status, 200);
  assert.equal(res.body.ticket.observacao, '3a sala a direita');
});

test('chamar-proxima sem observacao devolve string vazia', async () => {
  await request(app).post('/api/senhas/gerar').send({ atendimentoId: svcId });
  const res = await request(app).post('/api/senhas/chamar-proxima').set(auth())
    .send({ operadorId, guiche: 5, atendimentosIds: [svcId] });
  assert.equal(res.body.ticket.observacao, '');
});

test('chamar-novamente devolve a observacao recebida', async () => {
  await request(app).post('/api/senhas/gerar').send({ atendimentoId: svcId });
  const c = await request(app).post('/api/senhas/chamar-proxima').set(auth())
    .send({ operadorId, guiche: 'SALA 2', atendimentosIds: [svcId], observacao: 'fundo do corredor' });
  const rep = await request(app).post('/api/senhas/chamar-novamente').set(auth())
    .send({ ticketId: c.body.ticket.id, observacao: 'fundo do corredor' });
  assert.equal(rep.status, 200);
  assert.equal(rep.body.ticket.observacao, 'fundo do corredor');
});
```

- [ ] **Step 2: Rodar e confirmar que falha**

Run: `node --test backend/observacao.test.js`
Expected: FAIL — `observacao` vem `undefined`.

- [ ] **Step 3: Aceitar `observacao` no `chamar-proxima`**

Em `backend/routes/senhas.js`, na linha de destructuring do `chamar-proxima` (~214):

```js
  const { operadorId, guiche, atendimentosIds } = req.body;
```

trocar por:

```js
  const { operadorId, guiche, atendimentosIds } = req.body;
  const observacao = String(req.body.observacao || '');
```

E no `resultTicket` (~294-307), incluir o campo (após `audio_sequencia`):

```js
      guiche: guiche,
      audio_sequencia: ticket.audio_sequencia || null,
      observacao: observacao
    };
```

- [ ] **Step 4: Aceitar `observacao` no `chamar-novamente`**

Em `backend/routes/senhas.js`, na linha de destructuring do `chamar-novamente` (~322):

```js
  const { ticketId } = req.body; // ticketId is code from fila_senha
```

trocar por:

```js
  const { ticketId } = req.body; // ticketId is code from fila_senha
  const observacao = String(req.body.observacao || '');
```

E no `resultTicket` desse handler (~348-360), incluir (após `audio_sequencia`):

```js
      guiche: queueTicket.chamado_guiche,
      audio_sequencia: ticket.audio_sequencia || null,
      observacao: observacao
    };
```

- [ ] **Step 5: Rodar e confirmar que passa**

Run: `node --test backend/observacao.test.js`
Expected: PASS — os 3 testes ok.

- [ ] **Step 6: Rodar a suíte inteira**

Run: `npm test`
Expected: tudo verde.

- [ ] **Step 7: Commit**

```bash
git add backend/routes/senhas.js backend/observacao.test.js
git commit -m "feat(senhas): passthrough de observacao em chamar-proxima e chamar-novamente

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 5: Frontend — dashboard envia `observacao`; painel exibe sala + observação

**Files:**
- Modify: `frontend/dashboard.html` (`chamarProxima` ~642-690; `repetirChamado` ~695-711)
- Modify: `frontend/painel.html` (estado `_ativos`/`_pausados` ~389-390; socket `chamar-senha` ~472-488; `renderGuichesAtivos` ~393-425; um bloco de CSS no `<style>`)

**Interfaces:**
- Consumes: payload socket `chamar-senha` com `guiche` + `observacao` (Task 4); `formatGuiche`.
- Produces: a grade "Atendendo Agora" mostra `formatGuiche(guiche)` (corrige rótulo de sala) e a observação como sub-linha; chamada de guichê não mostra observação.

- [ ] **Step 1: dashboard — enviar `observacao` no `chamarProxima`**

Em `frontend/dashboard.html`, dentro de `chamarProxima` (~647-650), logo após calcular `guiche`, adicionar a observação:

```js
    const guiche = guicheTipo === 'sala'
      ? (document.getElementById('sala-nome').value.trim() || 'Sala')
      : document.getElementById('guiche-id').value;
    const observacao = guicheTipo === 'sala'
      ? document.getElementById('sala-obs').value.trim()
      : '';
```

E no corpo do POST (~669-673), incluir `observacao`:

```js
          body: JSON.stringify({
            operadorId: currentUser.id,
            guiche: guicheTipo === 'sala' ? guiche : parseInt(guiche),
            atendimentosIds: selectedIds,
            observacao: observacao
          })
```

- [ ] **Step 2: dashboard — enviar `observacao` no `repetirChamado`**

Em `frontend/dashboard.html`, em `repetirChamado` (~695-702), trocar o início por:

```js
    async function repetirChamado() {
      if (!currentTicket) return;
      const tipo = localStorage.getItem('guiche_tipo') || 'guiche';
      const observacao = tipo === 'sala'
        ? (document.getElementById('sala-obs').value.trim())
        : '';
      try {
        const response = await Auth.apiFetch('/api/senhas/chamar-novamente', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticketId: currentTicket.id, observacao: observacao })
        });
```

(O resto da função — `const data = await response.json();` em diante — permanece igual.)

- [ ] **Step 3: painel — manter um mapa de observação por guichê**

Em `frontend/painel.html`, junto das declarações de estado (~389-390, onde estão `let _pausados = []; let _ativos = [];`), adicionar:

```js
    let _obsByGuiche = {};   // String(guiche) -> observação da chamada atual
```

No handler `socket.on('chamar-senha', (ticket) => { ... })` (~472), logo no início do callback (antes do `fetch`), adicionar:

```js
      if (ticket && ticket.guiche !== undefined && ticket.guiche !== null) {
        _obsByGuiche[String(ticket.guiche)] = ticket.observacao || '';
      }
```

- [ ] **Step 4: painel — renderizar rótulo correto + observação na grade**

Em `frontend/painel.html`, dentro de `renderGuichesAtivos` (~412-422), trocar o trecho que monta o `deskEl` e adiciona os filhos por:

```js
        const deskEl = document.createElement('div');
        deskEl.className = 'gc-desk';
        deskEl.textContent = formatGuiche(g.guiche);

        const serviceEl = document.createElement('div');
        serviceEl.className = 'gc-service';
        serviceEl.textContent = (g.servico_nome || '').replace(/\s+(GERAL|PREFERENCIAL)$/i, '');

        card.appendChild(ticketEl);
        card.appendChild(deskEl);

        const obs = _obsByGuiche[String(g.guiche)];
        if (obs) {
          const obsEl = document.createElement('div');
          obsEl.className = 'gc-obs';
          obsEl.textContent = obs;
          card.appendChild(obsEl);
        }

        card.appendChild(serviceEl);
        grid.appendChild(card);
```

> Observação: `formatGuiche` já existe e devolve "Guichê N" para numérico e o texto cru (nome da sala) para não-numérico.

- [ ] **Step 5: painel — CSS da sub-linha de observação**

Em `frontend/painel.html`, dentro do `<style>` (perto das regras de `.guiche-card`/`.gc-desk`, antes de `</style>` ~299), adicionar:

```css
    .gc-obs {
      font-size: 1rem;
      color: var(--t2);
      margin-top: 4px;
      font-style: italic;
    }
```

- [ ] **Step 6: Verificação manual**

1. Subir o servidor; abrir `painel.html` (dar um clique p/ liberar áudio em navegador comum).
2. No dashboard, escolher **Sala**, preencher Nome ("SALA Protocolo") e Observação ("3ª sala à direita"), e chamar uma senha.
3. No painel, confirmar na grade "Atendendo Agora": senha, **"SALA Protocolo"** (sem "Guichê"), e a observação "3ª sala à direita" como sub-linha. Áudio anuncia "…sala" (sem número, sem "guichê").
4. Clicar **Repetir**: a observação continua aparecendo; áudio repete "…sala".
5. Trocar para **Guichê**, chamar outra senha: card mostra "Guichê N" sem observação; áudio anuncia "…guichê N".
6. Console sem erros.

- [ ] **Step 7: Rodar a suíte (garantir que backend não regrediu)**

Run: `npm test`
Expected: tudo verde.

- [ ] **Step 8: Commit**

```bash
git add frontend/dashboard.html frontend/painel.html
git commit -m "feat(painel): sala mostra nome + observacao na grade; dashboard envia observacao

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Notas de fechamento

- **Item #1 já era um bug determinístico** (crash no `updateUI`), não um problema de ambiente — corrigido na Task 1.
- **Sem migração de banco:** a observação é efêmera (mapa em memória no painel + payload do socket). Some ao recarregar o painel e reaparece na próxima chamada — comportamento aceito no design.
- **Detecção de sala** é por `guiche` não-numérico, reaproveitada no áudio (`buildSequence`) e na tela (`formatGuiche`). Salas com nome puramente numérico cairiam no caminho de guichê — caso de borda aceito (nomes reais são tipo "SALA Protocolo").
- Verificação ponta-a-ponta: seguir os checklists manuais das Tasks 1, 2 e 5 com o servidor rodando.
