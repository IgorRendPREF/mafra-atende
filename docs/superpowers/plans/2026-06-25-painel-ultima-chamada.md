# painel.html: hero "Última Chamada" + observação — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Substituir a grade "Atendendo Agora" do `painel.html` por um destaque único da última chamada (serviço + senha + guichê/sala + observação), corrigindo de vez a exibição da observação.

**Architecture:** Mudança em um arquivo (`frontend/painel.html`). O destaque (hero) é preenchido por uma função `renderHero(call)` chamada tanto pelo evento socket `chamar-senha` (payload que já traz `observacao`) quanto pela carga inicial (`/api/senhas/ultimas` `data[0]`, sem observação). A grade multi-guichê e tudo que só a alimentava são removidos. Reaproveita o CSS órfão `.current-call`/`.current-ticket`/`.current-desk` que já existe no arquivo.

**Tech Stack:** HTML/JS vanilla, socket.io (cliente), servido por Express. Sem build, sem teste de DOM automatizado.

## Global Constraints

- Trabalhar em `master`. Commit em pt-BR terminando com `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- Mudança só em `frontend/painel.html`. Sem banco, sem backend.
- Não quebrar `npm test` (suíte de backend deve seguir verde).
- Texto do operador (observação, nome da sala) renderizado via `textContent` (sem `innerHTML` cru).
- Detecção sala vs guichê continua via `formatGuiche` (numérico → "Guichê N"; texto → o valor cru).
- Pré-requisito de runtime: backend rodando com o passthrough de `observacao` (já commitado) para a observação chegar no payload.

---

### Task 1: Substituir a grade por hero da última chamada

**Files:**
- Modify: `frontend/painel.html` (HTML do `ticket-side` ~324-332; CSS antes de `</style>`; estado JS ~396-398; `renderGuichesAtivos` ~400-441; `socket.on('chamar-senha')` ~487-506; `socket.on('guiches-ativos')` ~509-511 e `socket.on('guiche-status')` ~515-517; `DOMContentLoaded` ~452-507; `triggerAlert` flash ~611-620)

**Interfaces:**
- Consumes: evento socket `chamar-senha` com `{ identificador, guiche, servico_nome, servico_cor, observacao, sigla, numero, audio_sequencia }`; `GET /api/senhas/ultimas` (array desc, cada item com `identificador, guiche, servico_nome, servico_cor`); função existente `formatGuiche(val)`.
- Produces: função `renderHero(call)` onde `call` = `{ identificador, guiche, servico_nome, servico_cor, observacao }` (ou `null`/sem `identificador` para estado vazio).

- [ ] **Step 1: Substituir o bloco HTML da grade pelo hero**

Em `frontend/painel.html`, trocar o bloco (~323-332):

```html
      <!-- Active Guichês Grid -->
      <div class="active-guiches-section" id="call-box">
        <div class="section-title-sm">Atendendo Agora</div>
        <div class="active-guiches-grid" id="active-guiches-grid">
          <div class="guiche-card guiche-card--empty">
            <div class="gc-ticket">----</div>
            <div class="gc-desk">--</div>
          </div>
        </div>
      </div>
```

por:

```html
      <!-- Última Chamada (destaque) -->
      <div class="current-call" id="hero-call">
        <div class="hero-empty" id="hero-empty">
          <img src="logo.png" alt="Mafra Atende" style="height: 150px; opacity: 0.55;">
        </div>
        <div class="hero-content" id="hero-content" style="display: none;">
          <div class="title" id="hero-service">--</div>
          <div class="current-ticket" id="hero-senha">----</div>
          <div class="current-desk" id="hero-desk">--</div>
          <div class="hero-obs" id="hero-obs" style="display: none;"></div>
        </div>
      </div>
```

- [ ] **Step 2: Adicionar o CSS do hero**

Em `frontend/painel.html`, dentro do `<style>`, logo após a regra `.current-desk span { ... }` (~93-95), adicionar:

```css
    .hero-obs {
      font-size: 2rem;
      color: var(--t2);
      margin-top: 18px;
      font-style: italic;
      max-width: 90%;
    }
    .hero-empty {
      display: flex;
      align-items: center;
      justify-content: center;
    }
```

> O hero usa as classes já existentes `.current-call` (flex: 3), `.current-call .title`, `.current-ticket`, `.current-desk`, então ocupa o mesmo espaço que a grade ocupava. O CSS antigo da grade (`.active-guiches-*`, `.guiche-card*`) fica sem uso, mas é inerte — não remover neste plano para manter o diff focado.

- [ ] **Step 3: Remover as variáveis de estado da grade**

Em `frontend/painel.html` (~396-398), remover as três linhas:

```js
    let _pausados = [];
    let _ativos   = [];
    let _obsByGuiche = {};   // String(guiche) -> observação da chamada atual
```

> Essas variáveis só eram usadas por `renderGuichesAtivos` e pelos handlers removidos nos próximos steps.

- [ ] **Step 4: Remover a função `renderGuichesAtivos`**

Em `frontend/painel.html`, remover a função inteira `function renderGuichesAtivos(ativos, pausados) { ... }` (~400-441, do `function renderGuichesAtivos` até o `}` que a fecha, imediatamente antes de `function updateStats`).

- [ ] **Step 5: Adicionar a função `renderHero`**

Em `frontend/painel.html`, no lugar onde estava `renderGuichesAtivos` (antes de `function updateStats`), inserir:

```js
    // Preenche o destaque da última chamada. call: { identificador, guiche,
    // servico_nome, servico_cor, observacao } ou null/sem identificador = vazio.
    function renderHero(call) {
      const empty = document.getElementById('hero-empty');
      const content = document.getElementById('hero-content');
      if (!call || !call.identificador) {
        empty.style.display = '';
        content.style.display = 'none';
        return;
      }
      empty.style.display = 'none';
      content.style.display = '';

      document.getElementById('hero-service').textContent =
        (call.servico_nome || '').replace(/\s+(GERAL|PREFERENCIAL)\s*$/i, '').trim();

      const senhaEl = document.getElementById('hero-senha');
      senhaEl.textContent = call.identificador;
      senhaEl.style.color = call.servico_cor === 'vermelho' ? 'var(--accent)' : 'var(--accent-strong)';

      document.getElementById('hero-desk').textContent = formatGuiche(call.guiche);

      const obsEl = document.getElementById('hero-obs');
      if (call.observacao) {
        obsEl.textContent = call.observacao;
        obsEl.style.display = '';
      } else {
        obsEl.textContent = '';
        obsEl.style.display = 'none';
      }
    }
```

- [ ] **Step 6: Apontar o flash de nova chamada para o hero**

Em `frontend/painel.html`, na função `triggerAlert` (~611-620), trocar o bloco "Flash do card do guichê":

```js
      // 1. Flash do card do guichê
      if (ticket.guiche) {
        document.querySelectorAll('.guiche-card').forEach(card => {
          const deskEl = card.querySelector('.gc-desk');
          if (deskEl && deskEl.textContent.includes(String(ticket.guiche))) {
            card.classList.add('flash-highlight');
            setTimeout(() => card.classList.remove('flash-highlight'), 1600);
          }
        });
      }
```

por:

```js
      // 1. Flash do destaque da última chamada
      const hero = document.getElementById('hero-call');
      if (hero) {
        hero.classList.remove('flash-highlight');
        void hero.offsetWidth;            // reinicia a animação
        hero.classList.add('flash-highlight');
        setTimeout(() => hero.classList.remove('flash-highlight'), 1600);
      }
```

> `.flash-highlight` já existe (animação `flashScreen`) e é genérica — funciona no hero.

- [ ] **Step 7: Atualizar o handler `socket.on('chamar-senha')`**

Em `frontend/painel.html` (~487-506), trocar o handler inteiro:

```js
    socket.on('chamar-senha', (ticket) => {
      if (ticket && ticket.guiche !== undefined && ticket.guiche !== null) {
        _obsByGuiche[String(ticket.guiche)] = ticket.observacao || '';
      }

      // Anúncio por áudio usa o payload do socket (tem sigla/numero/guiche/audio_sequencia)
      triggerAlert(ticket);

      // Atualização visual usa a lista mais recente do backend
      fetch('/api/senhas/ultimas')
        .then(res => res.json())
        .then(data => {
          updateUI(Array.isArray(data) ? data.slice(1, 5) : []);
        });

      // Refresh guichês grid
      fetch('/api/senhas/guiches-ativos')
        .then(r => r.json())
        .then(data => { _ativos = data; renderGuichesAtivos(_ativos, _pausados); })
        .catch(() => {});
    });
```

por:

```js
    socket.on('chamar-senha', (ticket) => {
      // Destaque da última chamada: vem direto do payload (tem observacao)
      renderHero(ticket);

      // Anúncio por áudio (payload tem sigla/numero/guiche/audio_sequencia)
      triggerAlert(ticket);

      // Histórico ("Chamadas Anteriores") usa a lista mais recente do backend
      fetch('/api/senhas/ultimas')
        .then(res => res.json())
        .then(data => {
          updateUI(Array.isArray(data) ? data.slice(1, 5) : []);
        });
    });
```

- [ ] **Step 8: Remover os handlers socket da grade**

Em `frontend/painel.html`, remover o handler `socket.on('guiches-ativos', ...)` (~509-511) e o handler `socket.on('guiche-status', ...)` (~515-517). **Manter** `socket.on('stats-atualizadas', updateStats);` e `socket.on('config-atualizada', ...)`.

Depois da remoção, esse trecho deve ficar:

```js
    socket.on('stats-atualizadas', updateStats);

    socket.on('config-atualizada', (config) => {
      updateConfig(config);
    });
```

- [ ] **Step 9: Atualizar o `DOMContentLoaded`**

Em `frontend/painel.html`, no `DOMContentLoaded` (~452-507):

(a) trocar o bloco do `ultimas` para também semear o hero:

```js
      fetch('/api/senhas/ultimas')
        .then(res => res.json())
        .then(data => {
          updateUI(Array.isArray(data) ? data.slice(1, 5) : []);
        });
```

por:

```js
      fetch('/api/senhas/ultimas')
        .then(res => res.json())
        .then(data => {
          const arr = Array.isArray(data) ? data : [];
          renderHero(arr[0] || null);     // última chamada (sem observação na carga)
          updateUI(arr.slice(1, 5));
        });
```

(b) remover o bloco "Load active guichês":

```js
      // Load active guichês
      fetch('/api/senhas/guiches-ativos')
        .then(r => r.json())
        .then(data => { _ativos = data; renderGuichesAtivos(_ativos, _pausados); })
        .catch(() => {});
```

(c) remover o bloco "Load pause status":

```js
      // Load pause status
      fetch('/api/guiche/status')
        .then(r => r.json())
        .then(data => { _pausados = data; renderGuichesAtivos(_ativos, _pausados); })
        .catch(() => {});
```

> **Manter** os fetches de `/api/config` e `/api/stats/hoje`.

- [ ] **Step 10: Verificar sintaxe e ausência de referências mortas**

Confirmar que o script inline ainda parseia e que não restou referência às coisas removidas:

```bash
node -e 'const fs=require("fs"),vm=require("vm");const h=fs.readFileSync("frontend/painel.html","utf8");const re=/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;let m,i=0,bad=0;while((m=re.exec(h))){i++;try{new vm.Script(m[1])}catch(e){bad++;console.log("block",i,"ERR",e.message)}}console.log("blocks",i,"errors",bad)'
```
Expected: `blocks 1 errors 0`

```bash
grep -nE "renderGuichesAtivos|_obsByGuiche|_ativos|_pausados|guiches-ativos|guiche-status" frontend/painel.html || echo "NO DEAD REFS"
```
Expected: `NO DEAD REFS` (nenhuma ocorrência em JS; ok se aparecer só em CSS/coment. inerte — se aparecer alguma chamada JS, corrigir).

Run: `npm test`
Expected: suíte de backend verde (sem regressão).

- [ ] **Step 11: Verificação manual no navegador**

1. Subir o servidor (`node backend/index.js`), abrir `http://localhost:8059/painel.html`. Sem chamadas: o hero mostra o **logo** (sem "----").
2. Chamar uma senha de **guichê**: hero mostra **serviço + senha + "Guichê N"**, sem observação; áudio "…guichê N". A grade multi-guichê não existe mais.
3. Chamar uma senha de **sala** com observação: hero mostra **serviço + senha + nome da sala + observação**; flash no destaque; áudio "…sala".
4. **Repetir**: o hero re-exibe a mesma chamada com a observação.
5. Após 2+ chamadas: "Chamadas Anteriores" mostra as anteriores. Recarregar a página: hero mostra a última chamada (sem observação) e o histórico aparece.
6. Console sem erros.

- [ ] **Step 12: Commit**

```bash
git add frontend/painel.html
git commit -m "feat(painel): meio principal vira destaque da ultima chamada com observacao

Substitui a grade 'Atendendo Agora' por um hero unico (servico + senha +
guiche/sala + observacao), preenchido direto do payload de chamar-senha.
Remove renderGuichesAtivos, o mapa _obsByGuiche e os sockets/fetches da grade.

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Notas de fechamento

- O CSS da grade (`.active-guiches-*`, `.guiche-card*`, `.gc-*`) fica órfão mas inerte — fora do escopo deste plano remover; pode ser limpo depois.
- O painel deixa de exibir "quais guichês estão ativos" e guichê pausado — decisão aceita no design (o recurso de pausa continua no backend).
- A observação é efêmera: aparece em chamadas ao vivo (payload) e some ao recarregar a página (não é persistida). Aceito.
- Verificação é manual (não há teste de DOM); a suíte de backend só garante ausência de regressão.
