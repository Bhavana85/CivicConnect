/**
 * CivicConnect: account deactivation on PostgreSQL.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./harness');

let h; let senior; let other; let citizen;

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  senior = await h.seedGovernmentUser('users-senior', 'admin');
  other = await h.seedGovernmentUser('users-other-admin', 'admin');
  citizen = await h.register('users-citizen');
});
test.after(async () => { await h.close(); });

const act = (id, action) => h.api(`/api/users/${id}/${action}`, { method: 'POST', cookie: senior.cookie });

test('deactivation blocks sign-in and is recorded; reactivation restores it', async () => {
  assert.equal((await act(citizen.id, 'deactivate')).status, 200);
  assert.equal((await h.api('/api/auth/me', { cookie: citizen.cookie })).status, 401);
  assert.notEqual((await h.login(citizen.email, citizen.password, 'citizen')).status, 200);
  const found = await h.api(`/api/users?search=${encodeURIComponent(citizen.email)}`, { cookie: senior.cookie });
  assert.equal(found.json.total, 1);
  assert.equal(found.json.users[0].deactivated_by_name, senior.full_name);
  assert.equal((await act(citizen.id, 'reactivate')).status, 200);
  assert.equal((await h.login(citizen.email, citizen.password, 'citizen')).status, 200);
  const history = (await h.sql.query(
    'SELECT action, changed_by FROM user_status_changes WHERE user_id = $1 ORDER BY changed_at', [citizen.id])).rows;
  assert.deepEqual(history.map((r) => [r.action, r.changed_by]), [['deactivate', senior.id], ['reactivate', senior.id]]);
});

test('an administrator cannot be deactivated, and % is searched literally', async () => {
  assert.equal((await act(other.id, 'deactivate')).status, 403);
  assert.equal((await h.api('/api/users?search=%25%25%25', { cookie: senior.cookie })).json.total, 0);
});
