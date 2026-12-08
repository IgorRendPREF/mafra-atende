const { test } = require('node:test');
const assert = require('node:assert');
const { spellNumber, spellSigla, buildSequence } = require('./audio-sequence');

test('spellNumber: 0–20 são arquivos diretos', () => {
  assert.deepEqual(spellNumber(0), ['0']);
  assert.deepEqual(spellNumber(7), ['7']);
  assert.deepEqual(spellNumber(10), ['10']);
  assert.deepEqual(spellNumber(15), ['15']);
  assert.deepEqual(spellNumber(20), ['20']);
});

test('spellNumber: 21–99 usam dezena + e + unidade', () => {
  assert.deepEqual(spellNumber(27), ['20', 'e', '7']);
  assert.deepEqual(spellNumber(30), ['30']);
  assert.deepEqual(spellNumber(45), ['40', 'e', '5']);
});

test('spellNumber: centenas', () => {
  assert.deepEqual(spellNumber(100), ['cem']);
  assert.deepEqual(spellNumber(127), ['100', 'e', '20', 'e', '7']);
  assert.deepEqual(spellNumber(300), ['300']);
  assert.deepEqual(spellNumber(327), ['300', 'e', '20', 'e', '7']);
  assert.deepEqual(spellNumber(999), ['900', 'e', '90', 'e', '9']);
});

test('spellNumber: >= 1000 cai em dígito-a-dígito', () => {
  assert.deepEqual(spellNumber(1234), ['1', '2', '3', '4']);
});

test('spellSigla soletra só letras, em minúsculas', () => {
  assert.deepEqual(spellSigla('TG'), ['t', 'g']);
  assert.deepEqual(spellSigla('T1'), ['t']);
  assert.deepEqual(spellSigla(''), []);
});

test('buildSequence: template padrão para TG27 no guichê 2', () => {
  const tokens = ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'];
  const out = buildSequence(tokens, { sigla: 'TG', numero: 27, guiche: 2 });
  assert.deepEqual(out, ['dingdong', 't', 'g', '20', 'e', '7', 'guiche', '2']);
});

test('buildSequence: override com palavras do serviço', () => {
  const tokens = ['dingdong', 'tributacao', 'geral', '{numero}', 'guiche', '{guiche}'];
  const out = buildSequence(tokens, { sigla: 'TG', numero: 5, guiche: 3 });
  assert.deepEqual(out, ['dingdong', 'tributacao', 'geral', '5', 'guiche', '3']);
});

test('buildSequence: guichê não-numérico é sala (retorna "sala")', () => {
  const out = buildSequence(['{guiche}'], { sigla: 'X', numero: 1, guiche: 'sala01' });
  assert.deepEqual(out, ['sala']);
});

test('buildSequence: token desconhecido passa adiante como arquivo', () => {
  assert.deepEqual(buildSequence(['senha'], { sigla: 'X', numero: 1, guiche: 1 }), ['senha']);
});

test('buildSequence: {guiche} de sala (texto) vira ["sala"]', () => {
  assert.deepEqual(buildSequence(['{guiche}'], { sigla: 'X', numero: 1, guiche: 'SALA Protocolo' }), ['sala']);
});

test('buildSequence: token literal "guiche" é pulado em chamada de sala', () => {
  assert.deepEqual(buildSequence(['guiche', '{guiche}'], { sigla: 'X', numero: 1, guiche: 'SALA Protocolo' }), ['sala']);
});

test('buildSequence: chamada de sala com template padrão anuncia só sala', () => {
  const tokens = ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'];
  const out = buildSequence(tokens, { sigla: 'TG', numero: 5, guiche: 'SALA Protocolo' });
  assert.deepEqual(out, ['dingdong', 't', 'g', '5', 'sala']);
});

test('buildSequence: guichê numérico mantém "guiche" + número', () => {
  const tokens = ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'];
  const out = buildSequence(tokens, { sigla: 'TG', numero: 5, guiche: 2 });
  assert.deepEqual(out, ['dingdong', 't', 'g', '5', 'guiche', '2']);
});

test('buildSequence: "Sala 1" toca o clipe sala01', () => {
  assert.deepEqual(buildSequence(['{guiche}'], { sigla: 'X', numero: 1, guiche: 'Sala 1' }), ['sala01']);
});

test('buildSequence: "Sala 3" toca o clipe sala03', () => {
  assert.deepEqual(buildSequence(['{guiche}'], { sigla: 'X', numero: 1, guiche: 'Sala 3' }), ['sala03']);
});

test('buildSequence: sala com template padrão usa sala0N', () => {
  const tokens = ['dingdong', '{sigla}', '{numero}', 'guiche', '{guiche}'];
  const out = buildSequence(tokens, { sigla: 'TG', numero: 5, guiche: 'Sala 2' });
  assert.deepEqual(out, ['dingdong', 't', 'g', '5', 'sala02']);
});
