const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, ADMIN_PW } = require('./_testenv');
const { dbGet, dbAll, dbRun } = require('./db-helpers');

before(setup);
after(teardown);
beforeEach(async () => {
  await dbRun("DELETE FROM atendimento WHERE nome_principal LIKE 'XSSTEST%'");
  await dbRun("DELETE FROM fila_senha");
  await dbRun("DELETE FROM operacao");
});

test('POST /servicos sanitizes a malicious icone to the default', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  const res = await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTEST', sigla_geral: 'XT', sigla_pref: 'XP', num_ini: 1, num_max: 99, icone: '"><img src=x onerror=alert(1)>' });
  assert.equal(res.status, 200);
  const row = await dbGet("SELECT icone FROM atendimento WHERE nome_principal = 'XSSTEST GERAL'");
  assert.equal(row.icone, 'fa-solid fa-ticket'); // injection rejected → default
});

test('POST /servicos keeps a valid FontAwesome icone', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTEST2', sigla_geral: 'X2', sigla_pref: 'XP2', num_ini: 1, num_max: 99, icone: 'fa-solid fa-car' });
  const row = await dbGet("SELECT icone FROM atendimento WHERE nome_principal = 'XSSTEST2 GERAL'");
  assert.equal(row.icone, 'fa-solid fa-car');
});

test('legacy /e-painel imp prints sequential, distinct ticket numbers', async () => {
  const svc = await dbGet("SELECT codigo FROM atendimento WHERE nome_principal LIKE '%GERAL%' ORDER BY codigo ASC LIMIT 1");
  const r1 = await request(app).get(`/e-painel?acao=imp&atd=${svc.codigo}`);
  const r2 = await request(app).get(`/e-painel?acao=imp&atd=${svc.codigo}`);
  assert.equal(r1.status, 200);
  assert.match(r1.text, /^impressao: /);
  assert.match(r2.text, /^impressao: /);
  const rows = await dbAll("SELECT senha FROM fila_senha WHERE codigo_atendimento = ? ORDER BY numero", [svc.codigo]);
  assert.equal(rows.length, 2);
  assert.equal(new Set(rows.map(r => r.senha)).size, 2); // distinct (no duplicate #1)
});

test('POST /servicos rejects a sigla already used by another service', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTEST3', sigla_geral: 'X3', sigla_pref: 'X3P', num_ini: 1, num_max: 99 });
  const res = await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTEST4', sigla_geral: 'X3', sigla_pref: 'X4P', num_ini: 1, num_max: 99 });
  assert.equal(res.status, 400);
  const rows = await dbAll("SELECT codigo FROM atendimento WHERE nome_principal LIKE 'XSSTEST4%'");
  assert.equal(rows.length, 0); // nada gravado: par inteiro recusado
});

test('POST /servicos rejects num_ini > num_max and equal siglas', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  const bad = await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTEST5', sigla_geral: 'X5', sigla_pref: 'X5P', num_ini: 500, num_max: 100 });
  assert.equal(bad.status, 400);
  const same = await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTEST6', sigla_geral: 'X6', sigla_pref: 'X6', num_ini: 1, num_max: 99 });
  assert.equal(same.status, 400);
  const rows = await dbAll("SELECT codigo FROM atendimento WHERE nome_principal LIKE 'XSSTEST5%' OR nome_principal LIKE 'XSSTEST6%'");
  assert.equal(rows.length, 0);
});

test('POST /servicos still updates an existing pair (sigla propria nao colide)', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTEST7', sigla_geral: 'X7', sigla_pref: 'X7P', num_ini: 1, num_max: 99 });
  const g = await dbGet("SELECT codigo FROM atendimento WHERE nome_principal = 'XSSTEST7 GERAL'");
  const p = await dbGet("SELECT codigo FROM atendimento WHERE nome_principal = 'XSSTEST7 PREFERENCIAL'");
  const res = await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ id: g.codigo, id_pref: p.codigo, nome: 'XSSTEST7', sigla_geral: 'X7', sigla_pref: 'X7P', num_ini: 1, num_max: 50 });
  assert.equal(res.status, 200);
  const row = await dbGet("SELECT contador_maximo FROM atendimento WHERE codigo = ?", [g.codigo]);
  assert.equal(String(row.contador_maximo), '50');
});

test('DELETE /servicos limpa dependentes e nao deixa senha pendente orfa', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTEST8', sigla_geral: 'X8', sigla_pref: 'X8P', num_ini: 1, num_max: 99 });
  const g = await dbGet("SELECT codigo FROM atendimento WHERE nome_principal = 'XSSTEST8 GERAL'");
  await request(app).get(`/e-painel?acao=imp&atd=${g.codigo}`); // gera uma senha pendente

  const res = await request(app).delete(`/api/servicos/${g.codigo}`).set('Authorization', `Bearer ${token}`);
  assert.equal(res.status, 200);

  const restantes = await dbAll("SELECT codigo FROM atendimento WHERE nome_principal LIKE 'XSSTEST8%'");
  assert.equal(restantes.length, 0); // par inteiro removido
  const orfas = await dbAll(
    "SELECT f.codigo FROM fila_senha f LEFT JOIN atendimento a ON f.codigo_atendimento = a.codigo WHERE a.codigo IS NULL AND f.excluido = 0"
  );
  assert.equal(orfas.length, 0); // nenhuma pendente inalcancavel
  const hist = await dbAll("SELECT codigo FROM operacao WHERE codigo_atendimento = ?", [g.codigo]);
  assert.equal(hist.length, 1); // historico preservado
});

test('relatorios exigem token', async () => {
  const semToken = await request(app).get('/api/relatorios/geral?data_inicial=2020-01-01&data_final=2030-01-01');
  assert.equal(semToken.status, 401);
  const { token } = await login('ADMIN', ADMIN_PW);
  const comToken = await request(app).get('/api/relatorios/geral?data_inicial=2020-01-01&data_final=2030-01-01')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(comToken.status, 200);
});

test('POST /servicos preserva o som quando o campo nao vem no body', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTEST9', sigla_geral: 'X9', sigla_pref: 'X9P', num_ini: 1, num_max: 99, som: 'bell' });
  const g = await dbGet("SELECT codigo, som FROM atendimento WHERE nome_principal = 'XSSTEST9 GERAL'");
  assert.equal(g.som, 'bell');
  const p = await dbGet("SELECT codigo FROM atendimento WHERE nome_principal = 'XSSTEST9 PREFERENCIAL'");
  // o modal nao tem campo de som: a edicao seguinte nao manda 'som'
  await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ id: g.codigo, id_pref: p.codigo, nome: 'XSSTEST9', sigla_geral: 'X9', sigla_pref: 'X9P', num_ini: 1, num_max: 50 });
  const depois = await dbGet("SELECT som FROM atendimento WHERE codigo = ?", [g.codigo]);
  assert.equal(depois.som, 'bell'); // nao voltou pra 'chime'
});

test('POST /servicos recusa nome-base que ja existe', async () => {
  const { token } = await login('ADMIN', ADMIN_PW);
  await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTESTA', sigla_geral: 'XA', sigla_pref: 'XAP', num_ini: 1, num_max: 99 });
  const dup = await request(app).post('/api/servicos').set('Authorization', `Bearer ${token}`)
    .send({ nome: 'XSSTESTA', sigla_geral: 'XB', sigla_pref: 'XBP', num_ini: 1, num_max: 99 });
  assert.equal(dup.status, 400);
  const rows = await dbAll("SELECT codigo FROM atendimento WHERE nome_principal LIKE 'XSSTESTA%'");
  assert.equal(rows.length, 2); // so o par original
});

test('GET /config esconde ad_* de quem nao e admin', async () => {
  const { dbRun } = require('./db-helpers');
  await dbRun("INSERT OR IGNORE INTO configuracao (nome, valor) VALUES ('ad_domain','exemplo.local')");
  await dbRun("INSERT OR IGNORE INTO configuracao (nome, valor) VALUES ('ad_service_password','segredo')");
  const anon = await request(app).get('/api/config');
  assert.equal(anon.status, 200);
  assert.equal(Object.keys(anon.body).filter(k => k.startsWith('ad_')).length, 0);
  const { token } = await login('ADMIN', ADMIN_PW);
  const adm = await request(app).get('/api/config').set('Authorization', `Bearer ${token}`);
  assert.ok(Object.keys(adm.body).some(k => k.startsWith('ad_')));
  assert.equal(adm.body.ad_service_password, undefined); // senha nunca sai
});
