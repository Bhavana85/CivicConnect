/**
 * CivicConnect: publishing and deleting alerts.
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');
const { TEXT_LIMITS } = require('../src/config/limits');

let server; let baseUrl;
const CITIZEN = sessionCookie(2);
const OFFICER = sessionCookie(3);

function call(url, { method = 'GET', cookie, body } = {}) {
  return fetch(`${baseUrl}/api/alerts${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}
const post = (body, cookie = OFFICER) => call('', { method: 'POST', cookie, body });
const good = {
  alert_type: 'weather', severity: 'critical', title_en: 'Rain', title_kn: 'ಮಳೆ',
  body_en: 'Heavy rain today', body_kn: 'ಇಂದು ಭಾರಿ ಮಳೆ', ward_numbers: [5, 3, 5], expires_at: '2099-01-01T00:00:00Z',
};

test.before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('an officer publishes an alert, citizens see it, and it can be deleted once', async () => {
  const created = await post(good);
  assert.equal(created.status, 201);
  const { alert } = await created.json();
  assert.deepEqual(alert.ward_numbers, [3, 5]);
  const listed = async (query = '') => (await (await call(query)).json()).alerts.map((a) => a.id);
  assert.equal((await listed())[0], alert.id);
  assert.ok(!(await listed('?ward=9')).includes(alert.id));
  assert.equal((await call(`/${alert.id}`, { method: 'DELETE', cookie: OFFICER })).status, 200);
  assert.ok(!(await listed()).includes(alert.id));
  assert.equal((await call(`/${alert.id}`, { method: 'DELETE', cookie: OFFICER })).status, 404);
});

test('citizens and visitors cannot publish', async () => {
  const before = db.store.alerts.length;
  assert.equal((await post(good, CITIZEN)).status, 403);
  assert.equal((await post(good, null)).status, 401);
  assert.equal(db.store.alerts.length, before);
});

test('every value is checked', async () => {
  const before = db.store.alerts.length;
  for (const change of [
    { alert_type: 'party' }, { severity: 'huge' }, { title_kn: '' }, { body_kn: '   ' }, { title_en: 5 },
    { title_en: 'x'.repeat(TEXT_LIMITS.alert_title + 1) }, { body_en: 'x'.repeat(TEXT_LIMITS.alert_body + 1) },
    { ward_numbers: '5' }, { ward_numbers: [0] }, { ward_numbers: [1000] }, { ward_numbers: [1.5] },
    { expires_at: '2001-01-01T00:00:00Z' }, { expires_at: 'tomorrow' }, { expires_at: 5 },
  ]) {
    assert.equal((await post({ ...good, ...change })).status, 400, JSON.stringify(change).slice(0, 80));
  }
  assert.equal(db.store.alerts.length, before);
  assert.equal((await call('?ward=abc')).status, 400);
});
