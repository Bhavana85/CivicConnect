/**
 * CivicConnect — atomic status updates and resolution on PostgreSQL
 *
 * Every test goes through the real server and checks the database directly.
 * Failures are real ones: nothing in the application is mocked or patched.
 *
 * Run with: TEST_DATABASE_URL set to the civicconnect_test address, then
 *   npm run test:integration
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { createHarness, COOKIE_NAME } = require('./harness');

// A deliberate copy of the workflow rules, so a change to the route is noticed here.
const TRANSITIONS = {
  SUBMITTED: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['VERIFIED', 'REJECTED'],
  VERIFIED: ['ASSIGNED'],
  ASSIGNED: ['IN_PROGRESS'],
  IN_PROGRESS: ['RESOLVED'],
  RESOLVED: ['UNDER_REVIEW', 'IN_PROGRESS'],
  REJECTED: ['UNDER_REVIEW'],
};
const STATUSES = Object.keys(TRANSITIONS);
const PATH_TO = {
  SUBMITTED: [],
  UNDER_REVIEW: ['UNDER_REVIEW'],
  VERIFIED: ['UNDER_REVIEW', 'VERIFIED'],
  ASSIGNED: ['UNDER_REVIEW', 'VERIFIED', 'ASSIGNED'],
  IN_PROGRESS: ['UNDER_REVIEW', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS'],
  RESOLVED: ['UNDER_REVIEW', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED'],
  REJECTED: ['UNDER_REVIEW', 'REJECTED'],
};
const MAX_TEXT = 2000;
const DESCRIPTION = 'Road surface patched and compacted by the ward team.';
const PHOTO = require('../fixtures/images').IMAGES.png;

let h;
let citizen;
let otherCitizen;
let officer;
let senior;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const forStatus = (status) => (status === 'RESOLVED' ? { resolution_description: DESCRIPTION } : {});

async function stored(id) {
  return (await h.sql.query(
    `SELECT status, priority, department, assigned_to, after_photo_url, resolved_at, resolved_by,
       resolution_description, updated_at
     FROM reports WHERE id = $1`,
    [id],
  )).rows[0];
}

async function historyOf(id) {
  return (await h.sql.query(
    `SELECT report_id, old_status, new_status, remark, changed_by, changed_by_name, changed_by_role, changed_at
     FROM report_status_history WHERE report_id = $1 ORDER BY changed_at ASC`,
    [id],
  )).rows;
}

async function statusMoves(id) {
  return (await historyOf(id)).filter((entry) => entry.old_status !== entry.new_status);
}

function assertUnbrokenChain(entries) {
  entries.forEach((entry, index) => {
    if (index > 0) assert.equal(entry.old_status, entries[index - 1].new_status);
  });
}

async function moveTo(id, statuses, user = officer) {
  for (const status of statuses) {
    const result = await h.setStatus(user, id, status, forStatus(status));
    assert.equal(result.status, 200, `could not move to ${status}`);
  }
}

async function complaintAt(status, overrides) {
  const report = await h.createComplaint(citizen, overrides);
  await moveTo(report.id, PATH_TO[status]);
  return report;
}

function resolveRoute(id, body, user = officer, options = {}) {
  return h.api(`/api/reports/${id}/resolve`, { method: 'PATCH', cookie: user?.cookie, body, ...options });
}

/** The connection left idle inside a transaction, which would mean a request leaked one. */
async function leakedTransactions() {
  const { rows } = await h.sql.query(
    `SELECT count(*)::int AS n FROM pg_stat_activity
     WHERE datname = current_database() AND state LIKE 'idle in transaction%' AND pid <> pg_backend_pid()`,
  );
  return rows[0].n;
}

/**
 * Makes the history insert fail for real. A second connection blocks writes to the
 * history table, so the request stops at its insert with the complaint update
 * already done. The database connection doing that work is then stopped.
 */
async function failHistoryInsert(stopFunction, send) {
  const blocker = await h.openClient();
  await blocker.query('BEGIN');
  await blocker.query('LOCK TABLE report_status_history IN EXCLUSIVE MODE');
  try {
    const pending = send();
    let pid = null;
    for (let attempt = 0; attempt < 200 && !pid; attempt += 1) {
      const { rows } = await h.sql.query(
        `SELECT pid FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock'
           AND query LIKE 'INSERT INTO report_status_history%'`,
      );
      pid = rows[0]?.pid;
      if (!pid) await sleep(10);
    }
    assert.ok(pid, 'the request never reached the history insert');
    await h.sql.query(`SELECT ${stopFunction}($1)`, [pid]);
    return await pending;
  } finally {
    await blocker.query('ROLLBACK');
    await blocker.end();
  }
}

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  citizen = await h.register('status-citizen');
  otherCitizen = await h.register('status-other');
  officer = await h.seedGovernmentUser('status-officer', 'government');
  senior = await h.seedGovernmentUser('status-senior', 'admin');
});

test.after(async () => {
  await h?.close();
});

// ── Every allowed transition ─────────────────────────────────────────────────

for (const [from, targets] of Object.entries(TRANSITIONS)) {
  for (const to of targets) {
    test(`allowed: ${from} to ${to}`, async () => {
      const report = await complaintAt(from);
      const before = (await historyOf(report.id)).length;

      const result = await h.setStatus(officer, report.id, to, { ...forStatus(to), remark: `Moved to ${to}` });
      assert.equal(result.status, 200);
      assert.equal(result.json.report.status, to);
      assert.equal((await stored(report.id)).status, to);

      const entries = await historyOf(report.id);
      assert.equal(entries.length, before + 1);
      const last = entries.at(-1);
      assert.equal(last.report_id, report.id);
      assert.equal(last.old_status, from);
      assert.equal(last.new_status, to);
      assert.equal(last.changed_by, officer.id);
      assert.equal(last.changed_by_name, officer.full_name);
      assert.equal(last.changed_by_role, 'government');
      assert.ok(last.changed_at);
      assert.match(last.remark, new RegExp(`Moved to ${to}`));
    });
  }
}

// ── Every rejected transition ────────────────────────────────────────────────

const rejectedFrom = new Map();

for (const from of STATUSES) {
  for (const to of STATUSES) {
    if (TRANSITIONS[from].includes(to)) continue;
    test(`rejected: ${from} to ${to}`, async () => {
      if (!rejectedFrom.has(from)) rejectedFrom.set(from, await complaintAt(from));
      const report = rejectedFrom.get(from);
      const before = await stored(report.id);
      const count = (await historyOf(report.id)).length;

      const result = await h.setStatus(officer, report.id, to, forStatus(to));
      assert.equal(result.status, 400);
      assert.match(result.json.error, new RegExp(`Invalid status transition from ${from} to ${to}`));
      assert.deepEqual(await stored(report.id), before);
      assert.equal((await historyOf(report.id)).length, count);
    });
  }
}

test('a status outside the seven stages is refused', async () => {
  const report = await complaintAt('SUBMITTED');
  for (const status of ['CLOSED', 'DONE', 'under review', 7, { status: 'VERIFIED' }]) {
    assert.equal((await h.setStatus(officer, report.id, status)).status, 400, JSON.stringify(status));
  }
  assert.equal((await stored(report.id)).status, 'SUBMITTED');
});

test('a missing status or empty body is refused', async () => {
  const report = await complaintAt('SUBMITTED');
  const url = `/api/reports/${report.id}/status`;
  assert.equal((await h.api(url, { method: 'PATCH', cookie: officer.cookie })).status, 400);
  assert.equal((await h.api(url, { method: 'PATCH', cookie: officer.cookie, body: {} })).status, 400);
});

test('a complaint that is not found returns 404 and writes nothing', async () => {
  const id = '00000000-0000-4000-8000-000000000000';
  assert.equal((await h.setStatus(officer, id, 'UNDER_REVIEW')).status, 404);
  assert.equal((await resolveRoute(id, { after_photo_url: PHOTO, resolution_description: DESCRIPTION })).status, 404);
  assert.equal((await historyOf(id)).length, 0);
});

for (const from of STATUSES.filter((status) => status !== 'IN_PROGRESS')) {
  test(`/resolve is rejected from ${from}`, async () => {
    const report = await complaintAt(from);
    const before = await stored(report.id);
    const count = (await historyOf(report.id)).length;
    const result = await resolveRoute(report.id, { after_photo_url: PHOTO, resolution_description: 'Different text' });
    assert.equal(result.status, 400);
    assert.match(result.json.error, /Invalid status transition/);
    assert.deepEqual(await stored(report.id), before);
    assert.equal((await historyOf(report.id)).length, count);
  });
}

// ── Authorization ────────────────────────────────────────────────────────────

test('citizens cannot change status or resolve, even on their own complaint', async () => {
  const report = await complaintAt('IN_PROGRESS');
  const before = await stored(report.id);
  const count = (await historyOf(report.id)).length;
  const body = { status: 'RESOLVED', resolution_description: DESCRIPTION };

  for (const user of [citizen, otherCitizen]) {
    const status = await h.api(`/api/reports/${report.id}/status`, { method: 'PATCH', cookie: user.cookie, body });
    assert.equal(status.status, 403);
    const resolve = await resolveRoute(report.id, { after_photo_url: PHOTO, resolution_description: DESCRIPTION }, user);
    assert.equal(resolve.status, 403);
  }
  assert.deepEqual(await stored(report.id), before);
  assert.equal((await historyOf(report.id)).length, count);
});

test('anonymous requests are refused', async () => {
  const report = await complaintAt('IN_PROGRESS');
  const before = await stored(report.id);
  const body = { status: 'RESOLVED', resolution_description: DESCRIPTION };
  assert.equal((await h.api(`/api/reports/${report.id}/status`, { method: 'PATCH', body })).status, 401);
  assert.equal((await resolveRoute(report.id, { after_photo_url: PHOTO }, null)).status, 401);
  assert.deepEqual(await stored(report.id), before);
});

test('a role claim in a validly signed token grants nothing', async () => {
  const report = await complaintAt('SUBMITTED');
  const claims = jwt.decode(citizen.cookie.split('=')[1]);
  const cookie = h.signedCookie({ ...claims, role: 'admin', permissions: ['complaints.manage'] });
  const result = await h.api(`/api/reports/${report.id}/status`, { method: 'PATCH', cookie, body: { status: 'UNDER_REVIEW' } });
  assert.equal(result.status, 403);
  assert.equal((await stored(report.id)).status, 'SUBMITTED');
});

test('forged and stale tokens are refused', async () => {
  const report = await complaintAt('SUBMITTED');
  const claims = jwt.decode(officer.cookie.split('=')[1]);
  const forgedTokens = [
    jwt.sign(claims, 'not-the-signing-key-not-the-signing-key'),
    jwt.sign(claims, null, { algorithm: 'none' }),
    'not-a-token',
  ];
  for (const token of forgedTokens) {
    const result = await h.api(`/api/reports/${report.id}/status`, {
      method: 'PATCH', cookie: `${COOKIE_NAME}=${token}`, body: { status: 'UNDER_REVIEW' },
    });
    assert.equal(result.status, 401);
  }
  const stale = h.signedCookie({ ...claims, tv: claims.tv + 1 });
  const result = await h.api(`/api/reports/${report.id}/status`, { method: 'PATCH', cookie: stale, body: { status: 'UNDER_REVIEW' } });
  assert.equal(result.status, 401);
  assert.equal((await stored(report.id)).status, 'SUBMITTED');
});

test('client-supplied identity is ignored', async () => {
  const report = await complaintAt('IN_PROGRESS');
  const forged = {
    user_id: senior.id,
    changed_by: senior.id,
    changed_by_name: 'Forged Name',
    changed_by_role: 'admin',
    resolved_by: senior.id,
    role: 'admin',
  };
  const result = await h.api(`/api/reports/${report.id}/status`, {
    method: 'PATCH',
    cookie: officer.cookie,
    headers: { 'X-User-Id': senior.id, 'X-User-Role': 'admin' },
    body: { status: 'RESOLVED', resolution_description: DESCRIPTION, ...forged },
  });
  assert.equal(result.status, 200);
  assert.equal((await stored(report.id)).resolved_by, officer.id);
  const last = (await historyOf(report.id)).at(-1);
  assert.equal(last.changed_by, officer.id);
  assert.equal(last.changed_by_name, officer.full_name);
  assert.equal(last.changed_by_role, 'government');
});

test('a citizen sending a role in the body or headers stays a citizen', async () => {
  const report = await complaintAt('SUBMITTED');
  const result = await h.api(`/api/reports/${report.id}/status`, {
    method: 'PATCH',
    cookie: citizen.cookie,
    headers: { 'X-User-Role': 'admin' },
    body: { status: 'UNDER_REVIEW', role: 'admin', user_id: senior.id },
  });
  assert.equal(result.status, 403);
  assert.equal((await stored(report.id)).status, 'SUBMITTED');
});

test('state changes need the CSRF header and an allowed origin', async () => {
  const report = await complaintAt('IN_PROGRESS');
  const before = await stored(report.id);
  const body = { status: 'RESOLVED', resolution_description: DESCRIPTION };
  const url = `/api/reports/${report.id}/status`;
  assert.equal((await h.api(url, { method: 'PATCH', cookie: officer.cookie, body, csrf: false })).status, 403);
  assert.equal((await resolveRoute(report.id, { after_photo_url: PHOTO, resolution_description: DESCRIPTION }, officer, { csrf: false })).status, 403);
  assert.equal((await h.api(url, {
    method: 'PATCH', cookie: officer.cookie, body, headers: { Origin: 'https://attacker.example' },
  })).status, 403);
  assert.deepEqual(await stored(report.id), before);
});

test('a Senior Administrator can process complaints and is recorded with their role', async () => {
  const report = await complaintAt('IN_PROGRESS');
  await moveTo(report.id, ['RESOLVED'], senior);
  assert.equal((await stored(report.id)).resolved_by, senior.id);
  const last = (await historyOf(report.id)).at(-1);
  assert.equal(last.changed_by, senior.id);
  assert.equal(last.changed_by_role, 'admin');
});

// ── Resolution description ───────────────────────────────────────────────────

test('resolving saves the description and resolution details together', async () => {
  const report = await complaintAt('IN_PROGRESS');
  const result = await h.setStatus(officer, report.id, 'RESOLVED', {
    resolution_description: `  ${DESCRIPTION}  `,
    after_photo_url: PHOTO,
  });
  assert.equal(result.status, 200);
  assert.equal(result.json.report.resolution_description, DESCRIPTION);

  const row = await stored(report.id);
  assert.equal(row.status, 'RESOLVED');
  assert.equal(row.resolution_description, DESCRIPTION);
  assert.equal(row.resolved_by, officer.id);
  assert.equal(row.after_photo_url, PHOTO);
  assert.ok(row.resolved_at);
  assert.equal((await historyOf(report.id)).at(-1).remark, `Resolution: ${DESCRIPTION}`);
  assert.equal(result.json.history_entry.remark, `Resolution: ${DESCRIPTION}`);
});

test('a remark and a description are both recorded', async () => {
  const report = await complaintAt('IN_PROGRESS');
  await h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: DESCRIPTION, remark: 'Checked on site' });
  assert.equal((await historyOf(report.id)).at(-1).remark, `Resolution: ${DESCRIPTION} | Remark: Checked on site`);
});

test('/resolve saves the description, photo and history', async () => {
  const report = await complaintAt('IN_PROGRESS');
  const result = await resolveRoute(report.id, { after_photo_url: PHOTO, resolution_description: DESCRIPTION });
  assert.equal(result.status, 200);
  assert.equal(result.json.report.resolution_description, DESCRIPTION);

  const row = await stored(report.id);
  assert.equal(row.status, 'RESOLVED');
  assert.equal(row.resolution_description, DESCRIPTION);
  assert.equal(row.after_photo_url, PHOTO);
  assert.equal(row.resolved_by, officer.id);
  const last = (await historyOf(report.id)).at(-1);
  assert.equal(last.old_status, 'IN_PROGRESS');
  assert.equal(last.new_status, 'RESOLVED');
  assert.equal(last.changed_by, officer.id);
  assert.equal(last.remark, `Resolution: ${DESCRIPTION}`);
});

test('the description is returned in complaint details', async () => {
  const report = await complaintAt('RESOLVED');
  for (const user of [officer, senior, citizen, undefined]) {
    const detail = await h.api(`/api/reports/${report.id}`, { cookie: user?.cookie });
    assert.equal(detail.status, 200);
    assert.equal(detail.json.report.resolution_description, DESCRIPTION);
  }
  const mine = await h.api('/api/reports/mine', { cookie: citizen.cookie });
  assert.equal(mine.json.reports.find((r) => r.id === report.id).resolution_description, DESCRIPTION);
});

test('the public sees the outcome but not who resolved it', async () => {
  const report = await complaintAt('RESOLVED');
  const detail = await h.api(`/api/reports/${report.id}`);
  for (const field of ['user_id', 'reporter_name', 'assigned_to', 'resolved_by']) {
    assert.equal(field in detail.json.report, false, field);
  }
  const history = await h.api(`/api/reports/${report.id}/history`);
  for (const entry of history.json.history) {
    for (const field of ['remark', 'changed_by', 'changed_by_name']) assert.equal(field in entry, false, field);
  }
});

const INVALID_DESCRIPTIONS = [
  ['missing', undefined],
  ['null', null],
  ['empty', ''],
  ['only spaces', '    '],
  ['only line breaks', '\n\r\n\t'],
  ['too long', 'x'.repeat(MAX_TEXT + 1)],
  ['a number', 12345],
  ['a boolean', true],
  ['an object', { text: DESCRIPTION }],
  ['an array', [DESCRIPTION]],
  ['a null character', `Fixed\u0000 today`],
];

for (const [label, value] of INVALID_DESCRIPTIONS) {
  test(`resolving is refused when the description is ${label}`, async () => {
    const report = await complaintAt('IN_PROGRESS');
    const before = await stored(report.id);
    const count = (await historyOf(report.id)).length;

    const viaStatus = await h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: value });
    assert.equal(viaStatus.status, 400);
    const viaResolve = await resolveRoute(report.id, { after_photo_url: PHOTO, resolution_description: value });
    assert.equal(viaResolve.status, 400);

    assert.deepEqual(await stored(report.id), before);
    assert.equal((await historyOf(report.id)).length, count);
  });
}

test('a description at the limit is accepted, and a remark cannot replace it', async () => {
  const report = await complaintAt('IN_PROGRESS');
  assert.equal((await h.setStatus(officer, report.id, 'RESOLVED', { remark: 'Only a remark' })).status, 400);
  const text = 'x'.repeat(MAX_TEXT);
  assert.equal((await h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: text })).status, 200);
  assert.equal((await stored(report.id)).resolution_description, text);
});

for (const status of ['UNDER_REVIEW', 'REJECTED']) {
  test(`a description sent with ${status} is refused, not dropped`, async () => {
    const report = await complaintAt(status === 'REJECTED' ? 'UNDER_REVIEW' : 'SUBMITTED');
    const before = await stored(report.id);
    const result = await h.setStatus(officer, report.id, status, { resolution_description: DESCRIPTION });
    assert.equal(result.status, 400);
    assert.match(result.json.error, /only be sent when resolving/);
    assert.deepEqual(await stored(report.id), before);
  });
}

test('an invalid remark is refused before anything changes', async () => {
  const report = await complaintAt('SUBMITTED');
  for (const remark of [5, { text: 'x' }, ['x'], 'x'.repeat(MAX_TEXT + 1), 'bad\u0000text']) {
    assert.equal((await h.setStatus(officer, report.id, 'UNDER_REVIEW', { remark })).status, 400);
  }
  assert.equal((await stored(report.id)).status, 'SUBMITTED');
  assert.equal((await historyOf(report.id)).length, 1);
});

// ── Preserving other data ────────────────────────────────────────────────────

test('the department survives the whole workflow', async () => {
  const report = await h.createComplaint(citizen, { category: 'pothole' });
  await h.setDepartment(officer, report.id, 'Drainage & Sewage');
  for (const status of PATH_TO.RESOLVED) {
    await moveTo(report.id, [status]);
    assert.equal((await stored(report.id)).department, 'Drainage & Sewage', status);
  }
});

test('a status request cannot change the department', async () => {
  const report = await complaintAt('SUBMITTED', { category: 'water' });
  await h.setStatus(officer, report.id, 'UNDER_REVIEW', { department: 'Other' });
  assert.equal((await stored(report.id)).department, 'Water Supply');
});

test('reassigning a resolved complaint leaves its resolution alone', async () => {
  const report = await complaintAt('RESOLVED');
  const before = await stored(report.id);
  assert.equal((await h.setDepartment(officer, report.id, 'Other')).status, 200);
  const after = await stored(report.id);
  assert.equal(after.department, 'Other');
  assert.equal(after.resolution_description, before.resolution_description);
  assert.deepEqual(after.resolved_at, before.resolved_at);
  assert.equal(after.resolved_by, before.resolved_by);
  assert.equal(after.status, 'RESOLVED');
});

test('changing priority leaves the resolution alone', async () => {
  const report = await complaintAt('RESOLVED');
  const before = await stored(report.id);
  const result = await h.api(`/api/reports/${report.id}/priority`, {
    method: 'PATCH', cookie: officer.cookie, body: { priority: 'LOW' },
  });
  assert.equal(result.status, 200);
  const after = await stored(report.id);
  assert.equal(after.resolution_description, before.resolution_description);
  assert.deepEqual(after.resolved_at, before.resolved_at);
  assert.equal(after.resolved_by, before.resolved_by);
});

for (const reopenTo of TRANSITIONS.RESOLVED) {
  test(`reopening to ${reopenTo} keeps the earlier resolution`, async () => {
    const report = await complaintAt('RESOLVED');
    const before = await stored(report.id);

    assert.equal((await h.setStatus(senior, report.id, reopenTo)).status, 200);
    const after = await stored(report.id);
    assert.equal(after.status, reopenTo);
    assert.equal(after.resolution_description, before.resolution_description);
    assert.deepEqual(after.resolved_at, before.resolved_at);
    assert.equal(after.resolved_by, before.resolved_by);
    assert.equal(after.after_photo_url, before.after_photo_url);
  });
}

test('resolving again replaces the description and history keeps the earlier one', async () => {
  const report = await complaintAt('RESOLVED');
  await moveTo(report.id, ['IN_PROGRESS']);
  await h.setStatus(senior, report.id, 'RESOLVED', { resolution_description: 'Second repair completed.' });

  const row = await stored(report.id);
  assert.equal(row.resolution_description, 'Second repair completed.');
  assert.equal(row.resolved_by, senior.id);
  const remarks = (await historyOf(report.id)).map((entry) => entry.remark);
  assert.ok(remarks.includes(`Resolution: ${DESCRIPTION}`));
  assert.ok(remarks.includes('Resolution: Second repair completed.'));
});

test('the assignee and photo are kept when a request does not send them', async () => {
  const report = await complaintAt('VERIFIED');
  await h.setStatus(officer, report.id, 'ASSIGNED', { assigned_to: 'Ward team', after_photo_url: PHOTO });
  await h.setStatus(officer, report.id, 'IN_PROGRESS');
  const row = await stored(report.id);
  assert.equal(row.assigned_to, 'Ward team');
  assert.equal(row.after_photo_url, PHOTO);
});

// ── Failure and rollback ─────────────────────────────────────────────────────

const HISTORY_FAILURES = [
  ['the insert is cancelled', 'pg_cancel_backend'],
  ['the database connection is lost', 'pg_terminate_backend'],
];

for (const [label, stopFunction] of HISTORY_FAILURES) {
  test(`/status rolls back when ${label} during the history insert`, async () => {
    const report = await complaintAt('IN_PROGRESS');
    await h.setDepartment(officer, report.id, 'Other');
    const before = await stored(report.id);
    const count = (await historyOf(report.id)).length;

    const result = await failHistoryInsert(stopFunction, () => h.setStatus(officer, report.id, 'RESOLVED', {
      resolution_description: DESCRIPTION,
      assigned_to: 'Should not be saved',
      after_photo_url: PHOTO,
    }));
    assert.equal(result.status, 500);
    assert.equal(JSON.stringify(result.json).includes('report_status_history'), false);

    assert.deepEqual(await stored(report.id), before);
    assert.equal((await historyOf(report.id)).length, count);
  });

  test(`/resolve rolls back when ${label} during the history insert`, async () => {
    const report = await complaintAt('IN_PROGRESS');
    const before = await stored(report.id);
    const count = (await historyOf(report.id)).length;

    const result = await failHistoryInsert(stopFunction, () => resolveRoute(report.id, {
      after_photo_url: PHOTO,
      resolution_description: DESCRIPTION,
    }));
    assert.equal(result.status, 500);

    assert.deepEqual(await stored(report.id), before);
    assert.equal((await historyOf(report.id)).length, count);
  });
}

test('the server keeps working after losing a connection mid-transaction', async () => {
  const report = await complaintAt('SUBMITTED');
  await failHistoryInsert('pg_terminate_backend', () => h.setStatus(officer, report.id, 'UNDER_REVIEW'));
  const health = await h.api('/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.mode, 'postgresql');

  assert.equal((await stored(report.id)).status, 'SUBMITTED');
  assert.equal((await h.setStatus(officer, report.id, 'UNDER_REVIEW')).status, 200);
  assert.equal((await stored(report.id)).status, 'UNDER_REVIEW');
  assert.equal((await historyOf(report.id)).length, 2);
});

test('a failed complaint update changes nothing and writes no history', async () => {
  const report = await complaintAt('IN_PROGRESS');
  const before = await stored(report.id);
  const count = (await historyOf(report.id)).length;

  // Longer than the assigned_to column, so the database refuses the UPDATE itself.
  const result = await h.setStatus(officer, report.id, 'RESOLVED', {
    resolution_description: DESCRIPTION,
    assigned_to: 'x'.repeat(256),
  });
  assert.equal(result.status, 500);
  assert.deepEqual(await stored(report.id), before);
  assert.equal((await historyOf(report.id)).length, count);
});

test('a retry succeeds after a rollback, with exactly one history entry', async () => {
  const report = await complaintAt('IN_PROGRESS');
  const count = (await historyOf(report.id)).length;

  await failHistoryInsert('pg_cancel_backend', () => h.setStatus(officer, report.id, 'RESOLVED', {
    resolution_description: 'First attempt',
  }));
  assert.equal((await stored(report.id)).status, 'IN_PROGRESS');

  const retry = await h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: 'Second attempt' });
  assert.equal(retry.status, 200);
  const row = await stored(report.id);
  assert.equal(row.status, 'RESOLVED');
  assert.equal(row.resolution_description, 'Second attempt');

  const entries = await historyOf(report.id);
  assert.equal(entries.length, count + 1);
  assert.equal(entries.at(-1).remark, 'Resolution: Second attempt');
});

test('repeated failures do not use up connections or leave transactions open', async () => {
  const report = await complaintAt('IN_PROGRESS');
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const result = await h.setStatus(officer, report.id, 'RESOLVED', {
      resolution_description: DESCRIPTION,
      assigned_to: 'x'.repeat(256),
    });
    assert.equal(result.status, 500);
  }
  assert.equal(await leakedTransactions(), 0);
  assert.equal((await h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: DESCRIPTION })).status, 200);
  assert.equal(await leakedTransactions(), 0);
});

test('refused requests leave no transaction open', async () => {
  const report = await complaintAt('SUBMITTED');
  for (let attempt = 0; attempt < 15; attempt += 1) {
    assert.equal((await h.setStatus(officer, report.id, 'RESOLVED', forStatus('RESOLVED'))).status, 400);
  }
  assert.equal(await leakedTransactions(), 0);
  assert.equal((await h.setStatus(officer, report.id, 'UNDER_REVIEW')).status, 200);
});

// ── Simultaneous requests ────────────────────────────────────────────────────

test('two identical simultaneous requests succeed once', async () => {
  const report = await complaintAt('SUBMITTED');
  const results = await Promise.all([
    h.setStatus(officer, report.id, 'UNDER_REVIEW'),
    h.setStatus(senior, report.id, 'UNDER_REVIEW'),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 400]);
  assert.equal((await stored(report.id)).status, 'UNDER_REVIEW');
  assert.equal((await statusMoves(report.id)).filter((entry) => entry.new_status === 'UNDER_REVIEW').length, 1);
});

test('many simultaneous requests record one move', async () => {
  const report = await complaintAt('ASSIGNED');
  const results = await Promise.all(Array.from({ length: 12 }, () => h.setStatus(officer, report.id, 'IN_PROGRESS')));
  assert.equal(results.filter((result) => result.status === 200).length, 1);
  assert.equal(results.filter((result) => result.status === 400).length, 11);
  assert.equal((await statusMoves(report.id)).filter((entry) => entry.new_status === 'IN_PROGRESS').length, 1);
});

test('competing decisions leave one winner and a matching history', async () => {
  for (let round = 0; round < 5; round += 1) {
    const report = await complaintAt('UNDER_REVIEW');
    const [verified, rejected] = await Promise.all([
      h.setStatus(officer, report.id, 'VERIFIED'),
      h.setStatus(senior, report.id, 'REJECTED'),
    ]);
    assert.deepEqual([verified.status, rejected.status].sort(), [200, 400]);
    const winner = verified.status === 200 ? 'VERIFIED' : 'REJECTED';
    assert.equal((await stored(report.id)).status, winner);

    const moves = await statusMoves(report.id);
    assert.deepEqual(moves.map((entry) => entry.new_status), ['SUBMITTED', 'UNDER_REVIEW', winner]);
    assert.equal(moves.at(-1).changed_by, winner === 'VERIFIED' ? officer.id : senior.id);
  }
});

test('simultaneous resolutions keep the winning description and resolver', async () => {
  const report = await complaintAt('IN_PROGRESS');
  const results = await Promise.all([
    h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: 'Officer description' }),
    h.setStatus(senior, report.id, 'RESOLVED', { resolution_description: 'Senior description' }),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 400]);
  const officerWon = results[0].status === 200;
  const row = await stored(report.id);
  assert.equal(row.resolution_description, officerWon ? 'Officer description' : 'Senior description');
  assert.equal(row.resolved_by, officerWon ? officer.id : senior.id);

  const resolved = (await statusMoves(report.id)).filter((entry) => entry.new_status === 'RESOLVED');
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].remark, `Resolution: ${row.resolution_description}`);
});

test('resolving through both routes at once succeeds once', async () => {
  const report = await complaintAt('IN_PROGRESS');
  const results = await Promise.all([
    h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: 'Via status' }),
    resolveRoute(report.id, { after_photo_url: PHOTO, resolution_description: 'Via resolve' }, senior),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 400]);
  assert.equal((await statusMoves(report.id)).filter((entry) => entry.new_status === 'RESOLVED').length, 1);
});

test('history stays in order when every step is contested', async () => {
  const report = await complaintAt('SUBMITTED');
  for (const status of PATH_TO.RESOLVED) {
    await Promise.all(Array.from({ length: 4 }, () => h.setStatus(officer, report.id, status, forStatus(status))));
  }
  const moves = await statusMoves(report.id);
  assert.deepEqual(moves.map((entry) => entry.new_status), ['SUBMITTED', ...PATH_TO.RESOLVED]);
  assertUnbrokenChain(moves.slice(1));
});

test('status and department changes at the same moment both apply', async () => {
  for (let round = 0; round < 5; round += 1) {
    const report = await complaintAt('SUBMITTED', { category: 'pothole' });
    const [status, department] = await Promise.all([
      h.setStatus(officer, report.id, 'UNDER_REVIEW'),
      h.setDepartment(senior, report.id, 'Other'),
    ]);
    assert.equal(status.status, 200);
    assert.equal(department.status, 200);

    const row = await stored(report.id);
    assert.equal(row.status, 'UNDER_REVIEW');
    assert.equal(row.department, 'Other');
    assertUnbrokenChain(await historyOf(report.id));
  }
});

// ── Persistence after a server restart ───────────────────────────────────────

test('a resolution and its history survive a server restart', async () => {
  const report = await complaintAt('IN_PROGRESS');
  await h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: DESCRIPTION, after_photo_url: PHOTO });
  const before = await stored(report.id);
  const history = await historyOf(report.id);

  await h.stopServer();
  await h.startServer();

  assert.deepEqual(await stored(report.id), before);
  const detail = await h.api(`/api/reports/${report.id}`, { cookie: officer.cookie });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.report.status, 'RESOLVED');
  assert.equal(detail.json.report.resolution_description, DESCRIPTION);
  assert.equal(detail.json.report.status_history.length, history.length);
  assert.equal(detail.json.report.status_history.at(-1).remark, `Resolution: ${DESCRIPTION}`);

  assert.equal((await h.setStatus(officer, report.id, 'IN_PROGRESS')).status, 200);
  assert.equal((await stored(report.id)).resolution_description, DESCRIPTION);
});
