const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { app, request, setup, teardown, login, OP_PW } = require('./_testenv');
const { dbGet } = require('./db-helpers');

let token, operadorId, svcId;
before(async () => {
  await setup();
  const l = await login('TESTOP', OP_PW); token = l.token; operadorId = l.user.id;
  const svc = await dbGet("SELECT codigo FROM atendimento WHERE nome_principal LIKE '%GERAL%' ORDER BY codigo ASC LIMIT 1");
  svcId = svc.codigo;
});
after(teardown);
const auth = () => ({ Authorization: `Bearer ${token}` });

test('chamar-proxima devolve observacao no ticket', async () => {
  await request(app).post('/api/senhas/gerar').send({ atendimentoId: svcId });
  const res = await request(app).post('/api/senhas/chamar-proxima').set(auth())
    .send({ operadorId, guiche: 'SALA Protocolo', atendimentosIds: [svcId], observacao: '3a sala a direita' });
  assert.equal(res.status, 200);
  assert.equal(res.body.ticket.observacao, '3a sala a direita');
});

test('chamar-proxima sem observacao devolve string vazia', async () => {
  await request(app).post('/api/senhas/gerar').send({ atendimentoId: svcId });
  const res = await request(app).post('/api/senhas/chamar-proxima').set(auth())
    .send({ operadorId, guiche: 5, atendimentosIds: [svcId] });
  assert.equal(res.body.ticket.observacao, '');
});

test('chamar-novamente devolve a observacao recebida', async () => {
  await request(app).post('/api/senhas/gerar').send({ atendimentoId: svcId });
  const c = await request(app).post('/api/senhas/chamar-proxima').set(auth())
    .send({ operadorId, guiche: 'SALA 2', atendimentosIds: [svcId], observacao: 'fundo do corredor' });
  const rep = await request(app).post('/api/senhas/chamar-novamente').set(auth())
    .send({ ticketId: c.body.ticket.id, observacao: 'fundo do corredor' });
  assert.equal(rep.status, 200);
  assert.equal(rep.body.ticket.observacao, 'fundo do corredor');
});
