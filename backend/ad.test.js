const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, ADMIN_PW, OP_PW } = require('./_testenv');

before(setup);
after(teardown);

test('AD endpoints reject anonymous callers (401)', async () => {
  const post = await request(app).post('/api/ad-ou-atendimentos').send({});
  const del = await request(app).delete('/api/ad-ou-atendimentos/1');
  const tc = await request(app).post('/api/ad/test-connection').send({});
  const getMap = await request(app).get('/api/ad-ou-atendimentos');
  const getOus = await request(app).get('/api/ad/ous');
  assert.equal(post.status, 401);
  assert.equal(del.status, 401);
  assert.equal(tc.status, 401);
  assert.equal(getMap.status, 401);
  assert.equal(getOus.status, 401);
});

test('AD admin endpoints reject a non-admin operator (403)', async () => {
  const { token } = await login('TESTOP', OP_PW);
  const post = await request(app).post('/api/ad-ou-atendimentos').set('Authorization', `Bearer ${token}`).send({ ad_ou: 'X', codigo_atendimento: 1 });
  assert.equal(post.status, 403);
  const tc = await request(app).post('/api/ad/test-connection').set('Authorization', `Bearer ${token}`).send({});
  assert.equal(tc.status, 403);
});

test('AD read endpoint accepts an admin token (200)', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  const res = await request(app).get('/api/ad-ou-atendimentos').set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 200);
});

// UPPER() do SQLite é ASCII-only: UPPER('Tributação') = 'TRIBUTAçãO', que nunca casava
// com o 'TRIBUTAÇÃO' vindo do .toUpperCase() do JS. OU acentuada tem que resolver.
test('mapeamento de OU acentuada resolve os servicos do operador', async () => {
  const { dbRun, dbGet } = require('./db-helpers');
  const { getAllowedAtendimentoIds } = require('./access-control');
  const { invalidate } = require('./config-cache');
  const { token } = await login('ADMIN', ADMIN_PW);

  await dbRun("INSERT OR IGNORE INTO configuracao (nome, valor) VALUES ('ad_enabled','1')");
  await dbRun("UPDATE configuracao SET valor='1' WHERE nome='ad_enabled'");
  invalidate();
  await dbRun("INSERT INTO operador (nome, senha, ous) VALUES ('ACENTO.TESTE','x','[\"Tributação\"]')");
  const op = await dbGet("SELECT codigo FROM operador WHERE nome='ACENTO.TESTE'");
  const svc = await dbGet("SELECT codigo FROM atendimento WHERE nome_principal LIKE 'TRIBUTAÇÃO%' ORDER BY codigo LIMIT 1");

  const res = await request(app).post('/api/ad-ou-atendimentos').set('Authorization', `Bearer ${token}`)
    .send({ ad_ou: 'Tributação', codigo_atendimento: svc.codigo });
  assert.equal(res.status, 200);

  const allowed = await getAllowedAtendimentoIds(op.codigo);
  assert.ok(Array.isArray(allowed) && allowed.length > 0, `esperava servicos, veio ${JSON.stringify(allowed)}`);
  assert.ok(allowed.includes(svc.codigo));

  await dbRun("DELETE FROM operador WHERE nome='ACENTO.TESTE'");
  await dbRun("DELETE FROM config_ad_ou_atendimento");
});

// O filtro tem que vir do token, nao de ?usuarioId= na URL.
test('filtro de servicos ignora ?usuarioId= e usa o operador do token', async () => {
  const { dbRun, dbGet } = require('./db-helpers');
  const { invalidate } = require('./config-cache');
  const { token } = await login('ADMIN', ADMIN_PW);

  await dbRun("UPDATE configuracao SET valor='1' WHERE nome='ad_enabled'");
  invalidate();
  const svc = await dbGet("SELECT codigo FROM atendimento ORDER BY codigo LIMIT 1");
  await request(app).post('/api/ad-ou-atendimentos').set('Authorization', `Bearer ${token}`)
    .send({ ad_ou: 'SoAdmin', codigo_atendimento: svc.codigo });
  await dbRun("INSERT INTO operador (nome, senha, ous) VALUES ('SEM.OU','x','[]')");
  const semOu = await dbGet("SELECT codigo FROM operador WHERE nome='SEM.OU'");

  // ADMIN com o id de um operador sem OU na query: o token manda, ADMIN ve tudo.
  const res = await request(app).get(`/api/atendimentos/agrupados?usuarioId=${semOu.codigo}`)
    .set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 200);
  assert.ok(res.body.length > 0, 'ADMIN deveria ver servicos apesar do usuarioId na URL');

  await dbRun("DELETE FROM operador WHERE nome='SEM.OU'");
  await dbRun("DELETE FROM config_ad_ou_atendimento");
});
