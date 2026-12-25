/**
 * CivicConnect — the transaction helper on PostgreSQL
 *
 * Drives db.transaction directly, because a request cannot stop between two
 * statements. That is the moment a lost connection reaches the process as an
 * 'error' event, and it would stop the server if nothing were listening.
 *
 * Run with: TEST_DATABASE_URL set to the civicconnect_test address, then
 *   npm run test:integration
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');
const { requireTestDatabaseUrl, assertConnectedToTestDatabase } = require('./guard');

const databaseUrl = requireTestDatabaseUrl(process.env.TEST_DATABASE_URL);

// db.js loads backend/.env through dotenv. These tests never read that file.
require.cache[require.resolve('dotenv')] = { loaded: true, exports: { config() {} } };
// The server's own integration setting: config/database.js then reads TEST_DATABASE_URL and
// refuses any database other than civicconnect_test.
process.env.NODE_ENV = 'test-integration';
const db = require('../../src/models/db');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ORIGINAL = 'original value';

let sql;
let reportId;

async function assignedTo() {
  return (await sql.query('SELECT assigned_to FROM reports WHERE id = $1', [reportId])).rows[0].assigned_to;
}

function setAssignedTo(client, value) {
  return client.query('UPDATE reports SET assigned_to = $1 WHERE id = $2', [value, reportId]);
}

async function backendPid(client) {
  return (await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
}

test.before(async () => {
  sql = new Client({ connectionString: databaseUrl });
  await sql.connect();
  await assertConnectedToTestDatabase(sql);
  const { rows } = await sql.query(
    `INSERT INTO reports (category, title, location, assigned_to)
     VALUES ('other', 'E2E IT transaction complaint', ST_GeogFromText('SRID=4326;POINT(75.6958 16.1806)'), $1)
     RETURNING id`,
    [ORIGINAL],
  );
  reportId = rows[0].id;
});

test.after(async () => {
  await sql?.end();
});

test.beforeEach(async () => {
  await sql.query('UPDATE reports SET assigned_to = $1 WHERE id = $2', [ORIGINAL, reportId]);
});

test('the helper is on the test database', async () => {
  await db.transaction((client) => assertConnectedToTestDatabase(client));
});

test('work commits when it returns, and its result reaches the caller', async () => {
  const result = await db.transaction(async (client) => {
    await setAssignedTo(client, 'committed');
    return 'done';
  });
  assert.equal(result, 'done');
  assert.equal(await assignedTo(), 'committed');
});

test('nothing is visible to other connections before the commit', async () => {
  await db.transaction(async (client) => {
    await setAssignedTo(client, 'not yet');
    assert.equal(await assignedTo(), ORIGINAL);
  });
  assert.equal(await assignedTo(), 'not yet');
});

test('a thrown error rolls back and reaches the caller unchanged', async () => {
  const failure = new Error('stop here');
  await assert.rejects(db.transaction(async (client) => {
    await setAssignedTo(client, 'rolled back');
    throw failure;
  }), (err) => err === failure);
  assert.equal(await assignedTo(), ORIGINAL);
});

test('a failing statement rolls back the statements before it', async () => {
  await assert.rejects(db.transaction(async (client) => {
    await setAssignedTo(client, 'rolled back');
    await setAssignedTo(client, 'x'.repeat(256));
  }), /value too long/);
  assert.equal(await assignedTo(), ORIGINAL);
});

test('a connection lost between statements rolls back and does not stop the process', async () => {
  await assert.rejects(db.transaction(async (client) => {
    await setAssignedTo(client, 'rolled back');
    await sql.query('SELECT pg_terminate_backend($1)', [await backendPid(client)]);
    await sleep(200);
    await client.query('SELECT 1');
  }));
  assert.equal(await assignedTo(), ORIGINAL);
  await db.transaction((client) => setAssignedTo(client, 'after the loss'));
  assert.equal(await assignedTo(), 'after the loss');
});

test('a connection lost during a statement rolls back and does not stop the process', async () => {
  await assert.rejects(db.transaction(async (client) => {
    await setAssignedTo(client, 'rolled back');
    const pid = await backendPid(client);
    const running = client.query('SELECT pg_sleep(5)').then(() => null, (err) => err);
    await sleep(100);
    await sql.query('SELECT pg_terminate_backend($1)', [pid]);
    throw await running;
  }));
  assert.equal(await assignedTo(), ORIGINAL);
  await db.transaction((client) => setAssignedTo(client, 'after the loss'));
  assert.equal(await assignedTo(), 'after the loss');
});

test('a connection lost before the last statement returns does not leave a change', async () => {
  await assert.rejects(db.transaction(async (client) => {
    await setAssignedTo(client, 'rolled back');
    await sql.query('SELECT pg_terminate_backend($1)', [await backendPid(client)]);
    await sleep(200);
  }));
  assert.equal(await assignedTo(), ORIGINAL);
});

test('failed transactions give their connections back', async () => {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    await assert.rejects(db.transaction(async () => {
      throw new Error('stop here');
    }), /stop here/);
  }
  await db.transaction((client) => setAssignedTo(client, 'still working'));
  assert.equal(await assignedTo(), 'still working');
});

test('lost connections are replaced', async () => {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    await assert.rejects(db.transaction(async (client) => {
      await sql.query('SELECT pg_terminate_backend($1)', [await backendPid(client)]);
      await sleep(30);
      await client.query('SELECT 1');
    }));
  }
  await db.transaction((client) => setAssignedTo(client, 'still working'));
  assert.equal(await assignedTo(), 'still working');
});
