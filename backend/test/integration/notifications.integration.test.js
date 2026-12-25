/**
 * CivicConnect: status-change notifications on PostgreSQL.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./harness');

let h; let citizen; let other; let officer;

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  citizen = await h.register('notify');
  other = await h.register('notify-other');
  officer = await h.seedGovernmentUser('notify-officer', 'government');
});
test.after(async () => { await h.close(); });

const rows = async (reportId) => (await h.sql.query(
  'SELECT user_id, notification_type, title, message, is_read FROM notifications WHERE report_id = $1 ORDER BY created_at', [reportId],
)).rows;

test('one notification per change, for the reporter only, even when two officers race', async () => {
  const report = await h.createComplaint(citizen);
  const both = await Promise.all([1, 2].map(() => h.setStatus(officer, report.id, 'UNDER_REVIEW')));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.deepEqual(await rows(report.id), [{ user_id: citizen.id, notification_type: 'STATUS_CHANGED', title: report.title, message: 'UNDER_REVIEW', is_read: false }]);

  const mine = await h.api('/api/notifications', { cookie: citizen.cookie });
  assert.equal(mine.json.total, 1);
  assert.equal((await h.api('/api/notifications', { cookie: other.cookie })).json.total, 0);
  const id = mine.json.notifications[0].id;
  assert.equal((await h.api(`/api/notifications/${id}/read`, { method: 'PATCH', cookie: other.cookie })).status, 404);
  assert.equal((await h.api('/api/notifications/unread-count', { cookie: citizen.cookie })).json.count, 1);
  assert.equal((await h.api(`/api/notifications/${id}/read`, { method: 'PATCH', cookie: citizen.cookie })).status, 200);
  assert.equal((await h.api('/api/notifications/unread-count', { cookie: citizen.cookie })).json.count, 0);
});

test('if the notification cannot be saved, the status does not change either', async () => {
  const report = await h.createComplaint(citizen);
  const changes = async () => (await h.sql.query('SELECT COUNT(*)::int AS n FROM report_status_history WHERE report_id = $1', [report.id])).rows[0].n;
  const before = await changes();
  // Break only this complaint's notification.
  await h.sql.query(`ALTER TABLE notifications ADD CONSTRAINT e2e_it_block CHECK (report_id <> '${report.id}')`);
  try {
    assert.equal((await h.setStatus(officer, report.id, 'UNDER_REVIEW')).status, 500);
    const after = await h.sql.query('SELECT status FROM reports WHERE id = $1', [report.id]);
    assert.equal(after.rows[0].status, 'SUBMITTED');
    assert.equal((await rows(report.id)).length, 0);
    assert.equal(await changes(), before);
  } finally {
    await h.sql.query('ALTER TABLE notifications DROP CONSTRAINT e2e_it_block');
  }
});
