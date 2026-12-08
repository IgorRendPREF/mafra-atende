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
