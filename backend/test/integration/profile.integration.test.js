/**
 * CivicConnect: the profile actions on PostgreSQL.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./harness');

let h; let citizen; let officer;

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  citizen = await h.register('profile');
  officer = await h.seedGovernmentUser('profile-officer', 'government');
});
test.after(async () => { await h.close(); });

const row = async (id) => (await h.sql.query('SELECT area_type, ward_number, token_version FROM users WHERE id = $1', [id])).rows[0];

test('a citizen saves a sector, staff cannot', async () => {
  const saved = await h.api('/api/auth/profile/area', { method: 'PATCH', cookie: citizen.cookie, body: { area_type: 'sector', ward_number: 33 } });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.user.area_type, 'sector');
  const stored = await row(citizen.id);
  assert.deepEqual([stored.area_type, stored.ward_number], ['sector', 33]);
  const refused = await h.api('/api/auth/profile/area', { method: 'PATCH', cookie: officer.cookie, body: { area_type: 'ward', ward_number: 1 } });
  assert.equal(refused.status, 403);
  assert.equal((await row(officer.id)).ward_number, null);
});

test('a password change raises token_version, ending the old session', async () => {
  const before = (await row(citizen.id)).token_version;
  const password = `${citizen.password}#2`;
  const result = await h.api('/api/auth/password/change', {
    method: 'POST', cookie: citizen.cookie, body: { current_password: citizen.password, new_password: password },
  });
  assert.equal(result.status, 200);
  assert.equal((await row(citizen.id)).token_version, before + 1);
  assert.equal((await h.api('/api/auth/me', { cookie: citizen.cookie })).status, 401);
  assert.equal((await h.api('/api/auth/me', { cookie: h.sessionCookie(result) })).status, 200);
  assert.equal((await h.login(citizen.email, password, 'citizen')).status, 200);
});
