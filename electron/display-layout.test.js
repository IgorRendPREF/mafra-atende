// electron/display-layout.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { chooseDisplays } = require('./display-layout');

const d = (id) => ({ id, bounds: { x: 0, y: 0, width: 1920, height: 1080 } });

test('default: totem no primário, tv no não-primário', () => {
  const displays = [d(10), d(20)];
  const r = chooseDisplays({ displays, primaryDisplayId: 10, config: {} });
  assert.equal(r.totem.id, 10);
  assert.equal(r.tv.id, 20);
});

test('um monitor só: tv é null (totem-only)', () => {
  const displays = [d(10)];
  const r = chooseDisplays({ displays, primaryDisplayId: 10, config: {} });
  assert.equal(r.totem.id, 10);
  assert.equal(r.tv, null);
});

test('índices do config sobrescrevem o padrão', () => {
  const displays = [d(10), d(20)];
  const r = chooseDisplays({ displays, primaryDisplayId: 10, config: { totemDisplay: 1, tvDisplay: 0 } });
  assert.equal(r.totem.id, 20);
  assert.equal(r.tv.id, 10);
});

test('índice inválido no config volta ao padrão', () => {
  const displays = [d(10), d(20)];
  const r = chooseDisplays({ displays, primaryDisplayId: 10, config: { totemDisplay: 5, tvDisplay: 9 } });
  assert.equal(r.totem.id, 10);
  assert.equal(r.tv.id, 20);
});

test('override exige AMBOS os índices — só um cai no padrão', () => {
  const displays = [d(10), d(20)];
  const r = chooseDisplays({ displays, primaryDisplayId: 10, config: { totemDisplay: 1 } });
  assert.equal(r.totem.id, 10);
  assert.equal(r.tv.id, 20);
});
