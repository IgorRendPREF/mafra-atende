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
