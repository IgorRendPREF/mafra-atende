const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, ADMIN_PW, OP_PW } = require('./_testenv');

before(setup);
after(teardown);

test('login succeeds with valid operator credentials', async () => {
  const res = await request(app).post('/api/login').send({ usuario: 'TESTOP', senha: OP_PW });
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.ok(res.body.token);
  assert.equal(res.body.user.funcao, 'operador');
});

test('login fails with wrong password', async () => {
  const res = await request(app).post('/api/login').send({ usuario: 'TESTOP', senha: 'wrong' });
  assert.equal(res.status, 401);
});

test('protected operator endpoint rejects anonymous calls', async () => {
  const res = await request(app).post('/api/senhas/chamar-proxima').send({});
  assert.equal(res.status, 401);
});

test('protected operator endpoint accepts a valid token', async () => {
  const { token, user } = await login('TESTOP', OP_PW);
  const res = await request(app).get(`/api/senhas/espera?usuarioId=${user.id}`).set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body));
});

test('service catalog mutation requires admin', async () => {
  const op = await login('TESTOP', OP_PW);
  const admin = await login('ADMIN', ADMIN_PW);
  const asOp = await request(app).post('/api/servicos').set('Authorization', `Bearer ${op.token}`).send({});
  assert.equal(asOp.status, 403); // authenticated but not admin
  const asAdmin = await request(app).get('/api/servicos').set('Authorization', `Bearer ${admin.token}`);
  assert.equal(asAdmin.status, 200); // admin can read the catalog
});

test('public endpoints stay open', async () => {
  for (const ep of ['/api/atendimentos/publicos', '/api/senhas/ultimas', '/api/senhas/guiches-ativos']) {
    const res = await request(app).get(ep);
    assert.equal(res.status, 200, `${ep} should be public`);
  }
});

test('SSO auto-registra operador e emite token (LAN/localhost)', async () => {
  const res = await request(app).post('/api/auth/sso').send({ username: 'JOAO.SILVA' });
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.ok(res.body.token);
  assert.equal(res.body.user.funcao, 'operador');
});

test('SSO nunca concede acesso de ADMIN', async () => {
  const res = await request(app).post('/api/auth/sso').send({ username: 'ADMIN' });
  assert.equal(res.status, 403);
  assert.equal(res.body.success, false);
});
