/**
 * CivicConnect — integration test guard
 *
 * Proves the integration suite refuses any database except civicconnect_test
 * before a connection is opened. No database is needed: the addresses below
 * cannot be reached.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireTestDatabaseUrl, assertConnectedToTestDatabase } = require('./integration/guard');
const { createHarness } = require('./integration/harness');

const address = (database) => `postgresql://probe:not-a-password@127.0.0.1:1/${database}`;

test('the exact test database is accepted', () => {
  const url = address('civicconnect_test');
  assert.equal(requireTestDatabaseUrl(url), url);
});

for (const [label, database] of [
  ['the real database', 'civicconnect'],
  ['a similar name', 'civicconnect_test2'],
  ['a shorter name', 'civicconnect_tes'],
  ['a different case', 'CIVICCONNECT_TEST'],
  ['a prefixed name', 'old_civicconnect_test'],
  ['no database', ''],
]) {
  test(`refuses ${label}`, () => {
    assert.throws(() => requireTestDatabaseUrl(address(database)), /Refusing to run/);
  });
}

test('an encoded name cannot get past the check', () => {
  assert.throws(() => requireTestDatabaseUrl(address('civicconnect%5Ftest2')), /Refusing to run/);
});

test('connection options cannot redirect the suite', () => {
  for (const option of ['database=civicconnect', 'dbname=civicconnect', 'host=/tmp', 'options=-c%20x%3Dy']) {
    assert.throws(() => requireTestDatabaseUrl(`${address('civicconnect_test')}?${option}`), /Refusing to run/);
  }
});

test('refuses a missing address', () => {
  assert.throws(() => requireTestDatabaseUrl(undefined), /TEST_DATABASE_URL must be set/);
  assert.throws(() => requireTestDatabaseUrl(''), /TEST_DATABASE_URL must be set/);
});

test('refuses something that is not a PostgreSQL address', () => {
  assert.throws(() => requireTestDatabaseUrl('not an address'), /not a valid address/);
  assert.throws(() => requireTestDatabaseUrl('mysql://u@127.0.0.1/civicconnect_test'), /must be a PostgreSQL address/);
});

test('error messages never include the password', () => {
  assert.throws(() => requireTestDatabaseUrl(address('civicconnect')), (err) => {
    assert.equal(err.message.includes('not-a-password'), false);
    return true;
  });
});

test('a mismatch after connecting is refused', async () => {
  const client = { query: async () => ({ rows: [{ name: 'civicconnect' }] }) };
  await assert.rejects(() => assertConnectedToTestDatabase(client), /connected to "civicconnect"/);
});

test('the harness ignores DATABASE_URL and refuses without TEST_DATABASE_URL', async () => {
  const saved = { test: process.env.TEST_DATABASE_URL, app: process.env.DATABASE_URL };
  delete process.env.TEST_DATABASE_URL;
  process.env.DATABASE_URL = address('civicconnect_test');
  try {
    await assert.rejects(() => createHarness(), /TEST_DATABASE_URL must be set/);
  } finally {
    if (saved.test === undefined) delete process.env.TEST_DATABASE_URL;
    else process.env.TEST_DATABASE_URL = saved.test;
    if (saved.app === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = saved.app;
  }
});

test('the harness refuses the real database without connecting', async () => {
  const saved = process.env.TEST_DATABASE_URL;
  process.env.TEST_DATABASE_URL = address('civicconnect');
  try {
    await assert.rejects(() => createHarness(), /Refusing to run/);
  } finally {
    if (saved === undefined) delete process.env.TEST_DATABASE_URL;
    else process.env.TEST_DATABASE_URL = saved;
  }
});
