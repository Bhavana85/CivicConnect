/**
 * CivicConnect: what signed-out visitors can learn from /api/reports/nearby.
 *
 * Signed-out visitors get coordinates rounded to 3 decimals, no address text, and a distance
 * and radius filter measured to the rounded point. Signed-in users see exact values.
 * The in-memory path is tested directly; the PostgreSQL query is checked with a stubbed database
 * (and run for real against a throwaway PostGIS database in the browser test run).
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const express = require('express');
const { sessionCookie } = require('./helpers/session');

const SRC = path.join(__dirname, '..', 'src');
const DB_PATH = path.join(SRC, 'models', 'db.js');
const ROUTER_PATH = path.join(SRC, 'routes', 'reports.js');
const DB_DEPENDENTS = [
  ROUTER_PATH,
  path.join(SRC, 'models', 'userStore.js'),
  path.join(SRC, 'middleware', 'authMiddleware.js'),
];
const USER = 'aaaaaaaa-0000-0000-0000-000000000001';

function installDb(fake) {
  const previous = require.cache[DB_PATH];
  const stub = new Module(DB_PATH, null);
  stub.filename = DB_PATH;
  stub.loaded = true;
  stub.exports = fake;
  require.cache[DB_PATH] = stub;
  DB_DEPENDENTS.forEach((dependent) => delete require.cache[dependent]);
  return () => {
    if (previous) require.cache[DB_PATH] = previous;
    else delete require.cache[DB_PATH];
    DB_DEPENDENTS.forEach((dependent) => delete require.cache[dependent]);
  };
}

async function withApi(fake, run) {
  const restore = installDb(fake);
  const app = express();
  app.use(express.json());
  app.use('/api/reports', require(ROUTER_PATH));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const nearby = (cookie, query = 'lat=16.18&lng=75.7&radius=5000') => fetch(
    `http://127.0.0.1:${server.address().port}/api/reports/nearby?${query}`,
    { headers: cookie ? { Cookie: cookie } : {} },
  );
  try { await run(nearby); } finally {
    await new Promise((resolve) => server.close(resolve));
    restore();
  }
}

const decimals = (n) => (String(n).split('.')[1] || '').length;

test('in-memory: signed-out visitors get rounded coordinates and no address', async () => {
  const exact = { lat: 16.1827439, lng: 75.6984215 };
  const store = {
    users: [{ id: USER, role: 'citizen', is_active: true, token_version: 0, email_verified_at: new Date() }],
    reports: [{
      id: 1, user_id: USER, status: 'IN_PROGRESS', title: 'Pothole', category: 'pothole',
      address_text: '12 Station Road, Bagalkot', ...exact, upvotes: 0,
    }, {
      id: 2, user_id: USER, status: 'SUBMITTED', title: 'Hidden', category: 'pothole',
      address_text: 'Private', ...exact, upvotes: 0,
    }],
  };
  await withApi({ isInMemory: true, store, async query() { return { rows: [] }; } }, async (nearby) => {
    const anonymous = (await (await nearby()).json()).reports;
    assert.equal(anonymous.length, 1, 'only public statuses');
    assert.equal('address_text' in anonymous[0], false);
    assert.equal(anonymous[0].lat, 16.183);
    assert.equal(anonymous[0].lng, 75.698);
    assert.ok(decimals(anonymous[0].lat) <= 3 && decimals(anonymous[0].lng) <= 3);
    assert.equal('user_id' in anonymous[0], false);

    const signedIn = (await (await nearby(sessionCookie(USER))).json()).reports;
    assert.equal(signedIn[0].address_text, '12 Station Road, Bagalkot');
    assert.equal(signedIn[0].lat, exact.lat);
  });
});

test('PostgreSQL: the signed-out query rounds, hides the address and measures from the rounded point', async () => {
  const queries = [];
  const fake = {
    isInMemory: false,
    async query(text, params = []) {
      if (/FROM users WHERE id = \$1/i.test(text)) {
        return { rows: [{ id: params[0], role: 'citizen', is_active: true, token_version: 0, email_verified_at: new Date() }] };
      }
      queries.push(text);
      return { rows: [{ id: 'r1', lat: '16.183', lng: '75.698', distance_m: 120, status: 'VERIFIED' }] };
    },
  };
  await withApi(fake, async (nearby) => {
    const anonymous = await (await nearby()).json();
    const sql = queries.at(-1);
    assert.ok(!/address_text/.test(sql), 'the address is not even selected');
    assert.match(sql, /ROUND\(ST_Y\(location::geometry\)::numeric, 3\)/);
    assert.match(sql, /ROUND\(ST_X\(location::geometry\)::numeric, 3\)/);
    assert.match(sql, /ST_DWithin\(rounded_point,/);
    assert.match(sql, /ST_Distance\(rounded_point,/);
    assert.ok(!/ST_DWithin\(location,/.test(sql), 'the radius must not use the exact location');
    assert.ok(!/ST_Distance\(location,/.test(sql), 'the distance must not use the exact location');
    assert.equal(typeof anonymous.reports[0].lat, 'number');

    await (await nearby(sessionCookie(USER))).json();
    const signedInSql = queries.at(-1);
    assert.match(signedInSql, /address_text/);
    assert.match(signedInSql, /ST_DWithin\(location,/);
  });
});

test('nearby still rejects bad input before touching the database', async () => {
  let touched = false;
  await withApi({ isInMemory: false, async query() { touched = true; return { rows: [] }; } }, async (nearby) => {
    assert.equal((await nearby(null, 'lat=abc&lng=75')).status, 400);
    assert.equal((await nearby(null, 'lat=16&lng=75&radius=999999999')).status, 400);
    assert.equal(touched, false);
  });
});
