/**
 * CivicConnect: in-app notifications for status changes.
 *
 * An officer's status change creates one notification for the person who reported the
 * complaint. Each person can list and mark only their own.
 */

require('./helpers/env');
process.env.TRUST_PROXY = 'loopback';

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');
const { PNG } = require('./fixtures/images.js');

const ADMIN = 1; const CITIZEN = 2; const OFFICER = 3;
let server; let base; let counter = 0;

function call(path, { as = CITIZEN, method = 'GET', body } = {}) {
  counter += 1;
  return fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1', 'X-Forwarded-For': `198.22.0.${counter % 250}`, ...(as ? { Cookie: sessionCookie(as) } : {}) },
    body: body && JSON.stringify(body),
  });
}
const list = async (as = CITIZEN, query = '') => (await call(`/api/notifications${query}`, { as })).json();
const unread = async (as = CITIZEN) => (await (await call('/api/notifications/unread-count', { as })).json()).count;
const setStatus = (id, status, as = OFFICER) => call(`/api/reports/${id}/status`, { as, method: 'PATCH', body: { status } });
function addReport(id, status, user = CITIZEN) {
  db.store.reports.push({ id, user_id: user, category: 'pothole', title: `Case ${id}`, status, lat: 16.18, lng: 75.69, created_at: new Date().toISOString() });
}

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.beforeEach(() => { db.store.reports.length = 0; db.store.notifications = []; });

test('a status change creates exactly one unread notification for the reporter', async () => {
  addReport(1, 'SUBMITTED');
  assert.equal((await setStatus(1, 'UNDER_REVIEW')).status, 200);
  const { notifications, total } = await list();
  assert.equal(total, 1);
  const [n] = notifications;
  assert.deepEqual([n.user_id, n.report_id, n.notification_type, n.title, n.message, n.is_read], [CITIZEN, 1, 'STATUS_CHANGED', 'Case 1', 'UNDER_REVIEW', false]);
  assert.equal(await unread(), 1);
  assert.equal(await unread(OFFICER), 0);
  assert.equal(await unread(ADMIN), 0);
});

test('resolving through the resolve route notifies too', async () => {
  addReport(2, 'IN_PROGRESS');
  const response = await call('/api/reports/2/resolve', { as: OFFICER, method: 'PATCH', body: { after_photo_url: `data:image/png;base64,${PNG.toString('base64')}`, resolution_description: 'Filled' } });
  assert.equal(response.status, 200);
  assert.deepEqual((await list()).notifications.map((n) => n.message), ['RESOLVED']);
});

test('refused changes, and complaints without a reporter, create nothing', async () => {
  addReport(3, 'SUBMITTED');
  addReport(4, 'SUBMITTED', null);
  assert.equal((await setStatus(3, 'RESOLVED')).status, 400);
  assert.equal((await setStatus(3, 'UNDER_REVIEW', CITIZEN)).status, 403);
  assert.equal((await setStatus(4, 'UNDER_REVIEW')).status, 200);
  assert.equal(db.store.notifications.length, 0);
});

test('a person sees and marks only their own notifications', async () => {
  addReport(5, 'SUBMITTED');
  await setStatus(5, 'UNDER_REVIEW');
  const [mine] = (await list()).notifications;
  assert.equal((await list(OFFICER)).total, 0);
  assert.equal((await call(`/api/notifications/${mine.id}/read`, { as: OFFICER, method: 'PATCH' })).status, 404);
  assert.equal((await call('/api/notifications/read-all', { as: OFFICER, method: 'PATCH' })).status, 200);
  assert.equal(await unread(), 1);
  const read = await (await call(`/api/notifications/${mine.id}/read`, { method: 'PATCH' })).json();
  assert.equal(read.notification.is_read, true);
  assert.equal(await unread(), 0);
});

test('mark all as read', async () => {
  addReport(6, 'SUBMITTED');
  await setStatus(6, 'UNDER_REVIEW');
  await setStatus(6, 'VERIFIED');
  assert.equal(await unread(), 2);
  assert.equal((await (await call('/api/notifications/read-all', { method: 'PATCH' })).json()).updated, 2);
  assert.equal(await unread(), 0);
});

test('signed-out callers and bad paging or ids are refused', async () => {
  assert.equal((await call('/api/notifications', { as: null })).status, 401);
  assert.equal((await call('/api/notifications/unread-count', { as: null })).status, 401);
  for (const query of ['?page=0', '?page=abc', '?limit=-1', '?limit=1.5']) {
    assert.equal((await call(`/api/notifications${query}`)).status, 400, query);
  }
  assert.equal((await list(CITIZEN, '?limit=100000')).limit, 100);
  assert.equal((await call('/api/notifications/abc/read', { method: 'PATCH' })).status, 400);
});
