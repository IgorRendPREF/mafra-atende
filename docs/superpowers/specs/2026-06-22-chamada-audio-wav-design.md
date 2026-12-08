# Chamada por áudio WAV concatenado, configurável por serviço

**Data:** 2026-06-22
**Motor escolhido:** WAV concatenado (arquivos da pasta `wave/`), 100% offline.

## Problema / objetivo

O painel (`painel.html`) anuncia hoje as chamadas com um chime sintetizado
(Web Audio API) + voz do navegador (Web Speech API / TTS). A voz depende do que
está instalado no SO da máquina da TV — inconsistente, robótica e às vezes sem
voz pt-BR.

O projeto já possui 251 gravações profissionais em `wave/` (dígitos, dezenas,
centenas, letras, conectores, palavras de posição e de serviços). Queremos
reproduzir a chamada **concatenando esses `.wav`** numa sequência configurável,
fiel ao painel antigo, e oferecer **configuração por serviço** na tela de Config.

## Decisões aprovadas

- **Motor:** WAV concatenado. O **TTS do navegador é removido** (substituído).
- **Sequência padrão:** `dingdong → sigla → número → guichê → nº do guichê`
  (sem a palavra "senha").
- **Customização:** template global + override opcional por serviço, baseado em
  **tokens**.
- **Armazenamento:** nova coluna `audio_sequencia TEXT` em `atendimento`
  (override por serviço) e nova chave `audio_sequencia` em `configuracao`
  (template global). O campo `som` existente fica como **legado/sem uso** no
  painel WAV.

## 1. Modelo de tokens

Uma chamada é uma **lista ordenada de tokens** (JSON array de strings). Cada
token expande para zero ou mais nomes de arquivo `.wav` (sem caminho, sem `.wav`
no token):

| Token         | Expande para                                                        |
|---------------|---------------------------------------------------------------------|
| `{sigla}`     | soletra a sigla do ticket: `"TG"` → `t.wav`, `g.wav`                |
| `{numero}`    | decompõe o número da senha em pt-BR (ver §2)                        |
| `{guiche}`    | decompõe o número do guichê (mesma lógica de `{numero}`)           |
| texto literal | toca `<texto>.wav` (ex.: `dingdong` → `dingdong.wav`, `guiche` → `guiche.wav`, `tributacao` → `tributacao.wav`) |

**Template global padrão** (seed em `configuracao.audio_sequencia`):

```json
["dingdong", "{sigla}", "{numero}", "guiche", "{guiche}"]
```

Para a senha **TG27** no **guichê 2**, expande para a fila de arquivos:
`dingdong.wav, t.wav, g.wav, 20.wav, e.wav, 7.wav, guiche.wav, 2.wav`.

**Override por serviço:** se `atendimento.audio_sequencia` estiver preenchido
(JSON não-vazio), ele substitui o template global para aquele serviço. Ex.:

```json
["dingdong", "tributacao", "geral", "{numero}", "guiche", "{guiche}"]
```

Vazio / NULL = usa o template global.

## 2. Decomposição de número (pt-BR, 0–999)

`spellNumber(n)` retorna uma lista de nomes de arquivo:

- `n === 0`: `["0"]`
- `1–20`: `["n"]` (arquivos diretos `1.wav`…`20.wav`)
- `21–99`: dezena + (se unidade > 0) `e` + unidade
  - 27 → `["20","e","7"]`; 30 → `["30"]`; 45 → `["40","e","5"]`
- `100`: `["cem"]`
- `101–999`: centena + (se resto > 0) `e` + decomposição do resto (recursiva, 0–99)
  - 327 → `["300","e","20","e","7"]`; 300 → `["300"]`; 127 → `["100","e","20","e","7"]`
- `≥ 1000` (raro; `num_max` padrão é 999): fallback dígito-a-dígito usando os
  arquivos de unidade (ex.: 1234 → `["1","2","3","4"]`).

**Assunção a validar na implementação:** `100.wav` deve estar gravado como
"cento" (usado em 101–999) e `cem.wav` como "cem" (usado no 100 exato). Conferir
ouvindo os arquivos; se estiver invertido, trocar qual arquivo cada faixa usa.
Nenhuma outra parte do algoritmo muda.

`spellSigla(sigla)`: `sigla.toUpperCase()` → um arquivo por letra (`"TG"` →
`["t","g"]`). Caracteres não-alfabéticos são ignorados.

## 3. Componentes

### 3.1 `frontend/audio-sequence.js` (novo — função pura, testável)

Sem dependência de DOM. Exporta (estilo UMD para funcionar em `node --test` e no
browser via `<script>`, espelhando o padrão de `electron/config.js`):

- `spellNumber(n)` → `string[]`
- `spellSigla(sigla)` → `string[]`
- `buildSequence(tokens, ticket)` → `string[]` (lista final de nomes de arquivo,
  sem `.wav`), onde `ticket = { sigla, numero, guiche }`.
  - `{sigla}` → `spellSigla(ticket.sigla)`
  - `{numero}` → `spellNumber(Number(ticket.numero))`
  - `{guiche}` → se `ticket.guiche` é numérico, `spellNumber(Number(guiche))`;
    senão `[String(guiche)]` (tenta um `.wav` com o nome da sala)
  - token literal → `[token]`

### 3.2 `frontend/painel.html` (player de fila WAV)

- Remove `speakTicket` (Web Speech) e o caminho do chime sintetizado
  (`playChime`/`SOUND_FNS`/`playSound*`). O flash do card do guichê é mantido.
- Novo player sequencial: dado o `ticket`, escolhe o template (override do
  serviço se vier no payload, senão o global carregado de `/api/config`),
  chama `buildSequence`, e toca os arquivos um a um.
  - Implementação: um único elemento `Audio` reutilizado; ao `ended` de um
    arquivo, toca o próximo da fila. `src = '/wave/' + encodeURIComponent(nome) + '.wav'`.
  - Pequeno gap entre arquivos (ex.: 60–120 ms) para naturalidade.
  - Se chegar nova chamada durante a reprodução, **cancela a fila atual** e
    inicia a nova (equivalente ao `voiceSynthesis.cancel()` de hoje).
  - Arquivo que falhe ao carregar (`onerror`) → pula e segue para o próximo.
- Carrega o template global uma vez (de `/api/config`) e atualiza ao receber o
  evento `config-atualizada` (já existe um listener desse evento).
- Mantém o desbloqueio de áudio no primeiro gesto do usuário (política de
  autoplay) — primar o `Audio` com um play/pause silencioso no primeiro clique.

### 3.3 Backend

- **`backend/index.js`**:
  - Servir a pasta `wave/` como estático em `/wave`
    (`express.static(path.join(__dirname, '../wave'))`).
  - Novo `GET /api/audios`: retorna a lista de nomes de `.wav` em `wave/`
    (array de strings, sem caminho), para o seletor da config. Sem autenticação
    especial além da já aplicada às rotas de leitura.
  - No fluxo de chamada (`acao === 'cha'`): incluir `a.audio_sequencia` no
    `SELECT` que monta o ticket chamado e adicionar `audio_sequencia` ao
    `resultTicket` emitido em `chamar-senha`.
- **`backend/db.js`**:
  - Migração aditiva: `ALTER TABLE atendimento ADD COLUMN audio_sequencia TEXT`
    (com `PRAGMA table_info` guard, igual às colunas `ous` e `icone`).
  - Seed: inserir a chave `audio_sequencia` em `configuracao` com o template
    global padrão (JSON acima) caso não exista.
- **Rota de serviços** (onde `POST /api/servicos` é tratado): aceitar e
  persistir `audio_sequencia` (string JSON) na coluna nova. Validar que é JSON
  array de strings; vazio/`null` grava NULL.

### 3.4 `frontend/config.html`

- **Aba "Serviços e atendimentos" → modal do serviço:** substituir o select
  "Som ao chamar" por um **editor de sequência**:
  - Lista ordenada de tokens; cada linha tem um seletor que escolhe um
    placeholder (`{sigla}`, `{numero}`, `{guiche}`) **ou** um `.wav` da lista
    (`/api/audios`, com busca/filtro).
  - Botões adicionar / remover / mover ↑↓.
  - Botão **"Testar"** que monta a sequência com uma senha de exemplo
    (sigla/num/guiche fictícios) e toca via o mesmo player.
  - Vazio = "usar o padrão global".
  - `saveServico` passa a enviar `audio_sequencia` (JSON array) junto.
- **Template global:** mesmo editor, num bloco "Áudio da chamada" (na aba TV ou
  bloco próprio), salvando na chave `audio_sequencia` via `/api/config`.

## 4. Erros e bordas

- Token cujo `.wav` não existe → pula e segue (não interrompe a chamada); loga
  aviso no console.
- Guichê não-numérico (nome de sala) → tenta `<valor>.wav`; se não existir, pula.
- Números ≥ 1000 → fallback dígito-a-dígito.
- Nomes de arquivo com espaço (ex.: `junta comercial.wav`) → `encodeURIComponent`
  ao montar a URL.
- Autoplay bloqueado → áudio é "primado" no primeiro gesto do usuário na página.

## 5. Testes

- **`frontend/audio-sequence.test.js`** (`node --test`, padrão do projeto):
  - `spellNumber`: 0→`["0"]`, 7→`["7"]`, 10→`["10"]`, 15→`["15"]`, 20→`["20"]`,
    27→`["20","e","7"]`, 30→`["30"]`, 45→`["40","e","5"]`, 100→`["cem"]`,
    127→`["100","e","20","e","7"]`, 300→`["300"]`, 327→`["300","e","20","e","7"]`,
    999→`["900","e","90","e","9"]`.
  - `spellSigla`: `"TG"`→`["t","g"]`, `"T1"`→`["t"]`.
  - `buildSequence` com template padrão e `ticket={sigla:"TG",numero:27,guiche:2}`
    → `["dingdong","t","g","20","e","7","guiche","2"]`.
  - `buildSequence` com override (palavras do serviço).
  - guichê não-numérico → usa `[valor]`.
  - token literal desconhecido → passa adiante (vira nome de arquivo).
- **Backend:** o `npm test` atual (38 testes) deve continuar passando; conferir
  que a migração e o seed não quebram a inicialização do banco.
- **Manual/visual:** botão "Testar" na config + uma chamada real no painel
  (ouvir a sequência completa de TG27 no guichê 2).

## 6. Fora de escopo (YAGNI)

- TTS do navegador (removido).
- Upload de novos `.wav` pela UI (usa os arquivos já presentes em `wave/`).
- Edição/gravação/normalização de áudio.
- Tradução de números > 999 com nomenclatura completa (fallback dígito-a-dígito).

## 7. Arquivos afetados (resumo)

- Novo: `frontend/audio-sequence.js`, `frontend/audio-sequence.test.js`
- Editado: `frontend/painel.html`, `frontend/config.html`,
  `backend/index.js`, `backend/db.js`, rota de `/api/servicos`
- Servido: pasta `wave/` (já existe) via `/wave`
