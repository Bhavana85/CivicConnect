/**
 * CivicConnect — complaint images on PostgreSQL
 *
 * Every test goes through the real server and checks the database directly.
 *
 * Run with: TEST_DATABASE_URL set to the civicconnect_test address, then
 *   npm run test:integration
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createHarness } = require('./harness');
const { IMAGES, sized, INVALID_IMAGES, VALID_ADDRESSES } = require('../fixtures/images');

const MAX_BYTES = 5 * 1024 * 1024;
const REPAIRED = 'Repaired by the ward team';
const PATH_TO_IN_PROGRESS = ['UNDER_REVIEW', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS'];

let h;
let citizen;
let otherCitizen;
let officer;
let senior;

const uniqueTitle = () => `E2E IT image ${crypto.randomBytes(5).toString('hex')}`;

async function stored(id) {
  return (await h.sql.query(
    'SELECT photo_url, after_photo_url, status, resolution_description, resolved_at FROM reports WHERE id = $1',
    [id],
  )).rows[0];
}

async function rowsTitled(title) {
  return (await h.sql.query(`SELECT count(*)::int AS n FROM reports WHERE title = $1`, [title])).rows[0].n;
}

async function historyCount(id) {
  return (await h.sql.query('SELECT count(*)::int AS n FROM report_status_history WHERE report_id = $1', [id])).rows[0].n;
}

function submit(user, body) {
  return h.api('/api/reports', {
    method: 'POST',
    cookie: user?.cookie,
    body: { category: 'pothole', description: 'Image test', lat: 16.1806, lng: 75.6958, ...body },
  });
}

async function complaintAt(statuses, overrides) {
  const report = await h.createComplaint(citizen, overrides);
  for (const status of statuses) assert.equal((await h.setStatus(officer, report.id, status)).status, 200);
  return report;
}

function resolveRoute(id, body, user = officer) {
  return h.api(`/api/reports/${id}/resolve`, { method: 'PATCH', cookie: user.cookie, body });
}

async function insertExisting(photo, afterPhoto = null) {
  const { rows } = await h.sql.query(
    `INSERT INTO reports (user_id, category, title, location, photo_url, after_photo_url)
     VALUES ($1, 'garbage', $2, ST_GeogFromText('SRID=4326;POINT(75.6958 16.1806)'), $3, $4) RETURNING id`,
    [citizen.id, uniqueTitle(), photo, afterPhoto],
  );
  await h.sql.query(
    `INSERT INTO report_status_history (report_id, new_status, changed_by, changed_by_name, changed_by_role)
     VALUES ($1, 'SUBMITTED', $2, $3, 'citizen')`,
    [rows[0].id, citizen.id, citizen.full_name],
  );
  return rows[0].id;
}

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  citizen = await h.register('image-citizen');
  otherCitizen = await h.register('image-other');
  officer = await h.seedGovernmentUser('image-officer', 'government');
  senior = await h.seedGovernmentUser('image-senior', 'admin');
});

test.after(async () => {
  await h?.close();
});

// ── Creation with valid images ───────────────────────────────────────────────

for (const [name, value] of Object.entries(IMAGES)) {
  test(`a complaint with a ${name} upload stores the image exactly`, async () => {
    const title = uniqueTitle();
    const result = await submit(citizen, { title, photo_url: value });
    assert.equal(result.status, 201);
    assert.equal(result.json.report.has_photo, true);
    assert.equal(JSON.stringify(result.json).includes('base64'), false);
    assert.equal((await stored(result.json.report.id)).photo_url, value);
    assert.equal(await historyCount(result.json.report.id), 1);
  });
}

// A web address cannot be cleaned of hidden data, so complaint photos must be uploads.
for (const value of VALID_ADDRESSES) {
  test(`a complaint with an HTTPS address is refused: ${value.slice(0, 50)}`, async () => {
    const title = uniqueTitle();
    const result = await submit(citizen, { title, photo_url: value });
    assert.equal(result.status, 400);
    const { rows } = await h.sql.query('SELECT count(*)::int AS n FROM reports WHERE title = $1', [title]);
    assert.equal(rows[0].n, 0);
  });
}

test('a complaint with no image still works', async () => {
  const result = await submit(citizen, { title: uniqueTitle() });
  assert.equal(result.status, 201);
  assert.equal(result.json.report.has_photo, false);
  assert.equal((await stored(result.json.report.id)).photo_url, null);
});

test('an image of exactly 5 MB is accepted, and stored without the data after the picture ends', async () => {
  const value = sized(MAX_BYTES);
  const result = await submit(citizen, { title: uniqueTitle(), photo_url: value });
  assert.equal(result.status, 201);
  assert.equal((await stored(result.json.report.id)).photo_url, IMAGES.jpeg);
});

// ── Creation with invalid images ─────────────────────────────────────────────

for (const [label, value] of INVALID_IMAGES) {
  test(`refused with nothing written: ${label}`, async () => {
    const title = uniqueTitle();
    const result = await submit(citizen, { title, photo_url: value });
    assert.equal(result.status, 400);
    assert.ok(result.json.error);
    assert.equal(await rowsTitled(title), 0);
  });
}

test('an image one byte over the limit is refused with nothing written', async () => {
  const title = uniqueTitle();
  const result = await submit(citizen, { title, photo_url: sized(MAX_BYTES + 1) });
  assert.equal(result.status, 400);
  assert.match(result.json.error, /5 MB/);
  assert.equal(await rowsTitled(title), 0);
});

test('a request over the 10 MB limit is refused with nothing written', async () => {
  const title = uniqueTitle();
  const result = await submit(citizen, { title, photo_url: sized(8 * 1024 * 1024) });
  assert.equal(result.status, 413);
  assert.equal(await rowsTitled(title), 0);
});

test('anonymous callers cannot create a complaint with an image', async () => {
  const title = uniqueTitle();
  assert.equal((await submit(null, { title, photo_url: IMAGES.png })).status, 401);
  assert.equal(await rowsTitled(title), 0);
});

// ── Lists and details ────────────────────────────────────────────────────────

test('the Government list leaves out uploads and says a photo exists', async () => {
  const report = await complaintAt([], { photo_url: IMAGES.png });
  const result = await h.api('/api/reports?limit=100', { cookie: officer.cookie });
  assert.equal(JSON.stringify(result.json).includes('base64'), false);
  const item = result.json.reports.find((r) => r.id === report.id);
  assert.equal(item.photo_url, null);
  assert.equal(item.has_photo, true);
  assert.equal(item.has_after_photo, false);
});

test('the citizen list leaves out uploads', async () => {
  const report = await complaintAt([], { photo_url: IMAGES.webp });
  const result = await h.api('/api/reports/mine', { cookie: citizen.cookie });
  assert.equal(JSON.stringify(result.json).includes('base64'), false);
  const item = result.json.reports.find((r) => r.id === report.id);
  assert.equal(item.photo_url, null);
  assert.equal(item.has_photo, true);
});

test('the public list leaves out uploads', async () => {
  const report = await complaintAt(['UNDER_REVIEW', 'VERIFIED'], { photo_url: IMAGES.jpeg });
  const result = await h.api('/api/reports?limit=100');
  assert.equal(JSON.stringify(result.json).includes('base64'), false);
  assert.equal(result.json.reports.find((r) => r.id === report.id).has_photo, true);
});

test('lists leave out uploaded resolution photos', async () => {
  const report = await complaintAt(PATH_TO_IN_PROGRESS);
  await h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: REPAIRED, after_photo_url: IMAGES.png });
  const result = await h.api('/api/reports?limit=100', { cookie: senior.cookie });
  assert.equal(JSON.stringify(result.json).includes('base64'), false);
  const item = result.json.reports.find((r) => r.id === report.id);
  assert.equal(item.after_photo_url, null);
  assert.equal(item.has_after_photo, true);
});

test('lists keep HTTPS addresses already stored (new complaints can no longer carry one)', async () => {
  const id = await insertExisting(VALID_ADDRESSES[0]);
  const result = await h.api('/api/reports?limit=100', { cookie: officer.cookie });
  assert.equal(result.json.reports.find((r) => r.id === id).photo_url, VALID_ADDRESSES[0]);
});

test('complaint details return the full image to those allowed to see it', async () => {
  const report = await complaintAt([], { photo_url: IMAGES.png });
  for (const user of [citizen, officer, senior]) {
    const detail = await h.api(`/api/reports/${report.id}`, { cookie: user.cookie });
    assert.equal(detail.status, 200);
    assert.equal(detail.json.report.photo_url, IMAGES.png);
  }
});

test('an unverified complaint and its image stay private', async () => {
  const report = await complaintAt([], { photo_url: IMAGES.png });
  assert.equal((await h.api(`/api/reports/${report.id}`, { cookie: otherCitizen.cookie })).status, 404);
  assert.equal((await h.api(`/api/reports/${report.id}`)).status, 404);
});

// ── Resolution photos ────────────────────────────────────────────────────────

for (const [name, value] of Object.entries(IMAGES)) {
  test(`a ${name} resolution photo is saved`, async () => {
    const report = await complaintAt(PATH_TO_IN_PROGRESS);
    const result = await resolveRoute(report.id, { after_photo_url: value, resolution_description: REPAIRED });
    assert.equal(result.status, 200);
    assert.equal((await stored(report.id)).after_photo_url, value);
  });
}

for (const [label, value] of INVALID_IMAGES.filter(([, v]) => v)) {
  test(`resolution refused with nothing changed: ${label}`, async () => {
    const report = await complaintAt(PATH_TO_IN_PROGRESS);
    const before = await stored(report.id);
    const count = await historyCount(report.id);
    const body = { resolution_description: REPAIRED, after_photo_url: value };

    assert.equal((await h.setStatus(officer, report.id, 'RESOLVED', body)).status, 400);
    assert.equal((await resolveRoute(report.id, body)).status, 400);

    assert.deepEqual(await stored(report.id), before);
    assert.equal(await historyCount(report.id), count);
  });
}

test('citizens cannot set a resolution photo, even on their own complaint', async () => {
  const report = await complaintAt(PATH_TO_IN_PROGRESS);
  const body = { resolution_description: REPAIRED, after_photo_url: IMAGES.png };
  assert.equal((await h.setStatus(citizen, report.id, 'RESOLVED', body)).status, 403);
  assert.equal((await resolveRoute(report.id, body, citizen)).status, 403);
  assert.equal((await stored(report.id)).after_photo_url, null);
});

// ── Existing complaints ──────────────────────────────────────────────────────

test('existing complaints with no image are unaffected', async () => {
  const id = await insertExisting(null);
  const detail = await h.api(`/api/reports/${id}`, { cookie: citizen.cookie });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.report.photo_url, null);
  assert.equal((await h.setStatus(officer, id, 'UNDER_REVIEW')).status, 200);
});

test('existing photos that predate these rules are kept, and work continues', async () => {
  const legacy = 'http://old.example/photo.gif';
  const id = await insertExisting(legacy, legacy);
  for (const status of PATH_TO_IN_PROGRESS) assert.equal((await h.setStatus(officer, id, status)).status, 200, status);
  assert.equal((await h.setStatus(officer, id, 'RESOLVED', { resolution_description: REPAIRED })).status, 200);

  const row = await stored(id);
  assert.equal(row.status, 'RESOLVED');
  assert.equal(row.photo_url, legacy);
  assert.equal(row.after_photo_url, legacy);
});

test('an existing uploaded image of any format stays out of lists', async () => {
  const id = await insertExisting('data:image/gif;base64,R0lGODlhAQABAAAAACw=');
  const result = await h.api('/api/reports?limit=100', { cookie: officer.cookie });
  assert.equal(JSON.stringify(result.json).includes('base64'), false);
  assert.equal(result.json.reports.find((r) => r.id === id).has_photo, true);
});

test('department changes leave the image alone', async () => {
  const report = await complaintAt([], { photo_url: IMAGES.png });
  assert.equal((await h.setDepartment(officer, report.id, 'Other')).status, 200);
  assert.equal((await stored(report.id)).photo_url, IMAGES.png);
});

// ── Persistence after a server restart ───────────────────────────────────────

test('images survive a server restart', async () => {
  const report = await complaintAt(PATH_TO_IN_PROGRESS, { photo_url: IMAGES.png });
  await h.setStatus(officer, report.id, 'RESOLVED', { resolution_description: REPAIRED, after_photo_url: IMAGES.webp });

  await h.stopServer();
  await h.startServer();

  const detail = await h.api(`/api/reports/${report.id}`, { cookie: officer.cookie });
  assert.equal(detail.json.report.photo_url, IMAGES.png);
  assert.equal(detail.json.report.after_photo_url, IMAGES.webp);
});
