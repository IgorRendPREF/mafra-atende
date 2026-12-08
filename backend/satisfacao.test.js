const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, ADMIN_PW } = require('./_testenv');
const { dbRun, dbGet, dbAll } = require('./db-helpers');

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Insert a "called today" operacao row for a senha and return its codigo (operacao_id).
async function seedCalledTicket(senha, { operador = 'TESTOP', guiche = '5', atendimento = null } = {}) {
  const svc = atendimento || (await dbGet("SELECT codigo FROM atendimento ORDER BY codigo ASC LIMIT 1")).codigo;
  const r = await dbRun(
    `INSERT INTO operacao (codigo_operacao, codigo_atendimento, senha, data_impressao, hora_impressao, data_chamada, hora_chamada, codigo_operador_chamada)
     VALUES (2, ?, ?, ?, '090000', ?, '090500', (SELECT codigo FROM operador WHERE nome='TESTOP'))`,
    [svc, senha.toUpperCase(), today(), today()]
  );
  return r.lastID;
}

before(setup);
after(teardown);

// Isolate tests: each shares the one process DB, so reset the volatile tables
// before each test (operators/services/config seeded by setup() stay).
beforeEach(async () => {
  await dbRun("DELETE FROM pesquisa_satisfacao");
  await dbRun("DELETE FROM operacao");
});

test('buscar-senha returns ticket info for a called-today ticket', async () => {
  await seedCalledTicket('TG010');
  const res = await request(app).get('/api/satisfacao/buscar-senha?senha=TG010');
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.ticketInfo.senha, 'TG010');
  assert.ok(res.body.ticketInfo.operacao_id);
});

test('buscar-senha 404s for an unknown / never-called senha', async () => {
  const res = await request(app).get('/api/satisfacao/buscar-senha?senha=ZZ999');
  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
});

test('avaliar stores a rating, then rejects a duplicate for the same ticket', async () => {
  const opId = await seedCalledTicket('TG011');
  const first = await request(app).post('/api/satisfacao/avaliar')
    .send({ senha: 'TG011', operacao_id: opId, operador: 'TESTOP', guiche: '5', nota: 5, comentarios: 'Ótimo' });
  assert.equal(first.status, 200);
  assert.equal(first.body.success, true);
  const stored = await dbGet("SELECT nota FROM pesquisa_satisfacao WHERE codigo_operacao = ?", [opId]);
  assert.equal(stored.nota, 5);

  const dup = await request(app).post('/api/satisfacao/avaliar')
    .send({ senha: 'TG011', operacao_id: opId, operador: 'TESTOP', guiche: '5', nota: 1 });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.success, false);
});

test('buscar-senha 409s (alreadyRated) once a ticket has been rated', async () => {
  const opId = await seedCalledTicket('TG012');
  await request(app).post('/api/satisfacao/avaliar')
    .send({ senha: 'TG012', operacao_id: opId, operador: 'TESTOP', guiche: '5', nota: 4 });
  const res = await request(app).get('/api/satisfacao/buscar-senha?senha=TG012');
  assert.equal(res.status, 409);
  assert.equal(res.body.alreadyRated, true);
});

test('relatorios/satisfacao aggregates totals, average, distribution, and comments', async () => {
  // Seed three called tickets + ratings: notas 5, 4, 2 (two satisfied → 67%).
  const a = await seedCalledTicket('TG020');
  const b = await seedCalledTicket('TG021');
  const c = await seedCalledTicket('TG022');
  await request(app).post('/api/satisfacao/avaliar').send({ senha: 'TG020', operacao_id: a, operador: 'TESTOP', guiche: '5', nota: 5, comentarios: 'Excelente' });
  await request(app).post('/api/satisfacao/avaliar').send({ senha: 'TG021', operacao_id: b, operador: 'TESTOP', guiche: '5', nota: 4, comentarios: '' });
  await request(app).post('/api/satisfacao/avaliar').send({ senha: 'TG022', operacao_id: c, operador: 'TESTOP', guiche: '5', nota: 2, comentarios: 'Demorou' });

  const t = today();
  const res = await request(app).get(`/api/relatorios/satisfacao?data_inicial=${t}&data_final=${t}`).set('Authorization', `Bearer ${(await login('ADMIN', ADMIN_PW)).token}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.resumo.total, 3);
  assert.equal(res.body.resumo.media, 3.7);            // (5+4+2)/3 = 3.67 → 3.7
  assert.equal(res.body.resumo.pct_satisfeito, 67);    // 2 of 3 >= 4
  assert.deepEqual(res.body.distribuicao.map(d => d.nota), [1, 2, 3, 4, 5]);
  const byNota = Object.fromEntries(res.body.distribuicao.map(d => [d.nota, d.total]));
  assert.equal(byNota[5], 1); assert.equal(byNota[4], 1); assert.equal(byNota[2], 1); assert.equal(byNota[1], 0);
  assert.equal(res.body.comentarios.length, 2);
  assert.ok(res.body.por_operador.some(o => o.operador === 'TESTOP' && o.total === 3));
});

test('relatorios/satisfacao service filter accepts comma-separated grouped IDs', async () => {
  // Two services; rate one ticket on each. Filtering by both ids (GERAL+PREF group style) returns both.
  const svcs = await dbAll("SELECT codigo FROM atendimento ORDER BY codigo ASC LIMIT 2");
  const a = await seedCalledTicket('TG030', { atendimento: svcs[0].codigo });
  const b = await seedCalledTicket('TG031', { atendimento: svcs[1].codigo });
  await request(app).post('/api/satisfacao/avaliar').send({ senha: 'TG030', operacao_id: a, operador: 'TESTOP', guiche: '5', nota: 5 });
  await request(app).post('/api/satisfacao/avaliar').send({ senha: 'TG031', operacao_id: b, operador: 'TESTOP', guiche: '5', nota: 3 });

  const t = today();
  const csv = `${svcs[0].codigo},${svcs[1].codigo}`;
  const res = await request(app).get(`/api/relatorios/satisfacao?data_inicial=${t}&data_final=${t}&codigo_atendimento=${csv}`).set('Authorization', `Bearer ${(await login('ADMIN', ADMIN_PW)).token}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.resumo.total, 2);   // both ids matched, not zero

  const single = await request(app).get(`/api/relatorios/satisfacao?data_inicial=${t}&data_final=${t}&codigo_atendimento=${svcs[0].codigo}`).set('Authorization', `Bearer ${(await login('ADMIN', ADMIN_PW)).token}`);
  assert.equal(single.body.resumo.total, 1); // single id still works
});

test('avaliar rejects an out-of-range nota with a 400', async () => {
  const opId = await seedCalledTicket('TG032');
  const res = await request(app).post('/api/satisfacao/avaliar')
    .send({ senha: 'TG032', operacao_id: opId, operador: 'TESTOP', guiche: '5', nota: 7 });
  assert.equal(res.status, 400);
});

test('avaliar is race-safe: concurrent duplicates yield one 200 and one 409', async () => {
  const opId = await seedCalledTicket('TG040');
  const body = { senha: 'TG040', operacao_id: opId, operador: 'TESTOP', guiche: '5', nota: 4 };
  const [r1, r2] = await Promise.all([
    request(app).post('/api/satisfacao/avaliar').send(body),
    request(app).post('/api/satisfacao/avaliar').send(body),
  ]);
  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 409]);
  const rows = await dbAll("SELECT codigo FROM pesquisa_satisfacao WHERE codigo_operacao = ?", [opId]);
  assert.equal(rows.length, 1);
});

test('avaliar ignora operador/guiche do body e usa o dono real da senha', async () => {
  const opId = await seedCalledTicket('TG020', { guiche: '5' });
  const res = await request(app).post('/api/satisfacao/avaliar')
    .send({ senha: 'TG020', operacao_id: 999999, operador: 'VITIMA', guiche: '99', nota: 1 });
  assert.equal(res.status, 200);
  const row = await dbGet("SELECT operador, guiche, codigo_operacao FROM pesquisa_satisfacao WHERE senha = 'TG020'");
  assert.equal(row.operador, 'TESTOP');          // nao 'VITIMA'
  assert.equal(row.codigo_operacao, opId);        // nao 999999
});

test('avaliar 404 para senha que nao foi chamada hoje', async () => {
  const res = await request(app).post('/api/satisfacao/avaliar').send({ senha: 'ZZ999', nota: 5 });
  assert.equal(res.status, 404);
});
