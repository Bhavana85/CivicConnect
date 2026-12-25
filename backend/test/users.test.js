/**
 * CivicConnect: listing, deactivating and reactivating accounts.
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');

let server; let baseUrl;
const SENIOR = sessionCookie(1);
const CITIZEN = sessionCookie(2);
const OFFICER = sessionCookie(3);

function call(url, { method = 'GET', cookie } = {}) {
  return fetch(`${baseUrl}/api/users${url}`, { method, headers: { 'X-CC-CSRF': '1', ...(cookie ? { Cookie: cookie } : {}) } });
}
const act = (id, action, cookie = SENIOR) => call(`/${id}/${action}`, { method: 'POST', cookie });
const me = (cookie) => fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: cookie } });

test.before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('only users.manage may list or change accounts', async () => {
  for (const cookie of [CITIZEN, OFFICER]) {
    assert.equal((await call('', { cookie })).status, 403);
    assert.equal((await act(2, 'deactivate', cookie)).status, 403);
  }
  assert.equal((await call('')).status, 401);
});

test('the list carries no secrets and can be filtered', async () => {
  const all = await (await call('?limit=100', { cookie: SENIOR })).json();
  assert.ok(all.total >= 3);
  for (const user of all.users) {
    assert.deepEqual(Object.keys(user).filter((k) => /password|token|phone/.test(k)), []);
  }
  const officers = await (await call('?role=government&status=active', { cookie: SENIOR })).json();
  assert.ok(officers.users.length && officers.users.every((u) => u.role === 'government' && u.is_active));
  for (const query of ['?role=king', '?status=gone', '?page=0', `?search=${'x'.repeat(101)}`]) {
    assert.equal((await call(query, { cookie: SENIOR })).status, 400, query);
  }
});

test('deactivating ends the session, and reactivating does not revive it', async () => {
  assert.equal((await me(CITIZEN)).status, 200);
  assert.equal((await act(2, 'deactivate')).status, 200);
  assert.equal((await me(CITIZEN)).status, 401);
  assert.equal((await act(2, 'deactivate')).status, 409);
  const listed = (await (await call('?status=inactive', { cookie: SENIOR })).json()).users.find((u) => u.id === 2);
  assert.ok(listed.deactivated_at && listed.deactivated_by_name);
  assert.equal((await act(2, 'reactivate')).status, 200);
  assert.equal((await me(CITIZEN)).status, 401);
  assert.deepEqual(db.store.user_status_changes.map((c) => [c.action, c.changed_by]), [['deactivate', 1], ['reactivate', 1]]);
});

test('your own account, administrators and unknown ids are refused', async () => {
  assert.equal((await act(1, 'deactivate')).status, 403);
  assert.equal((await act(999999, 'deactivate')).status, 404);
  assert.equal((await act('abc', 'deactivate')).status, 400);
});
