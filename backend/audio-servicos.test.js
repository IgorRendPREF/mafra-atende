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
