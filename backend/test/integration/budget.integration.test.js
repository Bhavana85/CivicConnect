/**
 * CivicConnect: budget changes on PostgreSQL, with their history.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createHarness } = require('./harness');

let h; let senior; let officer; let id;
const department = `E2E IT ${crypto.randomBytes(4).toString('hex')}`;

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  senior = await h.seedGovernmentUser('budget-senior', 'admin');
  officer = await h.seedGovernmentUser('budget-officer', 'government');
});
test.after(async () => {
  await h.sql.query('DELETE FROM budget_items WHERE department = $1', [department]);
  await h.close();
});

test('adding and editing stores the item and who changed it', async () => {
  const created = await h.api('/api/budget', {
    method: 'POST', cookie: senior.cookie,
    body: { fiscal_year: 2031, department, category: 'ಕಾಮಗಾರಿ', allocated_amount: 100.25 },
  });
  assert.equal(created.status, 201);
  id = created.json.item.id;
  assert.equal(created.json.item.allocated_amount, 100.25);
  const changed = await h.api(`/api/budget/${id}`, { method: 'PATCH', cookie: officer.cookie, body: { spent_amount: 40.5 } });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.item.spent_amount, 40.5);
  const history = (await h.sql.query(
    'SELECT action, changed_by, new_values FROM budget_item_changes WHERE budget_item_id = $1 ORDER BY changed_at', [id])).rows;
  assert.deepEqual(history.map((r) => [r.action, r.changed_by]), [['create', senior.id], ['update', officer.id]]);
  assert.equal(history[1].new_values.spent_amount, 40.5);
  const listed = (await h.api('/api/budget/manage', { cookie: officer.cookie })).json.items.find((i) => i.id === id);
  assert.equal(listed.changed_by_name, officer.full_name);
  assert.equal((await h.api('/api/budget/years')).json.years.includes(2031), true);
});

test('a refused change leaves the item and history alone', async () => {
  const refused = await h.api(`/api/budget/${id}`, { method: 'PATCH', cookie: officer.cookie, body: { spent_amount: 500 } });
  assert.equal(refused.status, 400);
  assert.equal((await h.sql.query('SELECT COUNT(*)::int n FROM budget_item_changes WHERE budget_item_id = $1', [id])).rows[0].n, 2);
});
