const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, OP_PW } = require('./_testenv');
const { dbGet } = require('./db-helpers');

let token, operadorId, svcId;

before(async () => {
  await setup();
  const l = await login('TESTOP', OP_PW);
  token = l.token;
  operadorId = l.user.id;
  // Seeded service: 'TRIBUTAÇÃO GERAL' (the GERAL variant) — lowest codigo.
  const svc = await dbGet("SELECT codigo FROM atendimento WHERE nome_principal LIKE '%GERAL%' ORDER BY codigo ASC LIMIT 1");
  svcId = svc.codigo;
});
after(teardown);

const auth = () => ({ Authorization: `Bearer ${token}` });
const gerar = () => request(app).post('/api/senhas/gerar').send({ atendimentoId: svcId });
const chamar = (guiche) => request(app).post('/api/senhas/chamar-proxima').set(auth()).send({ operadorId, guiche, atendimentosIds: [svcId] });

test('full flow: gerar → chamar → concluir, classification stored as int', async () => {
  const g = await gerar();
  assert.equal(g.status, 200);
  const senha = g.body.ticket.identificador;

  const c = await chamar('10');
  assert.equal(c.status, 200);
  assert.equal(c.body.ticket.identificador, senha);

  const done = await request(app).post('/api/senhas/concluir').set(auth())
    .send({ ticketId: c.body.ticket.id, classificacao: 'Reclamação/Sugestão' });
  assert.equal(done.status, 200);
  assert.equal(done.body.success, true);

  const op = await dbGet("SELECT classificacao FROM operacao WHERE senha = ? ORDER BY codigo DESC LIMIT 1", [senha]);
  assert.equal(op.classificacao, 4); // Reclamação/Sugestão → 4
});

test('paused guichê is blocked from calling next', async () => {
  await gerar();
  await request(app).post('/api/guiche/pausar').set(auth()).send({ guiche: '20', motivo: 'Teste' });
  const blocked = await chamar('20');
  assert.equal(blocked.status, 409);
  await request(app).post('/api/guiche/retomar').set(auth()).send({ guiche: '20' });
  const ok = await chamar('20');
  assert.equal(ok.status, 200);
});

test('concurrent chamar-proxima never claims the same senha or 500s', async () => {
  await Promise.all([gerar(), gerar(), gerar()]);
  const results = await Promise.all([chamar('31'), chamar('32'), chamar('33')]);
  for (const r of results) assert.notEqual(r.status, 500, 'no transaction 500s');
  const senhas = results.filter(r => r.body && r.body.ticket).map(r => r.body.ticket.identificador);
  assert.equal(new Set(senhas).size, senhas.length, 'all claimed senhas are distinct');
});
