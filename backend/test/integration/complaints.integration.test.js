/**
 * CivicConnect — complaint integration tests on PostgreSQL
 *
 * Every test goes through the real server and checks the database directly.
 *
 * Run with: TEST_DATABASE_URL set to the civicconnect_test address, then
 *   npm run test:integration
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createHarness, COOKIE_NAME } = require('./harness');

const PUBLIC_IDENTITY_FIELDS = ['user_id', 'reporter_name', 'assigned_to', 'resolved_by'];
const WORKFLOW = ['UNDER_REVIEW', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED'];

let h;
let citizen;
let otherCitizen;
let officer;
let senior;

async function row(query, params) {
  return (await h.sql.query(query, params)).rows[0];
}

async function historyOf(id) {
  return (await h.sql.query(
    `SELECT old_status, new_status, remark, changed_by, changed_by_name, changed_by_role
     FROM report_status_history WHERE report_id = $1 ORDER BY changed_at ASC`,
    [id],
  )).rows;
}

const resolving = (status) => (status === 'RESOLVED' ? { resolution_description: 'Repaired by the ward team' } : {});

async function moveTo(user, id, statuses) {
  for (const status of statuses) {
    const result = await h.setStatus(user, id, status, resolving(status));
    assert.equal(result.status, 200, `could not move to ${status}`);
  }
}

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  citizen = await h.register('citizen');
  otherCitizen = await h.register('other');
  officer = await h.seedGovernmentUser('officer', 'government');
  senior = await h.seedGovernmentUser('senior', 'admin');
});

test.after(async () => {
  await h?.close();
});

// ── Test database ────────────────────────────────────────────────────────────

test('the suite is connected to civicconnect_test', async () => {
  const { name } = await row('SELECT current_database() AS name');
  assert.equal(name, 'civicconnect_test');
});

test('the server reads the same database as the suite', async () => {
  // This account exists only in the database the suite wrote to.
  const result = await h.api('/api/auth/me', { cookie: citizen.cookie });
  assert.equal(result.status, 200);
  assert.equal(result.json.user.id, citizen.id);
});

// ── Citizen complaint submission and persistence ─────────────────────────────

test('a citizen complaint is stored with its details', async () => {
  const report = await h.createComplaint(citizen, {
    category: 'water',
    title: 'E2E IT water complaint',
    description: 'Details for persistence',
    lat: 16.1811,
    lng: 75.6962,
    address_text: 'Persistence address',
    ward_number: 7,
  });

  const stored = await row(
    `SELECT user_id, category, title, description, address_text, ward_number, status,
            ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
     FROM reports WHERE id = $1`,
    [report.id],
  );
  assert.equal(stored.user_id, citizen.id);
  assert.equal(stored.category, 'water');
  assert.equal(stored.title, 'E2E IT water complaint');
  assert.equal(stored.description, 'Details for persistence');
  assert.equal(stored.address_text, 'Persistence address');
  assert.equal(stored.ward_number, 7);
  assert.equal(stored.status, 'SUBMITTED');
  assert.ok(Math.abs(stored.lat - 16.1811) < 0.00001);
  assert.ok(Math.abs(stored.lng - 75.6962) < 0.00001);
});

test('a new complaint starts its status history', async () => {
  const report = await h.createComplaint(citizen);
  const history = await historyOf(report.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].old_status, null);
  assert.equal(history[0].new_status, 'SUBMITTED');
  assert.equal(history[0].changed_by, citizen.id);
  assert.equal(history[0].changed_by_role, 'citizen');
});

test('priority comes from the complaint, not from the citizen', async () => {
  const report = await h.createComplaint(citizen, {
    title: 'E2E IT emergency open manhole',
    priority: 'LOW',
  });
  assert.equal((await row('SELECT priority FROM reports WHERE id = $1', [report.id])).priority, 'CRITICAL');
});

test('an anonymous caller cannot submit a complaint', async () => {
  const result = await h.api('/api/reports', {
    method: 'POST',
    body: { category: 'garbage', title: 'E2E IT anonymous', lat: 16.18, lng: 75.69 },
  });
  assert.equal(result.status, 401);
});

test('a complaint missing required fields is refused', async () => {
  const result = await h.api('/api/reports', { method: 'POST', cookie: citizen.cookie, body: { title: 'E2E IT incomplete' } });
  assert.equal(result.status, 400);
});

// ── Citizen complaint retrieval ──────────────────────────────────────────────

test('citizens see their own complaints at every status', async () => {
  const report = await h.createComplaint(citizen);
  const mine = await h.api('/api/reports/mine', { cookie: citizen.cookie });
  assert.equal(mine.status, 200);
  assert.ok(mine.json.reports.some((r) => r.id === report.id));
  assert.ok(mine.json.reports.every((r) => r.user_id === citizen.id));
});

test('citizens do not see the complaints of others in /mine', async () => {
  const report = await h.createComplaint(citizen);
  const mine = await h.api('/api/reports/mine', { cookie: otherCitizen.cookie });
  assert.equal(mine.json.reports.some((r) => r.id === report.id), false);
});

test('/mine needs a session', async () => {
  assert.equal((await h.api('/api/reports/mine')).status, 401);
});

test('an unverified complaint is visible only to its owner and government users', async () => {
  const report = await h.createComplaint(citizen);
  assert.equal((await h.api(`/api/reports/${report.id}`)).status, 404);
  assert.equal((await h.api(`/api/reports/${report.id}`, { cookie: otherCitizen.cookie })).status, 404);
  assert.equal((await h.api(`/api/reports/${report.id}`, { cookie: citizen.cookie })).status, 200);
  assert.equal((await h.api(`/api/reports/${report.id}`, { cookie: officer.cookie })).status, 200);
  assert.equal((await h.api(`/api/reports/${report.id}`, { cookie: senior.cookie })).status, 200);
});

// ── Government complaint retrieval ───────────────────────────────────────────

test('government users see unverified complaints with the reporter', async () => {
  const report = await h.createComplaint(citizen);
  const detail = await h.api(`/api/reports/${report.id}`, { cookie: officer.cookie });
  assert.equal(detail.json.report.reporter_name, citizen.full_name);

  const list = await h.api('/api/reports?limit=50', { cookie: senior.cookie });
  assert.ok(list.json.reports.some((r) => r.id === report.id));
});

test('the public list holds only verified complaints with no identity', async () => {
  const report = await h.createComplaint(citizen);
  const list = await h.api('/api/reports?limit=100');
  assert.equal(list.json.reports.some((r) => r.id === report.id), false);
  for (const item of list.json.reports) {
    assert.equal(['VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED'].includes(item.status), true);
    for (const field of PUBLIC_IDENTITY_FIELDS) assert.equal(field in item, false, field);
  }
});

// ── Government complaint verification ────────────────────────────────────────

test('verification goes through review and makes a complaint public', async () => {
  const report = await h.createComplaint(citizen);
  assert.equal((await h.setStatus(officer, report.id, 'VERIFIED')).status, 400);

  await moveTo(officer, report.id, ['UNDER_REVIEW']);
  assert.equal((await h.api(`/api/reports/${report.id}`)).status, 404);

  await moveTo(officer, report.id, ['VERIFIED']);
  const detail = await h.api(`/api/reports/${report.id}`);
  assert.equal(detail.status, 200);
  for (const field of PUBLIC_IDENTITY_FIELDS) assert.equal(field in detail.json.report, false, field);
});

test('a rejected complaint stays private', async () => {
  const report = await h.createComplaint(citizen);
  await moveTo(officer, report.id, ['UNDER_REVIEW', 'REJECTED']);
  assert.equal((await h.api(`/api/reports/${report.id}`, { cookie: otherCitizen.cookie })).status, 404);
  assert.equal((await h.api(`/api/reports/${report.id}`, { cookie: citizen.cookie })).status, 200);
});

// ── Priority handling ────────────────────────────────────────────────────────

test('an officer can change priority, and the change is recorded', async () => {
  const report = await h.createComplaint(citizen);
  const result = await h.api(`/api/reports/${report.id}/priority`, {
    method: 'PATCH', cookie: officer.cookie, body: { priority: 'HIGH', remark: 'Near a school' },
  });
  assert.equal(result.status, 200);
  assert.equal((await row('SELECT priority FROM reports WHERE id = $1', [report.id])).priority, 'HIGH');

  const last = (await historyOf(report.id)).at(-1);
  assert.match(last.remark, /Priority changed from .* to HIGH: Near a school/);
  assert.equal(last.changed_by, officer.id);
});

test('an invalid priority is refused', async () => {
  const report = await h.createComplaint(citizen);
  const result = await h.api(`/api/reports/${report.id}/priority`, {
    method: 'PATCH', cookie: officer.cookie, body: { priority: 'URGENT' },
  });
  assert.equal(result.status, 400);
});

// ── Status transitions and history ───────────────────────────────────────────

test('a complaint moves through the whole workflow and every step is recorded', async () => {
  const report = await h.createComplaint(citizen);
  await moveTo(officer, report.id, WORKFLOW);

  const stored = await row('SELECT status, resolved_at, resolved_by FROM reports WHERE id = $1', [report.id]);
  assert.equal(stored.status, 'RESOLVED');
  assert.ok(stored.resolved_at);
  assert.equal(stored.resolved_by, officer.id);

  const history = await historyOf(report.id);
  assert.deepEqual(history.map((h2) => h2.new_status), ['SUBMITTED', ...WORKFLOW]);
  history.slice(1).forEach((entry, i) => assert.equal(entry.old_status, history[i].new_status));
  for (const entry of history.slice(1)) {
    assert.equal(entry.changed_by, officer.id);
    assert.equal(entry.changed_by_name, officer.full_name);
    assert.equal(entry.changed_by_role, 'government');
  }
});

test('workflow stages cannot be skipped', async () => {
  const report = await h.createComplaint(citizen);
  for (const status of ['VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'REJECTED']) {
    const result = await h.setStatus(officer, report.id, status, resolving(status));
    assert.equal(result.status, 400, status);
    assert.match(result.json.error, /Invalid status transition/);
  }
  assert.equal((await row('SELECT status FROM reports WHERE id = $1', [report.id])).status, 'SUBMITTED');
  assert.equal((await historyOf(report.id)).length, 1);
});

test('/resolve cannot skip the workflow', async () => {
  const report = await h.createComplaint(citizen);
  const result = await h.api(`/api/reports/${report.id}/resolve`, {
    method: 'PATCH',
    cookie: officer.cookie,
    body: { after_photo_url: require('../fixtures/images').IMAGES.png, resolution_description: 'Repaired' },
  });
  assert.equal(result.status, 400);
  assert.match(result.json.error, /Invalid status transition/);
});

// ── Citizen tracking ─────────────────────────────────────────────────────────

test('a citizen can follow the status of their complaint', async () => {
  const report = await h.createComplaint(citizen);
  await moveTo(officer, report.id, ['UNDER_REVIEW', 'VERIFIED']);

  const mine = await h.api('/api/reports/mine', { cookie: citizen.cookie });
  assert.equal(mine.json.reports.find((r) => r.id === report.id).status, 'VERIFIED');

  const history = await h.api(`/api/reports/${report.id}/history`, { cookie: citizen.cookie });
  assert.equal(history.status, 200);
  assert.equal(history.json.history.at(-1).new_status, 'VERIFIED');
});

test('citizens see no staff identity in complaint history', async () => {
  const report = await h.createComplaint(citizen);
  await moveTo(officer, report.id, ['UNDER_REVIEW']);
  const history = await h.api(`/api/reports/${report.id}/history`, { cookie: citizen.cookie });
  for (const entry of history.json.history) {
    assert.equal('changed_by' in entry, false);
    assert.equal('changed_by_name' in entry, false);
  }
});

// ── Senior administrator permissions ─────────────────────────────────────────

test('a Senior Administrator holds every Officer permission and the senior ones', async () => {
  const seniorPermissions = (await h.api('/api/auth/me', { cookie: senior.cookie })).json.permissions;
  const officerPermissions = (await h.api('/api/auth/me', { cookie: officer.cookie })).json.permissions;
  for (const permission of officerPermissions) assert.ok(seniorPermissions.includes(permission), permission);
  for (const permission of ['users.manage', 'departments.manage', 'wards.manage', 'settings.manage', 'budget.manage']) {
    assert.ok(seniorPermissions.includes(permission), permission);
    assert.equal(officerPermissions.includes(permission), false, permission);
  }
});

test('a Senior Administrator can process complaints and is recorded with their role', async () => {
  const report = await h.createComplaint(citizen);
  await moveTo(senior, report.id, ['UNDER_REVIEW']);
  const last = (await historyOf(report.id)).at(-1);
  assert.equal(last.changed_by, senior.id);
  assert.equal(last.changed_by_role, 'admin');
});

// ── Unauthorized access ──────────────────────────────────────────────────────

test('citizens and anonymous callers cannot change complaints', async () => {
  const report = await h.createComplaint(citizen);
  const routes = [
    ['status', { status: 'UNDER_REVIEW' }],
    ['priority', { priority: 'CRITICAL' }],
    ['resolve', { after_photo_url: 'https://example.test/after.jpg' }],
  ];
  for (const [route, body] of routes) {
    const url = `/api/reports/${report.id}/${route}`;
    assert.equal((await h.api(url, { method: 'PATCH', body })).status, 401, route);
    assert.equal((await h.api(url, { method: 'PATCH', cookie: citizen.cookie, body })).status, 403, route);
    assert.equal((await h.api(url, { method: 'PATCH', cookie: otherCitizen.cookie, body })).status, 403, route);
  }
  assert.equal((await row('SELECT status FROM reports WHERE id = $1', [report.id])).status, 'SUBMITTED');
  assert.equal((await historyOf(report.id)).length, 1);
});

test('citizens and anonymous callers cannot read analytics', async () => {
  assert.equal((await h.api('/api/analytics/summary')).status, 401);
  assert.equal((await h.api('/api/analytics/summary', { cookie: citizen.cookie })).status, 403);
  assert.equal((await h.api('/api/analytics/summary', { cookie: officer.cookie })).status, 200);
});

test('a role claim added to a token grants nothing', async () => {
  const claims = jwt.decode(citizen.cookie.split('=')[1]);
  const forged = `${COOKIE_NAME}=${jwt.sign({ ...claims, role: 'admin' }, 'not-the-signing-key-not-the-signing-key')}`;
  assert.equal((await h.api('/api/analytics/summary', { cookie: forged })).status, 401);
});

test('state changes need the CSRF header', async () => {
  const report = await h.createComplaint(citizen);
  const result = await h.api(`/api/reports/${report.id}/status`, {
    method: 'PATCH', cookie: officer.cookie, body: { status: 'UNDER_REVIEW' }, csrf: false,
  });
  assert.equal(result.status, 403);
});

// ── Persistence after a server restart ───────────────────────────────────────

test('complaints, history and sessions survive a server restart', async () => {
  const report = await h.createComplaint(citizen, { title: 'E2E IT restart' });
  await moveTo(officer, report.id, ['UNDER_REVIEW', 'VERIFIED']);
  const historyBefore = await historyOf(report.id);

  await h.stopServer();
  await h.startServer();

  const detail = await h.api(`/api/reports/${report.id}`, { cookie: officer.cookie });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.report.title, 'E2E IT restart');
  assert.equal(detail.json.report.status, 'VERIFIED');
  assert.equal(detail.json.report.status_history.length, historyBefore.length);

  const mine = await h.api('/api/reports/mine', { cookie: citizen.cookie });
  assert.ok(mine.json.reports.some((r) => r.id === report.id));
});

// ── Planned for later Phase 2 steps ──────────────────────────────────────────

test.todo('an invalid category returns 400 instead of a server error');
test.todo('public responses carry approximate coordinates only');
test.todo('nearby similar complaints are counted with PostGIS');
