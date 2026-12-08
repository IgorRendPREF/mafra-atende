# Chamada por Áudio WAV Concatenado — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fazer o painel anunciar as chamadas concatenando arquivos `.wav` da pasta `wave/`, com a sequência configurável por serviço (template global + override) na tela de Config.

**Architecture:** Um módulo puro (`audio-sequence.js`) transforma tokens + dados do ticket numa lista de nomes de arquivo. Um player sequencial (`audio-player.js`) toca os `.wav` em fila. O backend serve `/wave`, expõe a lista de áudios em `/api/audios`, persiste o template por serviço na coluna `atendimento.audio_sequencia` e o template global na chave `configuracao.audio_sequencia`, e inclui o override do serviço no payload do evento `chamar-senha`. A config ganha um editor de sequência (por serviço e global).

**Tech Stack:** Node 20, Express 5, sqlite3, socket.io, HTML/JS vanilla, `node --test` (test runner nativo), supertest.

## Global Constraints

- Motor de áudio: **WAV concatenado**. O TTS do navegador (Web Speech) é **removido** do painel.
- 100% offline / LAN — sem CDN, sem serviços externos.
- Tokens reconhecidos: `{sigla}`, `{numero}`, `{guiche}`; qualquer outra string é nome literal de arquivo (sem `.wav`).
- Template global padrão (seed): `["dingdong","{sigla}","{numero}","guiche","{guiche}"]`.
- Decomposição de número em pt-BR para **0–999**; `≥1000` → fallback dígito-a-dígito.
- Nomes de arquivo podem conter espaços → sempre `encodeURIComponent` na URL.
- Migrações de banco são **aditivas** com guard `PRAGMA table_info` (padrão das colunas `ous`/`icone`).
- Testes novos seguem o padrão `node:test` + `assert`; testes de backend usam o harness `backend/_testenv.js`.
- Commits frequentes, um por task no mínimo. Mensagens em pt-BR, terminando com a linha `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.

---

### Task 1: Módulo puro de sequência de áudio

**Files:**
- Create: `frontend/audio-sequence.js`
- Test: `frontend/audio-sequence.test.js`

**Interfaces:**
- Consumes: nada.
- Produces (UMD — `window.AudioSequence` no browser, `module.exports` no node):
  - `spellNumber(n: number|string) -> string[]`
  - `spellSigla(sigla: string) -> string[]`
  - `buildSequence(tokens: string[], ticket: {sigla, numero, guiche}) -> string[]`

- [ ] **Step 1: Escrever o teste que falha**

Create `frontend/audio-sequence.test.js`:

```js
const { test } = require('node:test');
const assert = require('node:assert');
const { spellNumber, spellSigla, buildSequence } = require('./audio-sequence');

test('spellNumber: 0–20 são arquivos diretos', () => {
  assert.deepEqual(spellNumber(0), ['0']);
  assert.deepEqual(spellNumber(7), ['7']);
  assert.deepEqual(spellNumber(10), ['10']);
  assert.deepEqual(spellNumber(15), ['15']);
  assert.deepEqual(spellNumber(20), ['20']);
});

test('spellNumber: 21–99 usam dezena + e + unidade', () => {
  assert.deepEqual(spellNumber(27), ['20', 'e', '7']);
  assert.deepEqual(spellNumber(30), ['30']);
  assert.deepEqual(spellNumber(45), ['40', 'e', '5']);
});

test('spellNumber: centenas', () => {
  assert.deepEqual(spellNumber(100), ['cem']);
  assert.deepEqual(spellNumber(127), ['100', 'e', '20', 'e', '7']);
  assert.deepEqual(spellNumber(300), ['300']);
  assert.deepEqual(spellNumber(327), ['300', 'e', '20', 'e', '7']);
  assert.deepEqual(spellNumber(999), ['900', 'e', '90', 'e', '9']);
});

test('spellNumber: >= 1000 cai em dígito-a-dígito', () => {
  assert.deepEqual(spellNumber(1234), ['1', '2', '3', '4']);
});

test('spellSigla soletra só letras, em minúsculas', () => {
  assert.deepEqual(spellSigla('TG'), ['t', 'g']);
  assert.deepEqual(spellSigla('T1'), ['t']);
  assert.deepEqual(spellSigla(''), []);
});

test('buildSequence: template padrão para TG27 no guichê 2', () => {
  const tokens = ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'];
  const out = buildSequence(tokens, { sigla: 'TG', numero: 27, guiche: 2 });
  assert.deepEqual(out, ['dingdong', 't', 'g', '20', 'e', '7', 'guiche', '2']);
});

test('buildSequence: override com palavras do serviço', () => {
  const tokens = ['dingdong', 'tributacao', 'geral', '{numero}', 'guiche', '{guiche}'];
  const out = buildSequence(tokens, { sigla: 'TG', numero: 5, guiche: 3 });
  assert.deepEqual(out, ['dingdong', 'tributacao', 'geral', '5', 'guiche', '3']);
});

test('buildSequence: guichê não-numérico vira nome de arquivo literal', () => {
  const out = buildSequence(['{guiche}'], { sigla: 'X', numero: 1, guiche: 'sala01' });
  assert.deepEqual(out, ['sala01']);
});

test('buildSequence: token desconhecido passa adiante como arquivo', () => {
  assert.deepEqual(buildSequence(['senha'], { sigla: 'X', numero: 1, guiche: 1 }), ['senha']);
});
```

- [ ] **Step 2: Rodar o teste e confirmar que falha**

Run: `node --test frontend/audio-sequence.test.js`
Expected: FAIL com erro de módulo não encontrado (`Cannot find module './audio-sequence'`).

- [ ] **Step 3: Implementar o módulo**

Create `frontend/audio-sequence.js`:

```js
// frontend/audio-sequence.js
// Lógica pura: transforma tokens + dados do ticket numa lista de nomes de
// arquivo .wav (sem caminho e sem extensão). Sem DOM — testável em node:test
// e usável no browser via <script> (expõe window.AudioSequence).

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AudioSequence = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {

  // Decompõe um inteiro 0–999 em nomes de arquivo pt-BR. >= 1000 → dígito-a-dígito.
  function spellNumber(n) {
    n = Math.floor(Number(n));
    if (!isFinite(n) || n < 0) n = 0;
    if (n >= 1000) return String(n).split('');
    if (n === 100) return ['cem'];
    if (n <= 20) return [String(n)];

    const out = [];
    const hundreds = Math.floor(n / 100) * 100;
    const rest = n % 100;
    if (hundreds > 0) out.push(String(hundreds));
    if (rest > 0) {
      if (hundreds > 0) out.push('e');
      if (rest <= 20) {
        out.push(String(rest));
      } else {
        const tens = Math.floor(rest / 10) * 10;
        const units = rest % 10;
        out.push(String(tens));
        if (units > 0) { out.push('e'); out.push(String(units)); }
      }
    }
    return out;
  }

  // Soletra a sigla letra a letra (só A–Z), em minúsculas.
  function spellSigla(sigla) {
    return String(sigla || '')
      .toUpperCase()
      .split('')
      .filter(function (ch) { return ch >= 'A' && ch <= 'Z'; })
      .map(function (ch) { return ch.toLowerCase(); });
  }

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
        if (!isNaN(Number(g))) out.push.apply(out, spellNumber(Number(g)));
        else out.push(String(g));
      } else {
        out.push(tok); // nome literal de arquivo
      }
    });
    return out;
  }

  return { spellNumber: spellNumber, spellSigla: spellSigla, buildSequence: buildSequence };
});
```

- [ ] **Step 4: Rodar o teste e confirmar que passa**

Run: `node --test frontend/audio-sequence.test.js`
Expected: PASS — todos os testes ok.

- [ ] **Step 5: Commit**

```bash
git add frontend/audio-sequence.js frontend/audio-sequence.test.js
git commit -m "feat(audio): modulo puro de sequencia (spellNumber/spellSigla/buildSequence)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 2: Migração de banco + seed do template global

**Files:**
- Modify: `backend/db.js` (bloco da tabela `atendimento` ~linha 24-47; bloco de seed da `configuracao` ~linha 223-228)
- Test: `backend/audio-config.test.js` (create)

**Interfaces:**
- Consumes: `initDb()` de `backend/db.js`, harness `backend/_testenv.js`, helpers `backend/db-helpers.js`.
- Produces: coluna `atendimento.audio_sequencia TEXT`; linha `configuracao` com `nome='audio_sequencia'` e `valor` = JSON do template global padrão.

- [ ] **Step 1: Escrever o teste que falha**

Create `backend/audio-config.test.js`:

```js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setup, teardown } = require('./_testenv');
const { dbGet, dbAll } = require('./db-helpers');

before(setup);
after(teardown);

test('a coluna audio_sequencia existe na tabela atendimento', async () => {
  const cols = await dbAll("PRAGMA table_info(atendimento)");
  const names = cols.map(c => c.name);
  assert.ok(names.includes('audio_sequencia'), 'coluna audio_sequencia ausente');
});

test('o template global padrão é semeado em configuracao', async () => {
  const row = await dbGet("SELECT valor FROM configuracao WHERE nome = 'audio_sequencia'");
  assert.ok(row, 'chave audio_sequencia ausente em configuracao');
  const tokens = JSON.parse(row.valor);
  assert.deepEqual(tokens, ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}']);
});
```

- [ ] **Step 2: Rodar o teste e confirmar que falha**

Run: `node --test backend/audio-config.test.js`
Expected: FAIL — `coluna audio_sequencia ausente` e/ou `chave audio_sequencia ausente`.

- [ ] **Step 3: Adicionar a migração da coluna**

Em `backend/db.js`, logo após o bloco que cria a tabela `atendimento` (o `db.run(\`CREATE TABLE IF NOT EXISTS atendimento ...\`)`, termina ~linha 47), adicionar o guard de coluna seguindo o padrão da coluna `icone`:

```js
      // Migração aditiva: coluna audio_sequencia (sequência de áudio por serviço)
      db.all("PRAGMA table_info(atendimento)", (pragmaErr, cols) => {
        if (!pragmaErr && cols && !cols.some(c => c.name === 'audio_sequencia')) {
          db.run("ALTER TABLE atendimento ADD COLUMN audio_sequencia TEXT", (e) => {
            if (e) console.error("Erro ao adicionar coluna 'audio_sequencia':", e.message);
            else console.log("Coluna 'audio_sequencia' adicionada com sucesso.");
          });
        }
      });
```

- [ ] **Step 4: Adicionar o seed do template global**

Em `backend/db.js`, no bloco de seed da `configuracao` (~linha 223-228, dentro do `if` que roda quando `count === 0`), adicionar a linha do template global junto às existentes (`letreiro`, `vlc_url`, `tempo_alerta`):

```js
          db.run("INSERT INTO configuracao (nome, valor) VALUES (?, ?)", ['audio_sequencia', JSON.stringify(['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'])]);
```

E logo após esse bloco de seed condicional, garantir que a chave exista mesmo em bancos antigos já populados (idempotente):

```js
      db.run(
        "INSERT OR IGNORE INTO configuracao (nome, valor) VALUES (?, ?)",
        ['audio_sequencia', JSON.stringify(['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'])]
      );
```

> Nota: `configuracao.nome` é `UNIQUE`, então `INSERT OR IGNORE` não duplica em bancos que já têm a chave.

- [ ] **Step 5: Rodar o teste e confirmar que passa**

Run: `node --test backend/audio-config.test.js`
Expected: PASS — ambos os testes ok.

- [ ] **Step 6: Rodar a suíte inteira (sem regressão)**

Run: `npm test`
Expected: todos os testes passam (38 anteriores + os novos).

- [ ] **Step 7: Commit**

```bash
git add backend/db.js backend/audio-config.test.js
git commit -m "feat(audio): coluna audio_sequencia + seed do template global

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 3: Persistir o override por serviço em `/api/servicos`

**Files:**
- Modify: `backend/routes/atendimentos.js` (GET `/servicos` ~linha 134-160; POST `/servicos` ~linha 162-206)
- Test: `backend/audio-servicos.test.js` (create)

**Interfaces:**
- Consumes: harness `_testenv`, `db-helpers`.
- Produces: GET `/servicos` retorna `audio_sequencia` (string JSON ou `null`) por serviço; POST `/servicos` aceita `audio_sequencia` (array) e grava nos **dois** registros do par (GERAL + PREFERENCIAL).

- [ ] **Step 1: Escrever o teste que falha**

Create `backend/audio-servicos.test.js`:

```js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, ADMIN_PW } = require('./_testenv');
const { dbGet, dbRun } = require('./db-helpers');

before(setup);
after(teardown);
beforeEach(async () => {
  await dbRun("DELETE FROM atendimento WHERE nome_principal LIKE 'AUDIOTEST%'");
});

test('POST /servicos grava audio_sequencia nos dois registros do par', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  const seq = ['dingdong', 'tributacao', '{numero}'];
  const res = await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'AUDIOTEST', sigla_geral: 'AG', sigla_pref: 'AP', num_ini: 1, num_max: 99, audio_sequencia: seq });
  assert.equal(res.status, 200);
  const ger = await dbGet("SELECT audio_sequencia FROM atendimento WHERE nome_principal = 'AUDIOTEST GERAL'");
  const pref = await dbGet("SELECT audio_sequencia FROM atendimento WHERE nome_principal = 'AUDIOTEST PREFERENCIAL'");
  assert.deepEqual(JSON.parse(ger.audio_sequencia), seq);
  assert.deepEqual(JSON.parse(pref.audio_sequencia), seq);
});

test('POST /servicos sem audio_sequencia grava NULL', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'AUDIOTEST2', sigla_geral: 'A2', sigla_pref: 'B2', num_ini: 1, num_max: 99 });
  const ger = await dbGet("SELECT audio_sequencia FROM atendimento WHERE nome_principal = 'AUDIOTEST2 GERAL'");
  assert.equal(ger.audio_sequencia, null);
});

test('GET /servicos devolve audio_sequencia do serviço', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  const seq = ['{sigla}', '{numero}'];
  await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'AUDIOTEST3', sigla_geral: 'A3', sigla_pref: 'B3', num_ini: 1, num_max: 99, audio_sequencia: seq });
  const res = await request(app).get('/api/servicos').set('Authorization', `Bearer ${token}`);
  const svc = res.body.find(s => s.nome === 'AUDIOTEST3');
  assert.ok(svc, 'serviço AUDIOTEST3 não encontrado');
  assert.deepEqual(JSON.parse(svc.audio_sequencia), seq);
});
```

- [ ] **Step 2: Rodar o teste e confirmar que falha**

Run: `node --test backend/audio-servicos.test.js`
Expected: FAIL — `audio_sequencia` vem `undefined`/coluna não selecionada / não gravada.

- [ ] **Step 3: Incluir `audio_sequencia` no GET `/servicos`**

Em `backend/routes/atendimentos.js`, na query do GET `/servicos` (~linha 136-138), adicionar a coluna ao SELECT:

```js
    const all = await dbAll(
      "SELECT codigo as id, nome_principal as nome, prefixo as sigla, CAST(contador_inicial as INTEGER) as num_ini, CAST(contador_maximo as INTEGER) as num_max, COALESCE(icone, 'fa-solid fa-ticket') as icone, COALESCE(som, 'chime') as som, audio_sequencia FROM atendimento ORDER BY nome_principal"
    );
```

E no agrupamento, no ramo do registro GERAL (`else` ~linha 147-153), expor o campo:

```js
        groups[base].som = s.som;
        groups[base].audio_sequencia = s.audio_sequencia;
```

- [ ] **Step 4: Aceitar e gravar `audio_sequencia` no POST `/servicos`**

Em `backend/routes/atendimentos.js`, no handler POST `/servicos`:

(a) extrair do body e normalizar (logo após a linha `const { id, id_pref, ... som } = req.body;` ~linha 163 e a montagem de variáveis ~linha 164-171):

```js
  // audio_sequencia: array de strings → string JSON; vazio/inválido → null
  let audioSeq = null;
  if (Array.isArray(req.body.audio_sequencia) && req.body.audio_sequencia.length > 0) {
    audioSeq = JSON.stringify(req.body.audio_sequencia.map(t => String(t)));
  }
```

(b) incluir a coluna nos **quatro** comandos SQL do handler (2 UPDATE + 2 INSERT). Versões finais:

UPDATE GERAL (~linha 175-178):
```js
      await dbRun(
        "UPDATE atendimento SET nome_principal=?,nome_secundario=?,prefixo=?,contador_inicial=?,contador_maximo=?,icone=?,som=?,audio_sequencia=? WHERE codigo=?",
        [nom+' GERAL', nom+' GERAL', sg, ni, nm, ic, sm, audioSeq, id]
      );
```

UPDATE PREFERENCIAL (~linha 180-183):
```js
        await dbRun(
          "UPDATE atendimento SET nome_principal=?,nome_secundario=?,prefixo=?,contador_inicial=?,contador_maximo=?,icone=?,som=?,audio_sequencia=? WHERE codigo=?",
          [nom+' PREFERENCIAL', nom+' PREFERENCIAL', sp, ni, nm, ic, sm, audioSeq, id_pref]
        );
```

INSERT PREFERENCIAL (no ramo `else` do update, ~linha 185-188) e os dois INSERT do ramo de criação (~linha 191-198). Cada INSERT ganha `audio_sequencia` na lista de colunas e mais um `?`:

```js
        await dbRun(
          "INSERT INTO atendimento (nome_principal,nome_secundario,prefixo,contador_inicial,contador_maximo,designacao_cor,icone,som,audio_sequencia) VALUES (?,?,?,?,?,'AMARELO',?,?,?)",
          [nom+' PREFERENCIAL', nom+' PREFERENCIAL', sp, ni, nm, ic, sm, audioSeq]
        );
```

```js
      await dbRun(
        "INSERT INTO atendimento (nome_principal,nome_secundario,prefixo,contador_inicial,contador_maximo,designacao_cor,icone,som,audio_sequencia) VALUES (?,?,?,?,?,'AMARELO',?,?,?)",
        [nom+' GERAL', nom+' GERAL', sg, ni, nm, ic, sm, audioSeq]
      );
      await dbRun(
        "INSERT INTO atendimento (nome_principal,nome_secundario,prefixo,contador_inicial,contador_maximo,designacao_cor,icone,som,audio_sequencia) VALUES (?,?,?,?,?,'AMARELO',?,?,?)",
        [nom+' PREFERENCIAL', nom+' PREFERENCIAL', sp, ni, nm, ic, sm, audioSeq]
      );
```

> Atenção: os três INSERT acima usam `'AMARELO'` literal, então a ordem dos `?` é: nome, nome, sigla, ni, nm, icone, som, audio_sequencia.

- [ ] **Step 5: Rodar o teste e confirmar que passa**

Run: `node --test backend/audio-servicos.test.js`
Expected: PASS — os três testes ok.

- [ ] **Step 6: Commit**

```bash
git add backend/routes/atendimentos.js backend/audio-servicos.test.js
git commit -m "feat(audio): persiste audio_sequencia por servico em /api/servicos

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 4: Servir `/wave` e listar áudios em `/api/audios`

**Files:**
- Create: `backend/routes/audios.js`
- Modify: `backend/index.js` (registro de rotas ~linha 33-41; bloco de static ~linha 83-89)
- Test: `backend/audios-route.test.js` (create)

**Interfaces:**
- Consumes: harness `_testenv`.
- Produces: `GET /api/audios` (requer auth) → `{ audios: string[] }` com os nomes de arquivo **sem** a extensão `.wav`, ordenados; static em `/wave/<arquivo>.wav`.

- [ ] **Step 1: Escrever o teste que falha**

Create `backend/audios-route.test.js`:

```js
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, ADMIN_PW } = require('./_testenv');

before(setup);
after(teardown);

test('GET /api/audios devolve a lista de áudios sem extensão', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  const res = await request(app).get('/api/audios').set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.audios), 'audios deveria ser um array');
  // arquivos conhecidos da pasta wave/
  assert.ok(res.body.audios.includes('dingdong'), 'faltou dingdong');
  assert.ok(res.body.audios.includes('guiche'), 'faltou guiche');
  assert.ok(res.body.audios.includes('20'), 'faltou 20');
  // nenhum item deve terminar em .wav
  assert.ok(res.body.audios.every(a => !a.endsWith('.wav')), 'extensão não removida');
});

test('GET /api/audios exige autenticação', async () => {
  const res = await request(app).get('/api/audios');
  assert.equal(res.status, 401);
});

test('GET /wave serve um arquivo de áudio existente', async () => {
  const res = await request(app).get('/wave/dingdong.wav');
  assert.equal(res.status, 200);
});
```

- [ ] **Step 2: Rodar o teste e confirmar que falha**

Run: `node --test backend/audios-route.test.js`
Expected: FAIL — 404 em `/api/audios` e `/wave/dingdong.wav`.

- [ ] **Step 3: Criar a rota `/api/audios`**

Create `backend/routes/audios.js`:

```js
// backend/routes/audios.js — lista os arquivos .wav disponíveis em wave/.
const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const { requireAuth } = require('./auth');

const WAVE_DIR = path.join(__dirname, '../../wave');

router.get('/audios', requireAuth, (req, res) => {
  fs.readdir(WAVE_DIR, (err, files) => {
    if (err) return res.status(500).json({ error: 'Não foi possível ler a pasta de áudios' });
    const audios = files
      .filter(f => f.toLowerCase().endsWith('.wav'))
      .map(f => f.slice(0, -4))
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    res.json({ audios });
  });
});

module.exports = router;
```

> Confirme o nome exportado pelo middleware de auth: em `backend/routes/auth.js` deve existir `requireAuth` (mesmo usado em `atendimentos.js`, ex.: `router.get('/servicos', requireAuth, ...)`). Use o mesmo import já praticado nesse arquivo.

- [ ] **Step 4: Servir `/wave` estático e registrar a rota**

Em `backend/index.js`, no bloco de `express.static` (~linha 83-89), adicionar:

```js
app.use('/wave', express.static(path.join(__dirname, '../wave')));
```

E no bloco de registro de rotas `/api` (~linha 33-41), adicionar:

```js
app.use('/api', require('./routes/audios'));
```

- [ ] **Step 5: Rodar o teste e confirmar que passa**

Run: `node --test backend/audios-route.test.js`
Expected: PASS — os três testes ok.

- [ ] **Step 6: Commit**

```bash
git add backend/routes/audios.js backend/index.js backend/audios-route.test.js
git commit -m "feat(audio): serve /wave estatico e lista /api/audios

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 5: Incluir o override do serviço no payload da chamada

**Files:**
- Modify: `backend/index.js` (fluxo `acao === 'prx'` SELECTs ~linha 206-220 e `resultTicket` ~linha 260-272; fluxo `acao === 'rep'` SELECT ~linha 289-292 e seu `resultTicket` ~linha 300-313)

**Interfaces:**
- Consumes: coluna `atendimento.audio_sequencia` (Task 2/3).
- Produces: o evento socket `chamar-senha` passa a incluir `audio_sequencia` (string JSON ou `null`) no objeto emitido, tanto na chamada (`prx`) quanto na repetição (`rep`).

> **Nota de verificação:** o harness `_testenv` testa via supertest (HTTP), sem servidor socket.io de pé, então o conteúdo emitido não é coberto por teste automatizado. A mudança é um passthrough de coluna (baixo risco) e é verificada manualmente no painel (Task 6) e pela suíte completa não regredir.

- [ ] **Step 1: Adicionar a coluna aos SELECTs do fluxo `prx`**

Em `backend/index.js`, nos dois `dbGet` do ramo `acao === 'prx'` (~linha 206-212 e 214-220), trocar a lista do SELECT para incluir `a.audio_sequencia`:

```js
        ticket = await dbGet(`
          SELECT s.*, a.nome_principal as servico_nome, a.designacao_cor as servico_cor, a.audio_sequencia as audio_sequencia
          FROM fila_senha s
          JOIN atendimento a ON s.codigo_atendimento = a.codigo
          WHERE s.senha = ? AND s.disponivel = 1 AND s.excluido = 0
          LIMIT 1
        `, [sen]);
```

```js
        ticket = await dbGet(`
          SELECT s.*, a.nome_principal as servico_nome, a.designacao_cor as servico_cor, a.audio_sequencia as audio_sequencia
          FROM fila_senha s
          JOIN atendimento a ON s.codigo_atendimento = a.codigo
          WHERE s.disponivel = 1 AND s.chamado = 0 AND s.excluido = 0 AND s.codigo_atendimento = ?
          ORDER BY s.codigo ASC LIMIT 1
        `, [serviceId]);
```

- [ ] **Step 2: Adicionar `audio_sequencia` ao `resultTicket` do `prx`**

Em `backend/index.js`, no objeto `resultTicket` (~linha 260-272), acrescentar o campo:

```js
      const resultTicket = {
        id: ticket.codigo,
        sigla: ticket.prefixo,
        numero: ticket.numero,
        identificador: ticket.senha,
        atendimento_id: ticket.codigo_atendimento,
        status: 'chamando',
        data_criacao: getDisplayDateTime(),
        nome_cliente: ticket.nome_associado || '',
        servico_nome: ticket.servico_nome,
        servico_cor: corSafe(ticket.servico_cor),
        guiche: guiche,
        audio_sequencia: ticket.audio_sequencia || null
      };
```

- [ ] **Step 3: Repetir para o fluxo `rep`**

Em `backend/index.js`, no SELECT do ramo `acao === 'rep'` (~linha 289-292), incluir `a.audio_sequencia as audio_sequencia` na lista de colunas (mesma forma do Step 1). Em seguida, no `resultTicket` desse ramo (~linha 300-313), adicionar a mesma linha `audio_sequencia: ticket.audio_sequencia || null`.

- [ ] **Step 4: Rodar a suíte e confirmar que não regrediu**

Run: `npm test`
Expected: todos os testes passam.

- [ ] **Step 5: Commit**

```bash
git add backend/index.js
git commit -m "feat(audio): inclui audio_sequencia no payload de chamar-senha (prx e rep)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 6: Player WAV no painel (remove chime sintetizado + TTS)

**Files:**
- Create: `frontend/audio-player.js`
- Modify: `frontend/painel.html` (`<head>`/scripts; bloco de áudio ~linha 567-702)

**Interfaces:**
- Consumes: `window.AudioSequence.buildSequence` (Task 1); `GET /api/config` (template global); evento socket `chamar-senha` com `audio_sequencia` (Task 5); `GET /wave/<arquivo>.wav` (Task 4).
- Produces (UMD — `window.AudioPlayer`):
  - `AudioPlayer.play(files: string[])` — toca a fila de `.wav` em sequência, cancelando qualquer fila anterior.
  - `AudioPlayer.prime()` — desbloqueia o áudio no primeiro gesto (autoplay policy).

- [ ] **Step 1: Criar o player sequencial**

Create `frontend/audio-player.js`:

```js
// frontend/audio-player.js — toca uma fila de arquivos .wav em sequência.
// Cancela a fila anterior se uma nova chamada chegar. UMD → window.AudioPlayer.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.AudioPlayer = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  let playToken = 0;       // incrementa a cada nova fila → invalida a anterior
  let current = null;      // elemento Audio em reprodução
  let primed = false;
  const GAP_MS = 80;

  function prime() {
    if (primed) return;
    primed = true;
    try {
      const a = new Audio();
      a.muted = true;
      const p = a.play();
      if (p && p.catch) p.catch(function () {});
      a.pause();
    } catch (e) { /* ignore */ }
  }

  function play(files) {
    const myToken = ++playToken;
    const queue = (files || []).slice();

    function next() {
      if (myToken !== playToken) return;            // substituída por chamada nova
      if (queue.length === 0) { current = null; return; }
      const name = queue.shift();
      const el = new Audio('/wave/' + encodeURIComponent(name) + '.wav');
      current = el;
      el.onended = function () { if (myToken === playToken) setTimeout(next, GAP_MS); };
      el.onerror = function () {
        console.warn('[audio] arquivo ausente ou inválido:', name);
        if (myToken === playToken) next();
      };
      const p = el.play();
      if (p && p.catch) p.catch(function (err) {
        console.warn('[audio] play falhou:', err && err.message);
        if (myToken === playToken) next();
      });
    }
    next();
  }

  return { play: play, prime: prime };
});
```

- [ ] **Step 2: Incluir os scripts no painel**

Em `frontend/painel.html`, antes do `<script>` inline que contém a lógica do painel (o que começa perto da linha 380, com `let voiceSynthesis = ...`), adicionar as duas tags:

```html
  <script src="audio-sequence.js"></script>
  <script src="audio-player.js"></script>
```

- [ ] **Step 3: Substituir o bloco de áudio (chime + TTS) pelo WAV**

Em `frontend/painel.html`, **remover** todo o bloco de áudio sintetizado/TTS — da linha do comentário `// [M-6] AudioContext singleton ...` (~linha 567) até o fim de `speakTicket` (`}` ~linha 702), inclusive: `getAudioCtx`, `playSoundChime/Bell/Duplo/Fanfarra/Silencioso`, `SOUND_FNS`, `playChime`, `triggerAlert` e `speakTicket`. Também remover a declaração `let voiceSynthesis = window.speechSynthesis;` (~linha 387).

No lugar do bloco removido, inserir:

```js
    // ===== Anúncio por WAV concatenado =====
    let _defaultTokens = ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'];

    fetch('/api/config')
      .then(r => r.json())
      .then(c => {
        if (c && c.audio_sequencia) {
          try {
            const t = JSON.parse(c.audio_sequencia);
            if (Array.isArray(t) && t.length) _defaultTokens = t;
          } catch (e) { /* mantém o padrão */ }
        }
      })
      .catch(() => { /* mantém o padrão */ });

    // Desbloqueio de áudio no primeiro gesto (política de autoplay do navegador)
    document.addEventListener('click', AudioPlayer.prime, { once: true });
    document.addEventListener('keydown', AudioPlayer.prime, { once: true });

    function triggerAlert(ticket) {
      // 1. Flash do card do guichê
      if (ticket && ticket.guiche) {
        document.querySelectorAll('.guiche-card').forEach(card => {
          const deskEl = card.querySelector('.gc-desk');
          if (deskEl && deskEl.textContent.includes(String(ticket.guiche))) {
            card.classList.add('flash-highlight');
            setTimeout(() => card.classList.remove('flash-highlight'), 1600);
          }
        });
      }
      // 2. Monta e toca a sequência de WAV
      if (!ticket) return;
      let tokens = _defaultTokens;
      if (ticket.audio_sequencia) {
        try {
          const t = JSON.parse(ticket.audio_sequencia);
          if (Array.isArray(t) && t.length) tokens = t;
        } catch (e) { /* usa o padrão global */ }
      }
      const files = AudioSequence.buildSequence(tokens, {
        sigla: ticket.sigla,
        numero: ticket.numero,
        guiche: ticket.guiche
      });
      AudioPlayer.play(files);
    }
```

> O evento `socket.on('chamar-senha', ...)` (~linha 472) já chama `triggerAlert(ticket)`? Conferir: hoje o fluxo toca via `triggerAlert`. Se o handler `chamar-senha` não chamar `triggerAlert`, adicionar `triggerAlert(ticket);` dentro dele. (Verificar o trecho ~linha 472-488 e garantir a chamada.)

- [ ] **Step 4: Atualizar o template global ao vivo (opcional, mas barato)**

Em `frontend/painel.html`, no listener `socket.on('config-atualizada', (config) => { ... })` (~linha 500), acrescentar a atualização do template:

```js
    socket.on('config-atualizada', (config) => {
      if (config && config.audio_sequencia) {
        try {
          const t = JSON.parse(config.audio_sequencia);
          if (Array.isArray(t) && t.length) _defaultTokens = t;
        } catch (e) { /* ignore */ }
      }
      // ... manter o que o handler já fazia (recarregar marquee/vídeo etc.)
    });
```

> Preservar o corpo original do handler; apenas somar o bloco acima. Confirmar quais campos `config-atualizada` traz; se não trouxer `audio_sequencia`, este passo é inócuo (o painel já recarrega o padrão no load).

- [ ] **Step 5: Verificação manual (sem teste automatizado de DOM)**

1. `node backend/index.js` (ou `iniciar.bat`).
2. Abrir `http://localhost:8059/painel.html`, dar um clique na página (desbloqueia áudio).
3. Em outra aba, abrir o dashboard, logar e **chamar uma senha** num guichê.
4. Confirmar no painel: toca `dingdong` → soletra a sigla → número (ex.: "vinte e sete") → "guichê" → número do guichê. Sem voz sintetizada.
5. No console do navegador, confirmar que não há erro de `AudioSequence`/`AudioPlayer` indefinidos.

- [ ] **Step 6: Rodar a suíte (garantir que nada de backend quebrou)**

Run: `npm test`
Expected: todos os testes passam.

- [ ] **Step 7: Commit**

```bash
git add frontend/audio-player.js frontend/painel.html
git commit -m "feat(audio): painel anuncia por WAV concatenado (remove chime sintetizado e TTS)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

### Task 7: Editor de sequência na tela de Config (por serviço + global)

**Files:**
- Modify: `frontend/config.html` (scripts no `<head>`; bloco "Som ao chamar" ~linha 391-400; aba TV ~linha 188-205; JS de `renderServicos`/`openAtdModal`/`saveServico` ~linha 820-935; bind do form de TV)

**Interfaces:**
- Consumes: `GET /api/audios` (Task 4); `GET /api/servicos` com `audio_sequencia` (Task 3); `GET/POST /api/config` (template global); `window.AudioSequence` + `window.AudioPlayer` (Tasks 1, 6).
- Produces: UI que edita uma lista de tokens, com preview "Testar"; `saveServico` envia `audio_sequencia` (array); aba TV salva o template global na chave `audio_sequencia`.

- [ ] **Step 1: Incluir os scripts no config**

Em `frontend/config.html`, antes do `<script>` inline principal, adicionar:

```html
  <script src="audio-sequence.js"></script>
  <script src="audio-player.js"></script>
```

- [ ] **Step 2: Substituir o select "Som ao chamar" pelo editor por serviço**

Em `frontend/config.html`, trocar o `input-group` do "Som ao chamar" (~linha 391-400) por:

```html
      <div class="input-group" style="margin-top: 16px;">
        <label class="input-label">Sequência de áudio da chamada</label>
        <p style="font-size: 0.72rem; color: var(--t3); margin: 0 0 8px;">
          Deixe vazio para usar o padrão global. Use os marcadores
          <code>{sigla}</code>, <code>{numero}</code>, <code>{guiche}</code> ou escolha um áudio fixo.
        </p>
        <div id="seq-rows-atd" class="seq-editor"></div>
        <div style="display:flex; gap:8px; margin-top:8px;">
          <button type="button" class="btn btn-secondary" onclick="seqAddRow('atd')"><i class="fa-solid fa-plus"></i> Adicionar</button>
          <button type="button" class="btn btn-secondary" onclick="seqTest('atd')"><i class="fa-solid fa-play"></i> Testar</button>
        </div>
      </div>
```

- [ ] **Step 3: Adicionar o editor do template global na aba TV**

Em `frontend/config.html`, dentro do `<form id="tv-form">` (~linha 191-204), antes do botão "Salvar TV", inserir:

```html
          <div class="input-group" style="margin-bottom: 25px;">
            <label class="input-label">Sequência de áudio padrão (global)</label>
            <p style="font-size: 0.72rem; color: var(--t3); margin: 0 0 8px;">
              Usada por todos os serviços que não tenham uma sequência própria.
            </p>
            <div id="seq-rows-global" class="seq-editor"></div>
            <div style="display:flex; gap:8px; margin-top:8px;">
              <button type="button" class="btn btn-secondary" onclick="seqAddRow('global')"><i class="fa-solid fa-plus"></i> Adicionar</button>
              <button type="button" class="btn btn-secondary" onclick="seqTest('global')"><i class="fa-solid fa-play"></i> Testar</button>
            </div>
          </div>
```

> Corrigir o typo ao colar: "não tenham". (Texto de UI.)

- [ ] **Step 4: Adicionar o motor do editor (JS)**

Em `frontend/config.html`, dentro do `<script>` principal, adicionar estas funções (escopo de topo do script):

```js
    // ===== Editor de sequência de áudio =====
    const SEQ_PLACEHOLDERS = ['{sigla}', '{numero}', '{guiche}'];
    let _audioOptions = [];            // nomes de áudio de /api/audios
    const _seqState = { atd: [], global: [] };  // arrays de tokens em edição

    async function loadAudioOptions() {
      if (_audioOptions.length) return _audioOptions;
      try {
        const res = await Auth.apiFetch('/api/audios');
        const data = await res.json();
        _audioOptions = Array.isArray(data.audios) ? data.audios : [];
      } catch (e) { _audioOptions = []; }
      return _audioOptions;
    }

    function seqOptionsHtml(selected) {
      let html = '<optgroup label="Marcadores">';
      SEQ_PLACEHOLDERS.forEach(p => {
        html += `<option value="${p}" ${p === selected ? 'selected' : ''}>${p}</option>`;
      });
      html += '</optgroup><optgroup label="Áudios">';
      _audioOptions.forEach(a => {
        const v = a.replace(/"/g, '&quot;');
        html += `<option value="${v}" ${a === selected ? 'selected' : ''}>${v}</option>`;
      });
      html += '</optgroup>';
      return html;
    }

    function seqRender(which) {
      const host = document.getElementById(which === 'atd' ? 'seq-rows-atd' : 'seq-rows-global');
      const tokens = _seqState[which];
      host.innerHTML = '';
      tokens.forEach((tok, i) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; gap:6px; align-items:center; margin-bottom:6px;';
        row.innerHTML =
          `<select class="input-control" style="flex:1;" onchange="seqSet('${which}',${i},this.value)">${seqOptionsHtml(tok)}</select>` +
          `<button type="button" class="btn btn-secondary" title="Subir" onclick="seqMove('${which}',${i},-1)"><i class="fa-solid fa-arrow-up"></i></button>` +
          `<button type="button" class="btn btn-secondary" title="Descer" onclick="seqMove('${which}',${i},1)"><i class="fa-solid fa-arrow-down"></i></button>` +
          `<button type="button" class="btn btn-danger" title="Remover" onclick="seqRemove('${which}',${i})"><i class="fa-solid fa-trash"></i></button>`;
        host.appendChild(row);
      });
      if (tokens.length === 0) {
        host.innerHTML = '<p style="font-size:0.75rem;color:var(--t3);">Vazio (usa o padrão global).</p>';
      }
    }

    function seqSet(which, i, val) { _seqState[which][i] = val; }
    function seqMove(which, i, dir) {
      const arr = _seqState[which];
      const j = i + dir;
      if (j < 0 || j >= arr.length) return;
      const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
      seqRender(which);
    }
    function seqRemove(which, i) { _seqState[which].splice(i, 1); seqRender(which); }
    function seqAddRow(which) {
      _seqState[which].push(_audioOptions[0] || '{numero}');
      seqRender(which);
    }
    function seqTest(which) {
      AudioPlayer.prime();
      const files = AudioSequence.buildSequence(_seqState[which], { sigla: 'TG', numero: 27, guiche: 2 });
      AudioPlayer.play(files);
    }
```

- [ ] **Step 5: Carregar o estado ao abrir o modal de serviço**

Em `frontend/config.html`, na função que abre/preenche o modal de serviço (`openAtdModal`/edição — onde hoje há `document.getElementById('atd-som').value = service.som || 'chime';` ~linha 879 e o reset `... = 'chime'` ~linha 890), **remover** essas duas linhas do `atd-som` e, no lugar, definir o estado da sequência:

Na edição (com `service`):
```js
      await loadAudioOptions();
      let seq = [];
      if (service.audio_sequencia) {
        try { const t = JSON.parse(service.audio_sequencia); if (Array.isArray(t)) seq = t; } catch (e) {}
      }
      _seqState.atd = seq;
      seqRender('atd');
```

No cadastro novo (reset):
```js
      await loadAudioOptions();
      _seqState.atd = [];
      seqRender('atd');
```

> Se `openAtdModal` não for `async`, torná-la `async` (ela já usa `await Auth...` em outros pontos do arquivo; confirmar e ajustar a assinatura se preciso).

- [ ] **Step 6: Enviar `audio_sequencia` no `saveServico`**

Em `frontend/config.html`, na função `saveServico` (~linha 901-935): remover a leitura `const som = document.getElementById('atd-som').value || 'chime';` (~linha 908) e incluir `audio_sequencia` no corpo do POST. O `body` (~linha 921) fica:

```js
        body: JSON.stringify({
          id: id || undefined,
          id_pref: id_pref || undefined,
          nome, sigla_geral, sigla_pref, num_ini, num_max, icone,
          audio_sequencia: _seqState.atd
        })
```

> Remover a variável `som` do `JSON.stringify` (não enviar mais). O backend ignora `som` ausente (mantém legado).

- [ ] **Step 7: Carregar e salvar o template global na aba TV**

Em `frontend/config.html`, onde a config de TV é carregada (a função que faz `GET /api/config` e preenche `letreiro`/`vlc_url`), após preencher os campos existentes, adicionar:

```js
      await loadAudioOptions();
      let g = ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'];
      if (cfg && cfg.audio_sequencia) {
        try { const t = JSON.parse(cfg.audio_sequencia); if (Array.isArray(t) && t.length) g = t; } catch (e) {}
      }
      _seqState.global = g;
      seqRender('global');
```

> `cfg` é o objeto retornado por `GET /api/config` nesse trecho; usar o nome de variável já existente ali.

No submit do `tv-form` (onde hoje faz `POST /api/config` com `letreiro` e `vlc_url`), incluir a chave `audio_sequencia` no corpo enviado:

```js
        audio_sequencia: JSON.stringify(_seqState.global)
```

> O `POST /api/config` (`backend/routes/config.js`) faz upsert por chave na tabela `configuracao`, então enviar `audio_sequencia` como string JSON cria/atualiza a linha automaticamente.

- [ ] **Step 8: Verificação manual**

1. Subir o servidor; abrir `http://localhost:8059/config.html` como ADMIN.
2. **Aba TV:** o editor "Sequência de áudio padrão (global)" aparece pré-preenchido; clicar "Testar" toca a sequência de exemplo (TG27, guichê 2); salvar e recarregar mantém o valor.
3. **Aba Serviços:** abrir um serviço; o editor de sequência aparece (vazio = padrão). Montar `dingdong, tributacao, geral, {numero}, guiche, {guiche}`; "Testar" toca; salvar.
4. Reabrir o serviço e confirmar que a sequência foi persistida (GET /api/servicos traz `audio_sequencia`).
5. Chamar uma senha desse serviço e ouvir no painel a sequência customizada (override sobre o global).

- [ ] **Step 9: Rodar a suíte completa**

Run: `npm test`
Expected: todos os testes passam (nenhuma regressão de backend).

- [ ] **Step 10: Commit**

```bash
git add frontend/config.html
git commit -m "feat(audio): editor de sequencia na config (por servico + template global)

Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>"
```

---

## Notas de fechamento

- **Validar `cem` vs `cento`:** ouvir `wave/100.wav` e `wave/cem.wav`. O algoritmo usa `cem` no 100 exato e `100` (esperado: "cento") em 101–999. Se `100.wav` estiver gravado como "cem", trocar para usar outro arquivo ("cento") ou ajustar o mapeamento em `spellNumber` — sem mudar o resto do algoritmo. Ajustar também o teste correspondente se a fonte mudar.
- **Campo `som` legado:** a coluna `atendimento.som` e o `VALID_SOUNDS` continuam existindo no backend (compatibilidade), mas não são mais usados pelo painel. Não precisam ser removidos neste plano.
- **Verificação final ponta-a-ponta:** seguir o checklist manual das Tasks 6 e 7 com o servidor rodando antes de considerar concluído.
```
