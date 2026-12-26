/**
 * CivicConnect: the staff password reset script.
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { resetStaffPassword, connectionString } = require('../scripts/reset-staff-password');

const PASSWORD = 'Staff#New9pass';

function fakeClient({ database = 'civicconnect_demo', account = { id: 'a1', role: 'government', is_active: true } } = {}) {
  const updates = [];
  return {
    updates,
    async query(sql, values) {
      if (sql.includes('current_database')) return { rows: [{ name: database }] };
      if (sql.startsWith('SELECT id')) return { rows: account ? [account] : [] };
      updates.push({ sql, values });
      return { rowCount: 1 };
    },
  };
}

async function run(client, answers = ['civicconnect_demo', PASSWORD, PASSWORD]) {
  const asked = [];
  const output = [];
  const queue = [...answers];
  const done = resetStaffPassword({
    client, email: 'off-cctest@gmail.com', log: (line) => output.push(line),
    ask: async (label, options) => { asked.push({ label, ...options }); return queue.shift(); },
  });
  return { done, asked, output };
}

test('officers and administrators get a new hash, and old sessions end', async () => {
  for (const role of ['government', 'admin']) {
    const client = fakeClient({ account: { id: 'a1', role, is_active: true } });
    const { done, asked, output } = await run(client);
    await done;
    assert.equal(client.updates.length, 1);
    assert.match(client.updates[0].sql, /token_version = token_version \+ 1/);
    assert.ok(await bcrypt.compare(PASSWORD, client.updates[0].values[0]));
    assert.deepEqual(asked.map((a) => a.hidden), [false, true, true]);
    assert.ok(!output.join('\n').includes(PASSWORD));
  }
});

test('nothing changes for a citizen, an unknown email or another database', async () => {
  for (const options of [
    { account: { id: 'c1', role: 'citizen', is_active: true } }, { account: null }, { database: 'civicconnect_test' },
  ]) {
    const client = fakeClient(options);
    const { done, asked } = await run(client);
    await assert.rejects(done);
    assert.equal(client.updates.length, 0);
    assert.equal(asked.length, 0);
  }
});

test('a wrong confirmation, weak, mismatched or garbled password changes nothing, and is not echoed', async () => {
  for (const answers of [
    ['yes'], ['civicconnect_demo', 'short'], ['civicconnect_demo', PASSWORD, `${PASSWORD}x`],
    ['civicconnect_demo', `${PASSWORD}\u001b[A`],
  ]) {
    const client = fakeClient();
    const { done } = await run(client, answers);
    await assert.rejects(done, (error) => !error.message.includes(PASSWORD));
    assert.equal(client.updates.length, 0);
  }
});

test('only the demo database and demo role are accepted, even under NODE_ENV=test', () => {
  const before = process.env.DEMO_DATABASE_URL;
  try {
    for (const url of [
      'postgresql://civicconnect_demo_app@localhost:5432/civicconnect_test',
      'postgresql://postgres@localhost:5432/civicconnect_demo',
      'postgresql://civicconnect_demo_app@localhost:5432/civicconnect_demo?dbname=other',
    ]) {
      process.env.DEMO_DATABASE_URL = url;
      assert.throws(() => connectionString(), url);
    }
    process.env.DEMO_DATABASE_URL = 'postgresql://civicconnect_demo_app@localhost:5432/civicconnect_demo';
    assert.ok(connectionString());
    assert.equal(process.env.NODE_ENV, 'test');
  } finally {
    if (before === undefined) delete process.env.DEMO_DATABASE_URL;
    else process.env.DEMO_DATABASE_URL = before;
  }
});
