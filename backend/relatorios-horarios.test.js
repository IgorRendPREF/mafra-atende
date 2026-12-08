const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, ADMIN_PW } = require('./_testenv');
const { dbGet, dbRun } = require('./db-helpers');

before(setup);
after(teardown);
beforeEach(async () => { await dbRun("DELETE FROM operacao"); });

test('relatorios/horarios buckets called tickets by hour and weekday (zero-filled)', async () => {
  const svc = (await dbGet("SELECT codigo FROM atendimento ORDER BY codigo ASC LIMIT 1")).codigo;
  const d = '2026-06-10';
  const ins = (hora) => dbRun(
    `INSERT INTO operacao (codigo_operacao, codigo_atendimento, senha, data_impressao, hora_impressao, data_chamada, hora_chamada)
     VALUES (1, ?, 'X', ?, ?, ?, ?)`,
    [svc, d, hora, d, hora]
  );
  await ins('083000'); // 08h
  await ins('083500'); // 08h
  await ins('143000'); // 14h

  const res = await request(app).get(`/api/relatorios/horarios?data_inicial=${d}&data_final=${d}`).set('Authorization', `Bearer ${(await login('ADMIN', ADMIN_PW)).token}`);
  assert.equal(res.status, 200);

  assert.equal(res.body.por_hora.length, 24);
  const byHora = Object.fromEntries(res.body.por_hora.map(h => [h.hora, h.total]));
  assert.equal(byHora[8], 2);
  assert.equal(byHora[14], 1);
  assert.equal(byHora[0], 0);

  assert.equal(res.body.por_dia_semana.length, 7);
  const dow = new Date(d + 'T12:00:00').getDay(); // 0=Sun, matches SQLite strftime('%w')
  const byDow = Object.fromEntries(res.body.por_dia_semana.map(x => [x.dow, x.total]));
  assert.equal(byDow[dow], 3);
});
