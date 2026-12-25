/**
 * CivicConnect: adding and editing budget items.
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');

let server; let baseUrl;
const SENIOR = sessionCookie(1);
const CITIZEN = sessionCookie(2);
const OFFICER = sessionCookie(3);

function call(url, { method = 'GET', cookie, body } = {}) {
  return fetch(`${baseUrl}/api/budget${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}
const add = (body, cookie = SENIOR) => call('', { method: 'POST', cookie, body });
const patch = (id, body, cookie = SENIOR) => call(`/${id}`, { method: 'PATCH', cookie, body });
const good = { fiscal_year: 2030, department: 'Test Dept', category: 'Works', allocated_amount: 1000.5, spent_amount: 10 };
const changes = () => db.store.budget_item_changes || [];

test.before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('a senior officer adds and edits an item, and each change is recorded', async () => {
  const created = await add(good);
  assert.equal(created.status, 201);
  const { item } = await created.json();
  assert.equal((await add(good)).status, 409);
  assert.equal((await patch(item.id, { allocated_amount: 2000 })).status, 200);
  assert.deepEqual(changes().map((c) => [c.action, c.changed_by]), [['create', 1], ['update', 1]]);
  assert.equal(changes()[1].old_values.allocated_amount, 1000.5);
  assert.equal(changes()[1].new_values.allocated_amount, 2000);
  const listed = (await (await call('/manage', { cookie: OFFICER })).json()).items.find((i) => i.id === item.id);
  assert.ok(listed.changed_by_name && listed.changed_at);
});

test('an officer changes the spent amount only, and citizens change nothing', async () => {
  const { item } = await (await add({ ...good, category: 'Spent only' })).json();
  assert.equal((await patch(item.id, { spent_amount: 500 }, OFFICER)).status, 200);
  assert.equal((await patch(item.id, { allocated_amount: 5000 }, OFFICER)).status, 403);
  assert.equal((await add({ ...good, category: 'Officer' }, OFFICER)).status, 403);
  assert.equal((await add({ ...good, category: 'Citizen' }, CITIZEN)).status, 403);
  assert.equal((await patch(item.id, { spent_amount: 1 }, CITIZEN)).status, 403);
  assert.equal((await call('/manage', { cookie: CITIZEN })).status, 403);
  assert.equal((await patch(item.id, { spent_amount: 1 }, null)).status, 401);
  assert.equal(db.store.budget_items.find((b) => b.id === item.id).spent_amount, 500);
});

test('amounts and text are validated', async () => {
  const { item } = await (await add({ ...good, category: 'Validation' })).json();
  const before = changes().length;
  for (const change of [
    { allocated_amount: 0 }, { allocated_amount: -1 }, { allocated_amount: '100' }, { allocated_amount: 1.005 },
    { allocated_amount: 1e13 }, { spent_amount: -5 }, { spent_amount: 1001 }, { spent_amount: null },
    { fiscal_year: 1999 }, { fiscal_year: '2030' }, { department: '  ' }, { category: 'x'.repeat(101) }, { description: 5 },
  ]) {
    assert.equal((await patch(item.id, change)).status, 400, JSON.stringify(change).slice(0, 60));
    assert.equal((await add({ ...good, category: 'New', ...change })).status, 400);
  }
  assert.equal((await patch(item.id, {})).status, 400);
  assert.equal((await patch(987654, { spent_amount: 1 })).status, 404);
  assert.equal(changes().length, before);
});

test('reading stays public', async () => {
  assert.equal((await call('?year=2030')).status, 200);
});
