// Test harness — imported first by every *.test.js file. NOT a test file itself.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Unique throwaway DB per process. Pre-create it empty so db.js does not copy the
// legacy database over it (db.js only copies when the target file does not exist).
const TMP_DB = path.join(os.tmpdir(), `mafra-test-${process.pid}-${crypto.randomBytes(4).toString('hex')}.db`);
fs.writeFileSync(TMP_DB, '');
process.env.MAFRA_DB_PATH = TMP_DB;

const bcrypt = require('bcryptjs');
const { app } = require('./index');          // require.main !== module here → no listen/TCP/cron
const { db, initDb } = require('./db');
const { dbRun } = require('./db-helpers');
const request = require('supertest');

const ADMIN_PW = 'test-admin-pw';
const OP_PW = 'test-op-pw';

// Create schema + seed, then install known credentials. ADMIN is seeded by initDb()
// with an unknown bcrypt hash, so we overwrite it with a known one; TESTOP is a fresh
// regular operator. Both let us obtain tokens without knowing the seed secrets.
async function setup() {
  await initDb();
  const adminHash = await bcrypt.hash(ADMIN_PW, 10);
  await dbRun("UPDATE operador SET senha = ? WHERE UPPER(nome) = 'ADMIN'", [adminHash]);
  const opHash = await bcrypt.hash(OP_PW, 10);
  await dbRun("INSERT OR IGNORE INTO operador (nome, senha, ous) VALUES ('TESTOP', ?, '[]')", [opHash]);
}

function teardown() {
  try { db.close(); } catch (e) { /* ignore */ }
  try { fs.unlinkSync(TMP_DB); } catch (e) { /* ignore */ }
}

// Log in and return { token, user }. Throws if login fails.
async function login(usuario, senha) {
  const res = await request(app).post('/api/login').send({ usuario, senha });
  if (res.status !== 200 || !res.body.token) {
    throw new Error(`login failed for ${usuario}: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

module.exports = { app, request, setup, teardown, login, ADMIN_PW, OP_PW };
