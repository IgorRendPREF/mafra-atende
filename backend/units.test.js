const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { setup, teardown } = require('./_testenv');
const { corSafe } = require('./utils/format');
const { getAllowedAtendimentoIds } = require('./access-control');
const { invalidate: invalidateConfigCache } = require('./config-cache');
const { dbRun, dbGet } = require('./db-helpers');

before(setup);
after(teardown);

test('corSafe lowercases names and guards null', () => {
  assert.equal(corSafe('VERMELHO'), 'vermelho');
  assert.equal(corSafe('AMARELO'), 'amarelo');
  assert.equal(corSafe(null), 'cinza');
  assert.equal(corSafe(undefined), 'cinza');
});

test('getAllowedAtendimentoIds returns null when AD is disabled', async () => {
  // Default seed has no ad_enabled config → treated as disabled.
  const op = await dbGet("SELECT codigo FROM operador WHERE nome = 'TESTOP'");
  assert.equal(await getAllowedAtendimentoIds(op.codigo), null);
});

test('getAllowedAtendimentoIds: admin → null, mapped OUs → ids, no OUs → []', async () => {
  // Enable AD and set up an OU→service mapping.
  await dbRun("INSERT OR REPLACE INTO configuracao (nome, valor) VALUES ('ad_enabled', '1')");
  invalidateConfigCache(); // raw SQL write bypasses the route, so drop the cached config (60s TTL) ourselves
  const svc = await dbGet("SELECT codigo FROM atendimento ORDER BY codigo ASC LIMIT 1");
  await dbRun("INSERT OR IGNORE INTO config_ad_ou_atendimento (ad_ou, codigo_atendimento) VALUES ('FINANCAS', ?)", [svc.codigo]);

  // Admin → null (no restriction)
  const admin = await dbGet("SELECT codigo FROM operador WHERE UPPER(nome) = 'ADMIN'");
  assert.equal(await getAllowedAtendimentoIds(admin.codigo), null);

  // Operator with a mapped OU → [svc.codigo]
  await dbRun("UPDATE operador SET ous = ? WHERE nome = 'TESTOP'", [JSON.stringify(['FINANCAS'])]);
  const op = await dbGet("SELECT codigo FROM operador WHERE nome = 'TESTOP'");
  assert.deepEqual(await getAllowedAtendimentoIds(op.codigo), [svc.codigo]);

  // Operator with no OUs → [] (sees nothing)
  await dbRun("UPDATE operador SET ous = '[]' WHERE nome = 'TESTOP'");
  assert.deepEqual(await getAllowedAtendimentoIds(op.codigo), []);
});
