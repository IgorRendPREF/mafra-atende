# Sala por número (sala0N.wav) + verificação da observação — Design

**Data:** 2026-06-25

## Contexto

Mudança no modo **Sala** do Console Guichê (`dashboard.html`): em vez de um nome livre, o atendente informa o **número** da sala (1–3). O painel mostra "Sala N" e o áudio toca o clipe dedicado `sala0N.wav` (existem `sala01/02/03.wav` — suficiente). Além disso, o campo **Observação** continua aparecendo no painel junto da chamada.

Segundo ponto: a observação "não está aparecendo no painel TV". A investigação (abaixo) concluiu que o **código está correto de ponta a ponta**; a causa provável é operacional (backend não reiniciado). Esta mudança re-toca o mesmo caminho e a verificação inclui reiniciar o backend para provar que a observação aparece.

Stack: HTML/JS vanilla servido por Express (`node backend/index.js`, porta 8059), socket.io. `audio-sequence.js` é módulo puro testado com `node:test`.

## Investigação da observação

Cadeia atual (verificada no código):
- `dashboard.html` `chamarProxima` (modo sala): lê `sala-obs` e envia `observacao` no corpo do POST.
- `backend/routes/senhas.js`: `chamar-proxima` (l.215) e `chamar-novamente` (l.326) leem `observacao` e a incluem no `resultTicket` emitido como `chamar-senha` (coberto por `observacao.test.js`).
- `painel.html` `renderHero(call)`: mostra `call.observacao` quando truthy.

Como o painel renderiza a **senha** (logo `renderHero` roda) mas não a observação, o payload recebido teve `observacao` vazia. Causas operacionais (não bug de código):
1. **Backend não reiniciado** após o passthrough de `observacao` — `node backend/index.js` precisa ser reiniciado para o `senhas.js` novo valer (HTML atualiza no reload; Node não). **Suspeito principal.**
2. Chamada feita em modo **Guichê** ou com o campo de observação vazio (`observacao` = `''` por design).

**Ação:** sem mudança de código para a observação. A verificação desta entrega reinicia `node backend/index.js` e confirma a observação ponta-a-ponta.

## Design da sala por número

Decisão central: **não** introduzir flag `tipo` nem coluna de banco. O dashboard grava a sala como o **rótulo de texto "Sala N"** no campo `guiche` (hoje esse campo já guarda texto livre da sala). Isso resolve tudo reaproveitando o que existe:

### Exibição (sem mudança)
`formatGuiche(val)` já mostra valores **não-numéricos** como estão. Logo `"Sala 3"` aparece como **"Sala 3"** no hero, em "Chamadas Anteriores" e no reload — sem ambiguidade com o guichê "3", sem migração.

### Áudio (`frontend/audio-sequence.js`, `buildSequence`)
O ramo de sala (guichê não-numérico) passa a **extrair o número** do rótulo e emitir o clipe dedicado:
- `"Sala 3"` → extrai `3` → emite `['sala03']` (zero-pad 2 dígitos: `sala01/02/03`), para número 1–3.
- Sem dígito ou número fora de 1–3 → fallback para `['sala']` (clipe genérico) — cobre dados legados como "SALA Protocolo".
- O token literal `'guiche'` continua sendo **pulado** em chamada de sala (já implementado), então a sequência da sala não anuncia "guichê".

Efeito no template padrão `["dingdong","{sigla}","{numero}","guiche","{guiche}"]` para a Sala 3: `["dingdong", <sigla>, <numero>, "sala03"]` → toca "…sala três". (Os clipes `sala0N.wav` já contêm a palavra "sala", então não há `sala.wav` extra.)

### Dashboard (`frontend/dashboard.html`)
No modo Sala (`#modo-sala`):
- Substituir o campo de **nome livre** (`#sala-nome`) por um **seletor de número 1–3** (`<select>` com opções 1, 2, 3) — limita de fato aos áudios existentes.
- Manter o campo **Observação** (`#sala-obs`).
- `chamarProxima` (modo sala): `guiche = "Sala " + numeroSelecionado`; envia `observacao` como hoje.
- `repetirChamado`: continua enviando `observacao` (o `guiche` no repeat vem do `chamado_guiche` gravado = "Sala N").
- `saveGuicheConfig`/init: persistir/restaurar `sala_numero` (no lugar de `sala_nome`) e `sala_obs` no `localStorage`.

### Backend
Sem mudança. `chamar-proxima` grava `chamado_guiche = String(guiche)` = "Sala 3" e repassa `observacao` (já feito). `chamar-novamente` reconstrói `guiche` de `chamado_guiche`.

## Restrições

- Trabalhar em `master`; commits pt-BR terminando com `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- Sem migração/coluna de banco. Sem flag `tipo`.
- Não quebrar `npm test`. Testes novos de `buildSequence` seguem `node:test` + `assert`.
- Texto do operador exibido via `textContent`.
- Áudio: clipes `sala01.wav`, `sala02.wav`, `sala03.wav` (zero-pad 2 dígitos). Números fora de 1–3 → fallback `sala.wav`.
- Rótulo exibido: **"Sala 3"** (capitalizado).

## Verificação

**Automatizada (`frontend/audio-sequence.test.js`):**
- `buildSequence(['{guiche}'], { guiche: 'Sala 1' })` → `['sala01']`.
- `... 'Sala 3'` → `['sala03']`.
- Template padrão com `guiche: 'Sala 2'`, sigla 'TG', numero 5 → `['dingdong','t','g','5','sala02']`.
- `guiche: 'SALA Protocolo'` (sem dígito) → `['sala']` (fallback; teste existente segue válido).
- Guichê numérico (`guiche: 2`) inalterado → `[...,'guiche','2']`.

**Manual (com `node backend/index.js` reiniciado):**
1. Reiniciar o backend; abrir `painel.html` e o dashboard.
2. Modo **Sala**: escolher número 3 + observação "3ª sala à direita"; chamar. Painel: hero mostra serviço + senha + **"Sala 3"** + **observação**; áudio toca `sala03.wav` ("sala três"), sem "guichê". → confirma a observação e a sala por número.
3. **Repetir**: hero/áudio repetem com a observação.
4. Modo **Guichê** (número 5): hero mostra "Guichê 5", sem observação; áudio "…guichê cinco".
5. Console sem erros.
