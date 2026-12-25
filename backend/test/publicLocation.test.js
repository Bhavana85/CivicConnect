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
  const get = (route, cookie) => fetch(
    `http://127.0.0.1:${server.address().port}/api/reports${route}`,
    { headers: cookie ? { Cookie: cookie } : {} },
  );
  try { await run(nearby, get); } finally {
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

// ── GET /api/reports and GET /api/reports/:id ────────────────────────────────

const OFFICER = 'bbbbbbbb-0000-0000-0000-000000000002';
const OTHER = 'cccccccc-0000-0000-0000-000000000003';
const EXACT = { lat: 16.1827439, lng: 75.6984215 };

function listStore() {
  return {
    users: [
      { id: USER, role: 'citizen', is_active: true, token_version: 0, email_verified_at: new Date() },
      { id: OFFICER, role: 'government', is_active: true, token_version: 0 },
      { id: OTHER, role: 'citizen', is_active: true, token_version: 0, email_verified_at: new Date() },
    ],
    reports: [{
      id: 1, user_id: OTHER, status: 'VERIFIED', title: 'Pothole', category: 'pothole', priority: 'HIGH', ward_number: 5,
      address_text: '12 Station Road, Bagalkot', ...EXACT, upvotes: 0, created_at: '2026-01-01T00:00:00Z',
    }, {
      id: 2, user_id: OTHER, status: 'RESOLVED', title: 'Garbage', category: 'garbage', priority: 'LOW', ward_number: 6,
      address_text: 'Market Yard', lat: 16.2, lng: 75.7, upvotes: 0, created_at: '2026-01-02T00:00:00Z',
    }],
    report_status_history: [],
  };
}
const inMemory = () => ({ isInMemory: true, store: listStore(), async query() { return { rows: [] }; } });

test('list: signed-out visitors get rounded coordinates, no address, and a flag', async () => {
  await withApi(inMemory(), async (_nearby, get) => {
    const { reports } = await (await get('/')).json();
    assert.equal(reports.length, 2);
    for (const r of reports) {
      assert.equal('address_text' in r, false);
      assert.equal(r.location_approximate, true);
      assert.ok(decimals(r.lat) <= 3 && decimals(r.lng) <= 3);
    }
    const first = reports.find((r) => r.id === 1);
    assert.equal(first.lat, 16.183);
    assert.equal(first.lng, 75.698);
    assert.ok(!JSON.stringify(reports).includes('Station Road'));
  });
});

test('list: signed-in citizens and staff keep exact values', async () => {
  await withApi(inMemory(), async (_nearby, get) => {
    for (const who of [USER, OFFICER]) {
      const { reports } = await (await get('/', sessionCookie(who))).json();
      const first = reports.find((r) => r.id === 1);
      assert.equal(first.lat, EXACT.lat);
      assert.equal(first.lng, EXACT.lng);
      assert.equal(first.address_text, '12 Station Road, Bagalkot');
      assert.equal(first.location_approximate, undefined);
    }
  });
});

test('list: every filter still works signed out and none of them can reveal a place', async () => {
  await withApi(inMemory(), async (_nearby, get) => {
    for (const query of ['status=VERIFIED', 'category=pothole', 'ward=5', 'priority=high', 'sort=priority']) {
      const { reports } = await (await get(`/?${query}`)).json();
      assert.ok(reports.length >= 1, query);
      assert.ok(reports.every((r) => !('address_text' in r) && decimals(r.lat) <= 3), query);
    }
    // There is no search, address or coordinate filter: such parameters are ignored, so they cannot narrow results.
    const everything = (await (await get('/')).json()).reports.length;
    for (const query of ['q=Station', 'search=Station', 'address_text=Station Road', 'lat=16.1827439&lng=75.6984215&radius=1', 'near=16.1827439,75.6984215']) {
      assert.equal((await (await get(`/?${query}`)).json()).reports.length, everything, query);
    }
  });
});

test('detail: signed-out visitors get rounded coordinates, no address and no raw location column', async () => {
  const store = listStore();
  store.reports[0].location = '0101000020E6100000A4DA3F62F8B2534001C9D4F43A2E3040'; // raw PostGIS value
  await withApi({ isInMemory: true, store, async query() { return { rows: [] }; } }, async (_n, get) => {
    const { report } = await (await get('/1')).json();
    assert.equal(report.lat, 16.183);
    assert.equal(report.lng, 75.698);
    assert.equal('address_text' in report, false);
    assert.equal('location' in report, false);
    assert.equal(report.location_approximate, true);
    assert.ok(!JSON.stringify(report).includes('Station Road'));

    const signedIn = (await (await get('/1', sessionCookie(USER))).json()).report;
    assert.equal(signedIn.lat, EXACT.lat);
    assert.equal(signedIn.address_text, '12 Station Road, Bagalkot');
    const staff = (await (await get('/1', sessionCookie(OFFICER))).json()).report;
    assert.equal(staff.lng, EXACT.lng);
  });
});

test('PostgreSQL detail: the raw location column from SELECT r.* does not reach signed-out visitors', async () => {
  const row = {
    id: 'r1', user_id: OTHER, status: 'VERIFIED', title: 'Pothole', category: 'pothole',
    address_text: '12 Station Road', location: '0101000020E6100000A4DA3F62F8B2534001C9D4F43A2E3040',
    lat: 16.1827439, lng: 75.6984215, reporter_name: 'Someone',
  };
  const fake = {
    isInMemory: false,
    async query(text, params = []) {
      if (/FROM users WHERE id = \$1/i.test(text)) {
        return { rows: [{ id: params[0], role: 'citizen', is_active: true, token_version: 0, email_verified_at: new Date() }] };
      }
      if (/FROM report_status_history/i.test(text)) return { rows: [] };
      return { rows: [row] };
    },
  };
  await withApi(fake, async (_n, get) => {
    const id = '11111111-1111-4111-8111-111111111111';
    const anonymous = (await (await get(`/${id}`)).json()).report;
    assert.equal(anonymous.lat, 16.183);
    assert.equal('location' in anonymous, false);
    assert.equal('address_text' in anonymous, false);
    assert.equal('reporter_name' in anonymous, false);
    const signedIn = (await (await get(`/${id}`, sessionCookie(USER))).json()).report;
    assert.equal(signedIn.address_text, '12 Station Road');
    assert.equal(signedIn.lat, 16.1827439);
  });
});
