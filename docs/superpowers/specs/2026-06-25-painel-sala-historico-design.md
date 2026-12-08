# Painel: Sala no áudio/tela, totem sem histórico, e diagnóstico das "Chamadas Anteriores" — Design

**Data:** 2026-06-25

## Contexto

Três ajustes no painel de senhas, descobertos durante a verificação da feature de áudio WAV:

1. **`painel.html` — "Chamadas Anteriores" aparece sempre vazia (`----`)**, mesmo após várias chamadas.
2. **`totem.html` — não deve mais exibir "Últimas chamadas".**
3. **Modo SALA** (no Console Guichê / `dashboard.html`): quando o atendente escolhe *Sala* em vez de *Guichê*, isso deve refletir no áudio (anuncia apenas "sala") e a **observação** da sala deve aparecer no painel junto da senha.

Stack: Node 20, Express 5, sqlite3, socket.io, HTML/JS vanilla, `node --test` + supertest. Áudio por WAV concatenado via Web Audio API (`frontend/audio-sequence.js` puro + `frontend/audio-player.js`).

## Item 1 — Diagnóstico das "Chamadas Anteriores"

**Sintoma:** os 4 cards do bloco "Chamadas Anteriores" em `painel.html` ficam sempre em `----`.

**Causa-raiz (encontrada durante o planejamento):** a função `updateUI(active, history)` começa com um bloco `if (active) { document.getElementById('current-ticket').textContent = ... }`. Os elementos `current-ticket`/`current-desk` **não existem mais** no HTML — o "chamado atual" foi substituído pela grade "Atendendo Agora" (`active-guiches-grid`/`renderGuichesAtivos`). Como `active` (= `data[0]`) é verdadeiro, a linha 514 faz `null.textContent = ...` → **TypeError** → a função aborta **antes** do loop que popula o `history-grid`. Resultado: os cards nunca são preenchidos.

Confirmado: `GET /api/senhas/ultimas` retorna as linhas corretamente (reproduzido: 3 chamadas → 3 linhas). O problema é puramente o crash no `updateUI`.

**Correção:** remover o bloco morto `if (active) {...}` do `updateUI` (escreve em elementos inexistentes). O `updateUI` passa a renderizar **apenas** o histórico (`history-grid`). O chamado atual já é exibido pela grade "Atendendo Agora". Assinatura simplificada para `updateUI(history)`; os 2 call sites passam `data.slice(1, 5)`.

**Verificação:** manual — abrir o painel, fazer ≥2 chamadas e confirmar que "Chamadas Anteriores" mostra as senhas anteriores (e não fica em `----`); sem erro no console.

## Item 2 — Remover "Últimas chamadas" do totem

**Arquivo:** `frontend/totem.html`.

**Remover:**
- Bloco HTML `<div class="totem-history-strip" id="totem-history">…</div>` (o rótulo "Últimas chamadas" + `#totem-history-chips`).
- CSS associado: `.totem-history-strip`, `.totem-history-label`, `.totem-history-chips`, `.history-chip`, `.history-chip .chip-desk`, `.history-chip--new`.
- Funções `renderHistoryChips(...)` e `loadTotemHistorico()`.
- A chamada `loadTotemHistorico()` no `DOMContentLoaded`.
- Qualquer listener socket que atualize o histórico do totem (se existir).

**Sem alteração de backend.** `/api/senhas/ultimas` continua existindo (o painel ainda usa).

**Verificação:** abrir `totem.html` e confirmar que não há mais a faixa de "Últimas chamadas"; os botões de serviço seguem funcionando; nenhum erro no console.

## Item 3 — Sala no áudio e na tela

### Modelo de dados (sem nova coluna)

- Guichê é sempre **numérico**; sala é **texto livre** (ex.: "SALA Protocolo"). Logo, **`guiche` não-numérico ⇒ sala**.
- O *nome* da sala já chega ao painel hoje: o dashboard envia o nome da sala no campo `guiche`, e `formatGuiche()` exibe valores não-numéricos como estão.
- O que falta: (a) o áudio tratar sala; (b) a **observação** da sala chegar ao painel.

### Áudio (em `frontend/audio-sequence.js`, função pura `buildSequence`)

Detecção: `isSala(guiche)` = valor presente, não-vazio e não-numérico.

Mudanças nos tokens:
- **`{guiche}`**: numérico → soletra o número (comportamento atual); **sala → emite `["sala"]`** (toca `sala.wav`); vazio → `[]`.
- **Token literal `"guiche"`**: **pulado quando `isSala`** (para não anunciar "guichê" antes de "sala").

Efeito com o template padrão `["dingdong","{sigla}","{numero}","guiche","{guiche}"]`:
- Guichê 7 → `dingdong, t, g, …, guiche, 7` → "…guichê sete".
- Sala "SALA Protocolo" → `dingdong, t, g, …, sala` → "…sala".

Sem migração de template; retrocompatível. Testável em `node:test` (entrada/saída puras).

### Observação na tela

O "chamado atual" no painel é a grade **"Atendendo Agora"** (`renderGuichesAtivos`), alimentada por `/api/senhas/guiches-ativos` (não carrega a observação, que é efêmera). Então:

- Adicionar `observacao` ao payload da chamada. Origem: `sala-obs` (já no `localStorage` do dashboard).
- Enviar `observacao` tanto em **`/api/senhas/chamar-proxima`** quanto em **`/api/senhas/chamar-novamente`** (assim sobrevive ao "Repetir" sem coluna nova no banco — o navegador do operador sempre tem o valor).
- Backend: repassar `observacao` no objeto `resultTicket` emitido em `chamar-senha` (ambos os fluxos). Guichê envia `observacao` vazia/ausente.
- `painel.html`:
  - Manter um mapa em memória `_obsByGuiche[guiche] = observacao`, atualizado a cada evento `chamar-senha` (o payload tem `guiche` + `observacao`). Chamada de guichê manda `observacao` vazia → limpa a entrada.
  - Corrigir `renderGuichesAtivos`: o rótulo do "desk" usa hoje `'Guichê ' + g.guiche` fixo, que para sala vira "Guichê SALA Protocolo". Trocar por `formatGuiche(g.guiche)` (numérico → "Guichê N"; texto → o nome da sala como está).
  - No card da grade, exibir a observação como **sub-linha menor** abaixo do guichê/sala, lida de `_obsByGuiche[g.guiche]`. Só aparece quando há observação.

### Escopo do display

- A observação é **apenas da chamada atual** (não entra em "Chamadas Anteriores" / `/api/senhas/ultimas`). Aceito.
- O mapa `_obsByGuiche` é em memória (perde-se ao recarregar o painel; reaparece na próxima chamada). Sem persistência em banco — aceito.
- O *nome* da sala continua aparecendo no histórico via `formatGuiche` (já persistido em `chamado_guiche`).

### Verificação

- **Áudio (automatizado):** testes em `audio-sequence.test.js` — `{guiche}` sala → `["sala"]`; literal `guiche` pulado em sala; guichê numérico inalterado.
- **Display (manual):** chamar por sala com observação e confirmar no painel a senha + nome da sala + observação; "Repetir" mantém a observação; chamada por guichê não mostra observação e anuncia "guichê N".

## Restrições gerais

- Trabalhar em `master`, commits frequentes em pt-BR terminando com `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- Migrações de banco: não são necessárias neste design.
- Não quebrar a suíte existente (`npm test`).
