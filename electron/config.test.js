// electron/config.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { pickConfigPath, parseConfig, DEFAULT_SERVER_URL, instalarRetry } = require('./config');

test('DEFAULT_SERVER_URL aponta para o IP do container, via nginx na porta 80', () => {
  assert.equal(DEFAULT_SERVER_URL, 'http://10.10.10.14');
});

test('pickConfigPath respeita a precedência: local > resources > userData', () => {
  const paths = ['/local/config.json', '/res/config.json', '/user/config.json'];
  const onlyUser = (p) => p === '/user/config.json';
  assert.equal(pickConfigPath(paths, onlyUser), '/user/config.json');
  const localAndUser = (p) => p === '/local/config.json' || p === '/user/config.json';
  assert.equal(pickConfigPath(paths, localAndUser), '/local/config.json');
  assert.equal(pickConfigPath(paths, () => false), null);
});

test('parseConfig mescla com defaults e tolera JSON inválido', () => {
  const defaults = { serverUrl: DEFAULT_SERVER_URL, printerName: '', totemDisplay: null, tvDisplay: null };
  const merged = parseConfig('{"serverUrl":"http://x:8059","printerName":"Elgin i9"}', defaults);
  assert.equal(merged.serverUrl, 'http://x:8059');
  assert.equal(merged.printerName, 'Elgin i9');
  assert.equal(merged.totemDisplay, null);

  const fallback = parseConfig('not json{', defaults);
  assert.deepEqual(fallback, defaults);

  const empty = parseConfig(null, defaults);
  assert.deepEqual(empty, defaults);

  // JSON válido mas não-objeto cai no default
  assert.deepEqual(parseConfig('"hello"', defaults), defaults);
  assert.deepEqual(parseConfig('[1,2,3]', defaults), defaults);
  assert.deepEqual(parseConfig('42', defaults), defaults);
  // string vazia também cai no default
  assert.deepEqual(parseConfig('', defaults), defaults);
});

// Janela falsa: guarda os handlers e deixa dispara-los na mao.
function janelaFake() {
  const handlers = {};
  return {
    carregou: [],
    webContents: { on: (ev, fn) => { handlers[ev] = fn; } },
    loadURL(u) { this.carregou.push(u); },
    disparar: (ev, ...args) => handlers[ev] && handlers[ev](...args),
  };
}

test('instalarRetry tenta de novo antes de cair na tela de configuracao', () => {
  const win = janelaFake();
  let desistiu = 0;
  const agendados = [];
  instalarRetry(win, () => 'http://10.10.10.14/dashboard.html', () => { desistiu++; },
    { tentativas: 3, intervaloMs: 0, timer: (fn) => agendados.push(fn) });

  for (let i = 0; i < 3; i++) win.disparar('did-fail-load', {}, -106, 'sem rede', 'http://10.10.10.14/dashboard.html');
  assert.equal(desistiu, 0, 'nao pode desistir dentro do limite');
  assert.equal(agendados.length, 3);
  agendados.forEach(fn => fn());
  assert.equal(win.carregou.length, 3, 'cada tentativa recarrega a URL');

  win.disparar('did-fail-load', {}, -106, 'sem rede', 'http://10.10.10.14/dashboard.html');
  assert.equal(desistiu, 1, 'na 4a falha abre a tela de configuracao');
});

test('instalarRetry ignora a propria tela de configuracao e zera apos conectar', () => {
  const win = janelaFake();
  let desistiu = 0;
  const agendados = [];
  instalarRetry(win, () => 'http://10.10.10.14/', () => { desistiu++; },
    { tentativas: 1, intervaloMs: 0, timer: (fn) => agendados.push(fn) });

  win.disparar('did-fail-load', {}, -6, 'nao achou', 'file:///C:/app/config-servidor.html');
  assert.equal(desistiu, 0);
  assert.equal(agendados.length, 0, 'a tela de config nao conta como tentativa');

  win.disparar('did-fail-load', {}, -106, 'sem rede', 'http://10.10.10.14/'); // gasta a unica
  win.disparar('did-finish-load');                                            // conectou
  win.disparar('did-fail-load', {}, -106, 'caiu', 'http://10.10.10.14/');      // ciclo novo
  assert.equal(desistiu, 0, 'did-finish-load devolve as tentativas');
});
