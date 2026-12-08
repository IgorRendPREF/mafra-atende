const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown } = require('./_testenv');

before(setup);
after(teardown);

test('login is rate limited within 11 attempts from the same IP', async () => {
  // node --test runs each file in its own process, so this limiter counter starts fresh.
  const statuses = [];
  for (let i = 0; i < 11; i++) {
    const r = await request(app).post('/api/login').send({ usuario: 'nobody', senha: 'x' });
    statuses.push(r.status);
  }
  assert.notEqual(statuses[0], 429, 'first attempt must not be rate limited');
  assert.ok(statuses.includes(429), 'a 429 must appear within 11 attempts');
});
