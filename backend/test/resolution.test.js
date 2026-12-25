/**
 * CivicConnect — resolution rules on the in-memory store
 *
 * The same request rules the PostgreSQL suite checks on the real database.
 * Transactions and concurrency are only meaningful there.
 *
 * Run with: npm test
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const reportsRouter = require('../src/routes/reports');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');

const USERS = { admin: 1, citizen: 2, government: 3 };
const DESCRIPTION = 'Drain cleared and cover replaced.';
const PHOTO = require('./fixtures/images').IMAGES.png;

let server;
let baseUrl;

function api(apiPath, role, body) {
  return fetch(`${baseUrl}${apiPath}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...(role ? { Cookie: sessionCookie(USERS[role]) } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** A complaint waiting to be resolved, so each test owns its starting point. */
function inProgressReport() {
  const report = { ...db.store.reports[0], id: ++db.store.nextId, status: 'IN_PROGRESS', resolution_description: null };
  db.store.reports.push(report);
  return report;
}

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/reports', reportsRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('resolving saves the description, resolver and history', async () => {
  const report = inProgressReport();
  const response = await api(`/api/reports/${report.id}/status`, 'government', {
    status: 'RESOLVED', resolution_description: `  ${DESCRIPTION}  `, remark: 'Checked on site',
  });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.report.resolution_description, DESCRIPTION);
  assert.equal(data.history_entry.remark, `Resolution: ${DESCRIPTION} | Remark: Checked on site`);
  assert.equal(report.resolved_by, USERS.government);
});

test('/resolve saves the description', async () => {
  const report = inProgressReport();
  const response = await api(`/api/reports/${report.id}/resolve`, 'admin', { after_photo_url: PHOTO, resolution_description: DESCRIPTION });
  assert.equal(response.status, 200);
  assert.equal(report.resolution_description, DESCRIPTION);
  const entry = db.store.report_status_history.at(-1);
  assert.equal(entry.remark, `Resolution: ${DESCRIPTION}`);
});

for (const [label, value] of [
  ['missing', undefined],
  ['null', null],
  ['empty', ''],
  ['only spaces', '   '],
  ['too long', 'x'.repeat(2001)],
  ['a number', 5],
  ['an object', { text: 'x' }],
  ['a null character', 'a\u0000b'],
]) {
  test(`resolving is refused when the description is ${label}`, async () => {
    const report = inProgressReport();
    assert.equal((await api(`/api/reports/${report.id}/status`, 'government', { status: 'RESOLVED', resolution_description: value })).status, 400);
    assert.equal((await api(`/api/reports/${report.id}/resolve`, 'government', { after_photo_url: PHOTO, resolution_description: value })).status, 400);
    assert.equal(report.status, 'IN_PROGRESS');
    assert.equal(report.resolution_description, null);
  });
}

test('a description at the limit is accepted', async () => {
  const report = inProgressReport();
  const response = await api(`/api/reports/${report.id}/status`, 'government', { status: 'RESOLVED', resolution_description: 'x'.repeat(2000) });
  assert.equal(response.status, 200);
});

test('a description sent with another status is refused', async () => {
  const report = inProgressReport();
  report.status = 'SUBMITTED';
  const response = await api(`/api/reports/${report.id}/status`, 'government', { status: 'UNDER_REVIEW', resolution_description: DESCRIPTION });
  assert.equal(response.status, 400);
  assert.equal(report.status, 'SUBMITTED');
});

test('reopening keeps the earlier resolution', async () => {
  const report = inProgressReport();
  await api(`/api/reports/${report.id}/status`, 'government', { status: 'RESOLVED', resolution_description: DESCRIPTION });
  const response = await api(`/api/reports/${report.id}/status`, 'admin', { status: 'IN_PROGRESS' });
  assert.equal(response.status, 200);
  assert.equal(report.resolution_description, DESCRIPTION);
  assert.equal(report.resolved_by, USERS.government);
});

test('an empty body is refused rather than failing', async () => {
  const report = inProgressReport();
  assert.equal((await api(`/api/reports/${report.id}/status`, 'government')).status, 400);
  assert.equal((await api(`/api/reports/${report.id}/resolve`, 'government')).status, 400);
});

test('citizens and anonymous callers cannot resolve', async () => {
  const report = inProgressReport();
  const body = { status: 'RESOLVED', resolution_description: DESCRIPTION };
  assert.equal((await api(`/api/reports/${report.id}/status`, undefined, body)).status, 401);
  assert.equal((await api(`/api/reports/${report.id}/status`, 'citizen', body)).status, 403);
  assert.equal(report.status, 'IN_PROGRESS');
  assert.equal(report.resolution_description, null);
});
