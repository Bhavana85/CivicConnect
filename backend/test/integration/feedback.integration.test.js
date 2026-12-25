/**
 * CivicConnect: feedback on PostgreSQL.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./harness');

let h; let citizen; let officer; let complaint;

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  citizen = await h.register('feedback');
  officer = await h.seedGovernmentUser('feedback-officer', 'government');
  complaint = await h.createComplaint(citizen);
});
test.after(async () => { await h.close(); });

const send = (body) => h.api(`/api/feedback/${complaint.id}`, { method: 'POST', cookie: citizen.cookie, body });

test('feedback waits for resolution, is stored once and reaches officers', async () => {
  assert.ok(complaint.id);
  assert.equal((await send({ rating: 5, resolved_confirmation: true })).status, 409);
  await h.sql.query("UPDATE reports SET status = 'RESOLVED' WHERE id = $1", [complaint.id]);
  const both = await Promise.all([1, 2].map(() => send({ rating: 2, resolved_confirmation: false, comment: 'ಇನ್ನೂ ಕಸ ಇದೆ' })));
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  const rows = (await h.sql.query('SELECT comment FROM feedback WHERE report_id = $1', [complaint.id])).rows;
  assert.deepEqual(rows.map((r) => r.comment), ['ಇನ್ನೂ ಕಸ ಇದೆ']);
  const list = await h.api('/api/feedback?rating=2&resolved=false&category=garbage&limit=100', { cookie: officer.cookie });
  assert.equal(list.status, 200);
  assert.ok(list.json.feedback.some((f) => f.report_id === complaint.id && f.citizen_name === citizen.full_name));
  assert.ok(list.json.total >= 1);
  assert.equal((await h.api(`/api/feedback/mine/${complaint.id}`, { cookie: citizen.cookie })).json.feedback.rating, 2);
});
