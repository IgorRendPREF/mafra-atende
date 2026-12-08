# painel.html: hero "Última Chamada" + observação no destaque — Design

**Data:** 2026-06-25

## Contexto

O `painel.html` (TV pública) hoje mostra no meio principal (lado direito) a grade **"Atendendo Agora"** com todos os guichês ativos. O usuário quer reformular: o meio principal deve mostrar **somente a última chamada** (uma só, grande), e a **observação** da sala (configurada no console do atendente) deve aparecer junto dessa chamada — hoje ela só era renderizada dentro do card da grade (e de forma frágil, via um mapa em memória), então "não aparece" onde o usuário espera.

Stack: HTML/JS vanilla servido por Express (porta 8059), socket.io. Sem build. Sem banco novo.

## Layout alvo (lado direito — `ticket-side`)

De cima para baixo:

1. **Última Chamada (hero)** — uma única chamada, grande. Reaproveita o CSS já existente no arquivo (`.current-call`, `.current-ticket`, `.current-desk`, hoje órfão). Conteúdo:
   - **nome do serviço** como subtítulo (ex.: "TRIBUTAÇÃO", sem os sufixos GERAL/PREFERENCIAL);
   - **senha** grande (ex.: "TG027"), colorida conforme `servico_cor`;
   - **guichê/sala** via `formatGuiche(guiche)` ("Guichê 3" para numérico; o nome da sala, ex.: "SALA Protocolo", para texto);
   - **observação** como sub-linha, **somente quando houver** (ex.: "3ª sala à direita").
   - **Estado vazio** (nenhuma chamada ainda / carga inicial sem histórico): mostra o **logo do Mafra Atende** (reusa `logo.png`), sem "----".
2. **Faixa de estatísticas** — mantida como está (Em fila / Atendidos hoje / Espera média).
3. **Chamadas Anteriores** — mantida como está (grade já corrigida; mostra as chamadas anteriores).

O **lado do vídeo** (esquerda) e o **marquee** (rodapé) ficam inalterados.

## Fluxo de dados

- **Evento socket `chamar-senha`** preenche o hero **direto do payload**, que já carrega `identificador`, `guiche`, `servico_nome`, `servico_cor` e **`observacao`**. É isso que faz a observação aparecer de forma confiável (sem mapa intermediário).
- **Carga inicial**: o hero é semeado de `/api/senhas/ultimas` `data[0]` (senha + serviço + guichê; **sem** observação, pois ela é efêmera e não é persistida). Se não houver nenhuma chamada (`data` vazio), mostra o estado vazio (logo).
- **Chamadas Anteriores** continua usando `data.slice(1, 5)` (as chamadas anteriores à mais recente).
- O **flash** de nova chamada (hoje no card do guichê) passa a piscar o **hero**.

## Remoções (a grade "Atendendo Agora" sai)

- HTML: o bloco `active-guiches-section`/`active-guiches-grid` (substituído pelo hero).
- JS: a função `renderGuichesAtivos`, o mapa `_obsByGuiche`, as variáveis `_ativos`/`_pausados`, e as assinaturas de socket/fetch que só alimentavam a grade: `guiches-ativos` (fetch + `socket.on('guiches-ativos')`) e `socket.on('guiche-status')`.
- Consequência aceita: o painel deixa de exibir "quais guichês estão ativos" e a indicação de guichê pausado. O recurso de pausa no backend continua existindo; apenas não é mais mostrado no painel.
- **Mantém**: faixa de estatísticas (`/api/stats/hoje` + `socket.on('stats-atualizadas')`), marquee/vídeo (`config-atualizada`), e o anúncio por áudio (`triggerAlert`).

## Elementos do hero (IDs sugeridos)

- `#hero-empty` — logo, visível só no estado vazio.
- `#hero-content` — contêiner dos dados, oculto no estado vazio.
- `#hero-service` (nome do serviço), `#hero-senha` (`.current-ticket`), `#hero-desk` (`.current-desk`), `#hero-obs` (observação, oculto quando vazio).

Uma função única `renderHero(call)` recebe `{ identificador, guiche, servico_nome, servico_cor, observacao }`:
- `call` ausente/sem senha → mostra `#hero-empty`, oculta `#hero-content`.
- caso contrário → preenche os campos, aplica a cor, mostra `observacao` só se truthy, e dá o flash.
Chamada tanto pelo `chamar-senha` (payload, com observação) quanto pela carga inicial (`data[0]`, sem observação).

## Restrições

- Trabalhar em `master`; commits em pt-BR terminando com `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- Sem migração/coluna de banco. Mudança só em `frontend/painel.html`.
- Não quebrar `npm test` (mudança é só de front; a suíte de backend deve seguir verde).
- Texto vindo do operador (observação, nome da sala) é renderizado via `textContent`/`escHtml` (sem `innerHTML` cru) — sem XSS.
- Pré-requisito de runtime: o backend precisa estar rodando com o passthrough de `observacao` (já implementado/commitado) para a observação chegar no payload; reiniciar o servidor se necessário.

## Verificação (manual — sem teste de DOM automatizado)

1. Subir o servidor; abrir `painel.html`. Sem chamadas: o hero mostra o logo (sem "----").
2. Chamar uma senha de **guichê**: hero mostra serviço + senha + "Guichê N", sem observação; áudio "…guichê N".
3. Chamar uma senha de **sala** com observação: hero mostra serviço + senha + nome da sala + a observação; áudio "…sala". A grade de múltiplos guichês não existe mais.
4. **Repetir**: o hero re-exibe a mesma chamada com a observação.
5. Após várias chamadas: "Chamadas Anteriores" mostra as anteriores; recarregar a página mostra a última chamada no hero (sem observação) e o histórico.
6. Console sem erros (sem referências a `renderGuichesAtivos`/`_obsByGuiche`/`guiches-ativos`).
