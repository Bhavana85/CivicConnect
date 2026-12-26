/**
 * CivicConnect: the ward or sector a new citizen gives at sign-up.
 *
 * Required and validated on the server, stored with the account, shown only to its owner,
 * restricting nothing, and never changing the generic sign-up reply.
 */

require('./helpers/env');
process.env.TRUST_PROXY = 'loopback';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');
const { fakeSender, installDefaultSender } = require('./helpers/email');
const emailSender = require('../src/services/emailSender');
const { AREA_NUMBER, AREA_TYPES } = require('../src/config/limits');

let server; let baseUrl; let counter = 0;
const HEADERS = { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' };
function call(p, { method = 'GET', body, cookie } = {}) {
  counter += 1;
  return fetch(`${baseUrl}${p}`, {
    method,
    headers: { ...HEADERS, 'X-Forwarded-For': `198.21.${Math.floor(counter / 250)}.${counter % 250}`, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const register = (body) => call('/api/auth/register', { method: 'POST', body });
const snapshot = async (r) => ({ status: r.status, body: await r.text() });
function account(overrides = {}) {
  counter += 1;
  return {
    full_name: 'Area Tester', email: `area${counter}-cctest@gmail.com`, phone: String(6500000000 + counter),
    password: `Tt1!${crypto.randomBytes(8).toString('hex')}`, area_type: 'ward', ward_number: 12, ...overrides,
  };
}
const row = (email) => db.store.users.find((u) => u.email === email);

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });
test.afterEach(() => installDefaultSender());

test('both a ward and a sector are accepted and stored', async () => {
  for (const [area_type, ward_number] of [['ward', 12], ['sector', 45]]) {
    const details = account({ area_type, ward_number });
    assert.equal((await register(details)).status, 202);
    assert.equal(row(details.email).area_type, area_type);
    assert.equal(row(details.email).ward_number, ward_number);
  }
});

test('the choice of ward or sector is required', async () => {
  for (const area_type of [undefined, null, '', 'zone', 'Ward', 'SECTOR', ['ward'], 1]) {
    const details = account({ area_type });
    const response = await register(details);
    assert.equal(response.status, 400, JSON.stringify(area_type));
    assert.equal((await response.json()).code, 'AREA_TYPE_REQUIRED');
    assert.equal(row(details.email), undefined, 'nothing is created');
  }
});

test('the number must be a positive whole number within the technical limit', async () => {
  for (const ward_number of [undefined, null, '', '12', 0, -3, 1.5, AREA_NUMBER.max + 1, 1e12, true, [5]]) {
    const details = account({ ward_number });
    const response = await register(details);
    assert.equal(response.status, 400, JSON.stringify(ward_number));
    const body = await response.json();
    assert.equal(body.code, 'AREA_NUMBER_INVALID');
    assert.equal(body.min, AREA_NUMBER.min);
    assert.equal(body.max, AREA_NUMBER.max);
    assert.equal(row(details.email), undefined);
  }
  for (const ward_number of [AREA_NUMBER.min, AREA_NUMBER.max]) {
    assert.equal((await register(account({ ward_number }))).status, 202);
  }
});

test('the limit is set in one place', () => {
  assert.deepEqual(AREA_TYPES, ['ward', 'sector']);
  assert.ok(AREA_NUMBER.min === 1 && Number.isInteger(AREA_NUMBER.max));
  // the sign-up page holds no copy of the upper limit
  const page = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'app', 'login', 'page.tsx'), 'utf8');
  assert.ok(!page.includes(String(AREA_NUMBER.max)));
});

test('new and existing emails get the identical reply, valid or not', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  for (const overrides of [{}, { area_type: 'sector' }, { area_type: 'x' }, { ward_number: 0 }]) {
    const fresh = await snapshot(await register(account(overrides)));
    const existing = await snapshot(await register(account({ ...overrides, email: 'citizen-cctest@gmail.com' })));
    assert.deepEqual(existing, fresh, JSON.stringify(overrides));
  }
});

test('signing up again never changes an existing account\'s area', async () => {
  const citizen = db.store.users.find((u) => u.email === 'citizen-cctest@gmail.com');
  const before = { area_type: citizen.area_type, ward_number: citizen.ward_number };
  assert.equal((await register(account({ email: citizen.email, area_type: 'sector', ward_number: 999 }))).status, 202);
  assert.deepEqual({ area_type: citizen.area_type, ward_number: citizen.ward_number }, before);
});

test('an account without it keeps working, and shows a null type', async () => {
  const citizen = db.store.users.find((u) => u.id === 2); // the fixture has a number and no type
  const me = await (await call('/api/auth/me', { cookie: sessionCookie(2) })).json();
  assert.equal(me.user.area_type, null);
  assert.equal(me.user.ward_number, citizen.ward_number);
});

test('only the owner ever receives it, and it restricts nothing', async () => {
  db.store.users.push({
    id: 9601, full_name: 'Sector Person', email: 'sector9601-cctest@gmail.com', phone: '6599999601', password_hash: 'x',
    ward_number: 877, area_type: 'sector', preferred_lang: 'en', is_verified: false, role: 'citizen', is_active: true,
    token_version: 0, email_verified_at: new Date().toISOString(), signup_pending: false, created_at: new Date().toISOString(),
  });
  const cookie = sessionCookie(9601);
  const own = await (await call('/api/auth/me', { cookie })).json();
  assert.equal(own.user.area_type, 'sector');

  // Sees complaints of other wards, comments on and supports one.
  const list = await (await call('/api/reports?include_mine=1&limit=100', { cookie })).json();
  const other = list.reports.find((r) => r.ward_number === 73 && r.status === 'RESOLVED');
  assert.ok(other, 'a complaint from another ward is listed');
  assert.equal((await call(`/api/reports/${other.id}/comments`, { method: 'POST', cookie, body: { body: 'Seen' } })).status, 201);
  assert.ok((await call(`/api/reports/${other.id}/support`, { method: 'POST', cookie })).status < 300);

  // Nothing public carries the area of a person.
  for (const url of [`/api/reports/${other.id}/comments`, `/api/reports/${other.id}`, '/api/reports', '/api/forum']) {
    const text = await (await call(url)).text();
    assert.ok(!text.includes('area_type') && !text.includes('877'), url);
  }
});

test('migration 014 adds the column and docker-compose mounts it', () => {
  const root = path.join(__dirname, '..', '..');
  const sql = fs.readFileSync(path.join(root, 'database', 'migrations', '014_user_area_type.sql'), 'utf8');
  assert.match(sql, /ADD COLUMN IF NOT EXISTS area_type VARCHAR\(6\)/);
  assert.match(sql, /area_type IN \('ward', 'sector'\)/);
  assert.ok(!sql.includes(String(AREA_NUMBER.max)), 'no upper limit in the database');
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /014_user_area_type\.sql:\/docker-entrypoint-initdb\.d\/03_014_user_area_type\.sql:ro/);
});
