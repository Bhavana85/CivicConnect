/**
 * CivicConnect: confirmed budget imports on PostgreSQL, all rows in one transaction.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createHarness } = require('./harness');

let h; let senior; let officer; let citizen; let item;
const department = `E2E IT ${crypto.randomBytes(4).toString('hex')}`;
const row = (category, over = {}) => ({ fiscal_year: 2031, department, category, allocated_amount: 100, spent_amount: 10, ...over });
const send = (user, rows) => h.api('/api/budget/import', { method: 'POST', cookie: user.cookie, body: { rows } });
const stored = async () => (await h.sql.query(
  'SELECT category, allocated_amount::float a, spent_amount::float s FROM budget_items WHERE department = $1 ORDER BY category', [department])).rows;

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  senior = await h.seedGovernmentUser('import-senior', 'admin');
  officer = await h.seedGovernmentUser('import-officer', 'government');
  citizen = await h.register('import-citizen');
});
test.after(async () => {
  await h.sql.query('DELETE FROM budget_items WHERE department = $1', [department]);
  await h.close();
});

test('a senior officer adds and changes rows together, with history', async () => {
  assert.deepEqual((await send(senior, [row('a'), row('b')])).json, { created: 2, updated: 0 });
  item = (await h.sql.query("SELECT id FROM budget_items WHERE department = $1 AND category = 'a'", [department])).rows[0];
  const result = await send(senior, [{ id: item.id, allocated_amount: 200, expected: { allocated_amount: 100, spent_amount: 10 } }, row('c')]);
  assert.deepEqual(result.json, { created: 1, updated: 1 });
  assert.deepEqual(await stored(), [{ category: 'a', a: 200, s: 10 }, { category: 'b', a: 100, s: 10 }, { category: 'c', a: 100, s: 10 }]);
  const history = await h.sql.query(
    'SELECT COUNT(*)::int n FROM budget_item_changes c JOIN budget_items i ON i.id = c.budget_item_id WHERE i.department = $1', [department]);
  assert.equal(history.rows[0].n, 4);
});

test('one refused row rolls back the whole import', async () => {
  const before = await stored();
  const change = { id: item.id, spent_amount: 20, expected: { allocated_amount: 200, spent_amount: 10 } };
  for (const bad of [row('a'), row('d', { spent_amount: 500 }), { ...change, expected: { allocated_amount: 1, spent_amount: 1 } }]) {
    const refused = await send(senior, [row('new'), bad]);
    assert.ok(refused.status >= 400 && refused.status < 500, `status ${refused.status}`);
    assert.deepEqual(await stored(), before);
  }
});

test('another officer changes only the spent amount, and a citizen nothing', async () => {
  const before = await stored();
  const change = { id: item.id, spent_amount: 30, expected: { allocated_amount: 200, spent_amount: 10 } };
  assert.equal((await send(officer, [change, row('d')])).status, 403);
  assert.equal((await send(officer, [{ ...change, allocated_amount: 300 }])).status, 403);
  assert.equal((await send(citizen, [change])).status, 403);
  assert.deepEqual(await stored(), before);
  assert.deepEqual((await send(officer, [change])).json, { created: 0, updated: 1 });
});
