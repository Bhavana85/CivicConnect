/**
 * CivicConnect — department assignment integration tests on PostgreSQL
 *
 * Every test goes through the real server and checks the database directly.
 *
 * Run with: TEST_DATABASE_URL set to the civicconnect_test address, then
 *   npm run test:integration
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./harness');

const MAPPINGS = {
  pothole: 'Roads & Infrastructure',
  streetlight: 'Electricity',
  water: 'Water Supply',
  sewage: 'Drainage & Sewage',
  garbage: 'Waste Management',
  other: 'Other',
};
const DEPARTMENTS = Object.values(MAPPINGS);
const WORKFLOW = ['UNDER_REVIEW', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED'];
const STAFF_FIELDS = ['changed_by', 'changed_by_name'];

let h;
let citizen;
let otherCitizen;
let officer;
let senior;

async function stored(id) {
  return (await h.sql.query('SELECT department, status, priority, assigned_to FROM reports WHERE id = $1', [id])).rows[0];
}

async function historyOf(id) {
  return (await h.sql.query(
    `SELECT old_status, new_status, remark, changed_by, changed_by_name, changed_by_role, changed_at
     FROM report_status_history WHERE report_id = $1 ORDER BY changed_at ASC`,
    [id],
  )).rows;
}

async function departmentHistory(id) {
  return (await historyOf(id)).filter((entry) => entry.remark?.startsWith('Department changed'));
}

async function insertExistingComplaint(department) {
  const { rows } = await h.sql.query(
    `INSERT INTO reports (user_id, category, title, location, department)
     VALUES ($1, 'garbage', 'E2E IT existing complaint', ST_GeogFromText('SRID=4326;POINT(75.6958 16.1806)'), $2)
     RETURNING id`,
    [citizen.id, department],
  );
  return rows[0].id;
}

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  citizen = await h.register('dept-citizen');
  otherCitizen = await h.register('dept-other');
  officer = await h.seedGovernmentUser('dept-officer', 'government');
  senior = await h.seedGovernmentUser('dept-senior', 'admin');
});

test.after(async () => {
  await h?.close();
});

// ── Automatic assignment during creation ─────────────────────────────────────

for (const [category, department] of Object.entries(MAPPINGS)) {
  test(`a ${category} complaint is stored with ${department}`, async () => {
    const report = await h.createComplaint(citizen, { category });
    assert.equal(report.department, department);
    assert.equal((await stored(report.id)).department, department);

    const mine = await h.api('/api/reports/mine', { cookie: citizen.cookie });
    assert.equal(mine.json.reports.find((r) => r.id === report.id).department, department);
    const detail = await h.api(`/api/reports/${report.id}`, { cookie: citizen.cookie });
    assert.equal(detail.json.report.department, department);
  });
}

test('a citizen cannot choose the department when submitting', async () => {
  const report = await h.createComplaint(citizen, { category: 'garbage', department: 'Electricity' });
  assert.equal(report.department, 'Waste Management');
  assert.equal((await stored(report.id)).department, 'Waste Management');
});

test('creation adds one history entry and no department change', async () => {
  const report = await h.createComplaint(citizen);
  assert.equal((await historyOf(report.id)).length, 1);
  assert.equal((await departmentHistory(report.id)).length, 0);
});

// ── Manual reassignment ──────────────────────────────────────────────────────

test('an officer can reassign a complaint, and only the department changes', async () => {
  const report = await h.createComplaint(citizen, { category: 'pothole' });
  const before = await stored(report.id);

  const result = await h.setDepartment(officer, report.id, 'Drainage & Sewage');
  assert.equal(result.status, 200);
  assert.equal(result.json.report.department, 'Drainage & Sewage');
  assert.equal(result.json.report.status, 'SUBMITTED');

  const after = await stored(report.id);
  assert.deepEqual(after, { ...before, department: 'Drainage & Sewage' });
});

test('a Senior Administrator can reassign a complaint', async () => {
  const report = await h.createComplaint(citizen, { category: 'water' });
  const result = await h.setDepartment(senior, report.id, 'Other');
  assert.equal(result.status, 200);
  assert.equal((await stored(report.id)).department, 'Other');
  const [entry] = await departmentHistory(report.id);
  assert.equal(entry.changed_by, senior.id);
  assert.equal(entry.changed_by_role, 'admin');
});

test('both government levels can read the provisional department list', async () => {
  for (const user of [officer, senior]) {
    const result = await h.api('/api/reports/departments', { cookie: user.cookie });
    assert.equal(result.status, 200);
    assert.deepEqual(result.json.departments, DEPARTMENTS);
    assert.deepEqual(result.json.category_departments, MAPPINGS);
    assert.equal(result.json.provisional, true);
    assert.match(result.json.note, /not a verified official Bagalkot department/);
  }
});

test('saving the same department writes nothing', async () => {
  const report = await h.createComplaint(citizen, { category: 'garbage' });
  const result = await h.setDepartment(officer, report.id, 'Waste Management');
  assert.equal(result.status, 200);
  assert.equal(result.json.history_entry, null);
  assert.equal(result.json.report.department, 'Waste Management');
  assert.equal((await historyOf(report.id)).length, 1);
});

test('a complaint that is not found returns 404 and writes nothing', async () => {
  const id = '00000000-0000-4000-8000-000000000000';
  assert.equal((await h.setDepartment(officer, id, 'Other')).status, 404);
  assert.equal((await historyOf(id)).length, 0);
});

test('a malformed complaint id is refused', async () => {
  assert.equal((await h.setDepartment(officer, 'not-a-uuid', 'Other')).status, 400);
});

// ── History and audit ────────────────────────────────────────────────────────

test('a change records the old and new department, user, role and time', async () => {
  const report = await h.createComplaint(citizen, { category: 'streetlight' });
  const started = Date.now();
  const result = await h.setDepartment(officer, report.id, 'Other', { remark: '  Reported in the wrong category  ' });

  const entries = await departmentHistory(report.id);
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(entry.remark, 'Department changed from Electricity to Other: Reported in the wrong category');
  assert.equal(entry.changed_by, officer.id);
  assert.equal(entry.changed_by_name, officer.full_name);
  assert.equal(entry.changed_by_role, 'government');
  assert.equal(entry.old_status, 'SUBMITTED');
  assert.equal(entry.new_status, 'SUBMITTED');
  assert.ok(Math.abs(new Date(entry.changed_at).getTime() - started) < 60000);

  assert.equal(result.json.history_entry.remark, entry.remark);
  assert.equal(result.json.history_entry.changed_by, officer.id);
});

test('a remark is optional', async () => {
  const report = await h.createComplaint(citizen, { category: 'water' });
  await h.setDepartment(officer, report.id, 'Other', { remark: '   ' });
  const [entry] = await departmentHistory(report.id);
  assert.equal(entry.remark, 'Department changed from Water Supply to Other');
});

test('repeated changes form an unbroken record', async () => {
  const report = await h.createComplaint(citizen, { category: 'pothole' });
  await h.setDepartment(officer, report.id, 'Water Supply');
  await h.setDepartment(senior, report.id, 'Electricity');
  await h.setDepartment(officer, report.id, 'Other');
  assert.deepEqual((await departmentHistory(report.id)).map((entry) => entry.remark), [
    'Department changed from Roads & Infrastructure to Water Supply',
    'Department changed from Water Supply to Electricity',
    'Department changed from Electricity to Other',
  ]);
});

test('simultaneous changes each record the correct previous department', async () => {
  const report = await h.createComplaint(citizen, { category: 'pothole' });
  const results = await Promise.all(DEPARTMENTS.slice(1).map((name) => h.setDepartment(officer, report.id, name)));
  results.forEach((result) => assert.equal(result.status, 200));

  const entries = await departmentHistory(report.id);
  assert.equal(entries.length, DEPARTMENTS.length - 1);
  let previous = 'Roads & Infrastructure';
  for (const entry of entries) {
    const [, from, to] = entry.remark.match(/^Department changed from (.+) to (.+)$/);
    assert.equal(from, previous);
    previous = to;
  }
  assert.equal((await stored(report.id)).department, previous);
});

test('government users can see who changed the department', async () => {
  const report = await h.createComplaint(citizen);
  await h.setDepartment(officer, report.id, 'Other');

  const history = await h.api(`/api/reports/${report.id}/history`, { cookie: senior.cookie });
  assert.equal(history.json.history.at(-1).changed_by, officer.id);
  assert.equal(history.json.history.at(-1).changed_by_name, officer.full_name);

  const detail = await h.api(`/api/reports/${report.id}`, { cookie: officer.cookie });
  assert.equal(detail.json.report.status_history.at(-1).changed_by_name, officer.full_name);
});

test('the owner sees the change without staff identity', async () => {
  const report = await h.createComplaint(citizen);
  await h.setDepartment(officer, report.id, 'Other');

  const history = await h.api(`/api/reports/${report.id}/history`, { cookie: citizen.cookie });
  const last = history.json.history.at(-1);
  assert.match(last.remark, /to Other$/);
  assert.equal(last.changed_by_role, 'government');
  for (const field of STAFF_FIELDS) assert.equal(field in last, false, field);

  const detail = await h.api(`/api/reports/${report.id}`, { cookie: citizen.cookie });
  for (const field of STAFF_FIELDS) assert.equal(field in detail.json.report.status_history.at(-1), false, field);
});

test('the public sees the department but no history remark or identity', async () => {
  const report = await h.createComplaint(citizen, { category: 'water' });
  await h.setStatus(officer, report.id, 'UNDER_REVIEW');
  await h.setStatus(officer, report.id, 'VERIFIED');
  await h.setDepartment(officer, report.id, 'Other', { remark: 'Internal reason' });

  const detail = await h.api(`/api/reports/${report.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.report.department, 'Other');

  const history = await h.api(`/api/reports/${report.id}/history`);
  assert.equal(JSON.stringify(history.json.history).includes('Internal reason'), false);
  for (const entry of history.json.history) {
    for (const field of [...STAFF_FIELDS, 'remark', 'changed_by_role']) assert.equal(field in entry, false, field);
  }

  const list = await h.api('/api/reports?limit=100');
  const item = list.json.reports.find((r) => r.id === report.id);
  assert.equal(item.department, 'Other');
  assert.equal('user_id' in item, false);
});

// ── Unauthorized requests ────────────────────────────────────────────────────

test('citizens and anonymous callers cannot reassign, even their own complaint', async () => {
  const report = await h.createComplaint(citizen, { category: 'garbage' });
  const url = `/api/reports/${report.id}/department`;
  const body = { department: 'Other' };

  assert.equal((await h.api(url, { method: 'PATCH', body })).status, 401);
  assert.equal((await h.api(url, { method: 'PATCH', cookie: citizen.cookie, body })).status, 403);
  assert.equal((await h.api(url, { method: 'PATCH', cookie: otherCitizen.cookie, body })).status, 403);

  assert.equal((await stored(report.id)).department, 'Waste Management');
  assert.equal((await historyOf(report.id)).length, 1);
});

test('citizens and anonymous callers cannot read the department list', async () => {
  assert.equal((await h.api('/api/reports/departments')).status, 401);
  assert.equal((await h.api('/api/reports/departments', { cookie: citizen.cookie })).status, 403);
});

test('a department change needs the CSRF header', async () => {
  const report = await h.createComplaint(citizen, { category: 'garbage' });
  const result = await h.api(`/api/reports/${report.id}/department`, {
    method: 'PATCH', cookie: officer.cookie, body: { department: 'Other' }, csrf: false,
  });
  assert.equal(result.status, 403);
  assert.equal((await stored(report.id)).department, 'Waste Management');
});

test('a citizen with a forged role claim cannot reassign', async () => {
  const report = await h.createComplaint(citizen, { category: 'garbage' });
  const result = await h.api(`/api/reports/${report.id}/department`, {
    method: 'PATCH',
    cookie: citizen.cookie,
    headers: { 'X-User-Role': 'admin' },
    body: { department: 'Other', role: 'admin' },
  });
  assert.equal(result.status, 403);
  assert.equal((await stored(report.id)).department, 'Waste Management');
});

// ── Invalid departments ──────────────────────────────────────────────────────

test('invalid department values are refused and nothing changes', async () => {
  const report = await h.createComplaint(citizen, { category: 'garbage' });
  const invalid = [
    'Bagalkot Public Works',
    'waste management',
    'WASTE MANAGEMENT',
    'Other ',
    ' Other',
    "Other'; DROP TABLE reports; --",
    '<script>alert(1)</script>',
    'x'.repeat(101),
    '',
    null,
    0,
    7,
    true,
    ['Other'],
    { name: 'Other' },
  ];
  for (const value of invalid) {
    const result = await h.setDepartment(officer, report.id, value);
    assert.equal(result.status, 400, JSON.stringify(value));
    assert.equal(JSON.stringify(result.json).includes('<script>'), false);
  }
  assert.equal((await stored(report.id)).department, 'Waste Management');
  assert.equal((await historyOf(report.id)).length, 1);
});

test('a missing department or a non-text remark is refused', async () => {
  const report = await h.createComplaint(citizen, { category: 'garbage' });
  const url = `/api/reports/${report.id}/department`;
  assert.equal((await h.api(url, { method: 'PATCH', cookie: officer.cookie })).status, 400);
  assert.equal((await h.api(url, { method: 'PATCH', cookie: officer.cookie, body: {} })).status, 400);
  assert.equal((await h.setDepartment(officer, report.id, 'Other', { remark: { text: 'x' } })).status, 400);
  assert.equal((await stored(report.id)).department, 'Waste Management');
});

// ── Existing data ────────────────────────────────────────────────────────────

test('a complaint with no department stays that way until someone assigns it', async () => {
  const id = await insertExistingComplaint(null);
  const detail = await h.api(`/api/reports/${id}`, { cookie: officer.cookie });
  assert.equal(detail.json.report.department, null);

  assert.equal((await h.setDepartment(officer, id, 'Waste Management')).status, 200);
  assert.equal((await stored(id)).department, 'Waste Management');
  const [entry] = await departmentHistory(id);
  assert.equal(entry.remark, 'Department changed from Not set to Waste Management');
});

test('an existing name outside the configuration is kept and can be replaced', async () => {
  const id = await insertExistingComplaint('Earlier Team Name');
  const detail = await h.api(`/api/reports/${id}`, { cookie: citizen.cookie });
  assert.equal(detail.json.report.department, 'Earlier Team Name');

  await h.setDepartment(officer, id, 'Other');
  assert.equal((await stored(id)).department, 'Other');
  const [entry] = await departmentHistory(id);
  assert.equal(entry.remark, 'Department changed from Earlier Team Name to Other');
});

// ── Workflow ─────────────────────────────────────────────────────────────────

test('reassigning at every stage leaves the seven-stage workflow alone', async () => {
  const report = await h.createComplaint(citizen, { category: 'pothole' });
  let index = 1;
  for (const status of WORKFLOW) {
    const extra = status === 'RESOLVED' ? { resolution_description: 'Repaired by the ward team' } : {};
    assert.equal((await h.setStatus(officer, report.id, status, extra)).status, 200, status);
    const name = DEPARTMENTS[index++ % DEPARTMENTS.length];
    const result = await h.setDepartment(officer, report.id, name);
    assert.equal(result.status, 200, status);
    assert.equal(result.json.report.status, status);
    assert.equal((await stored(report.id)).status, status);
  }

  const moves = (await historyOf(report.id)).filter((entry) => entry.old_status !== entry.new_status);
  assert.deepEqual(moves.map((entry) => entry.new_status), ['SUBMITTED', ...WORKFLOW]);
  assert.equal((await departmentHistory(report.id)).length, WORKFLOW.length);
});

test('a department change does not open a skipped transition', async () => {
  const report = await h.createComplaint(citizen);
  await h.setDepartment(officer, report.id, 'Other');
  const skipped = await h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: 'Repaired' });
  assert.equal(skipped.status, 400);
  assert.match(skipped.json.error, /Invalid status transition/);
  assert.equal((await stored(report.id)).status, 'SUBMITTED');
});

test('a rejected complaint can be corrected and stays private', async () => {
  const report = await h.createComplaint(citizen);
  await h.setStatus(officer, report.id, 'UNDER_REVIEW');
  await h.setStatus(officer, report.id, 'REJECTED');
  assert.equal((await h.setDepartment(officer, report.id, 'Other')).status, 200);
  assert.equal((await stored(report.id)).status, 'REJECTED');
  assert.equal((await h.api(`/api/reports/${report.id}`, { cookie: otherCitizen.cookie })).status, 404);
});

test('the status route cannot be used to change the department', async () => {
  const report = await h.createComplaint(citizen, { category: 'garbage' });
  await h.setStatus(officer, report.id, 'UNDER_REVIEW', { department: 'Other' });
  assert.equal((await stored(report.id)).department, 'Waste Management');
});

test('analytics count the stored department', async () => {
  const counted = async () => {
    const result = await h.api('/api/analytics/by-department', { cookie: officer.cookie });
    assert.equal(result.status, 200);
    return result.json.byDepartment.find((row) => row.department === 'Drainage & Sewage')?.count || 0;
  };
  const before = await counted();
  await h.createComplaint(citizen, { category: 'sewage' });
  assert.equal(await counted(), before + 1);
});

// ── Persistence after a server restart ───────────────────────────────────────

test('departments and their history survive a server restart', async () => {
  const report = await h.createComplaint(citizen, { category: 'water' });
  await h.setDepartment(officer, report.id, 'Electricity', { remark: 'Pump power fault' });
  const historyBefore = await historyOf(report.id);

  await h.stopServer();
  await h.startServer();

  const detail = await h.api(`/api/reports/${report.id}`, { cookie: officer.cookie });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.report.department, 'Electricity');
  assert.equal(detail.json.report.status_history.length, historyBefore.length);
  assert.equal(
    detail.json.report.status_history.at(-1).remark,
    'Department changed from Water Supply to Electricity: Pump power fault',
  );

  assert.equal((await h.setDepartment(officer, report.id, 'Other')).status, 200);
  assert.equal((await stored(report.id)).department, 'Other');
});
