/**
 * CivicConnect — integration test database guard
 *
 * Integration tests write to the database, so they only run against the test
 * database named here. The address must be given explicitly: backend/.env is
 * never used, because it points at the real database.
 */

'use strict';

const TEST_DATABASE = 'civicconnect_test';

function requireTestDatabaseUrl(value) {
  if (!value) {
    throw new Error('TEST_DATABASE_URL must be set. Integration tests never read backend/.env.');
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('TEST_DATABASE_URL is not a valid address.');
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Error('TEST_DATABASE_URL must be a PostgreSQL address.');
  }
  if (url.search) {
    // Options such as ?host= change where the connection goes.
    throw new Error('Refusing to run: TEST_DATABASE_URL must not carry connection options.');
  }

  const name = decodeURIComponent(url.pathname.slice(1));
  if (name !== TEST_DATABASE) {
    throw new Error(`Refusing to run: integration tests are limited to ${TEST_DATABASE}, but the target is "${name}".`);
  }
  return value;
}

async function assertConnectedToTestDatabase(client) {
  const { rows } = await client.query('SELECT current_database() AS name');
  if (rows[0].name !== TEST_DATABASE) {
    throw new Error(`Refusing to run: connected to "${rows[0].name}".`);
  }
}

module.exports = { TEST_DATABASE, requireTestDatabaseUrl, assertConnectedToTestDatabase };
