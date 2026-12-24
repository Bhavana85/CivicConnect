'use strict';

const DEMO_DATABASE = 'civicconnect_demo';
const DEMO_USER = 'civicconnect_demo_app';
const TEST_DATABASE = 'civicconnect_test';

function parsePostgresUrl(value, variableName) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${variableName} must be a valid PostgreSQL URL.`);
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Error(`${variableName} must be a PostgreSQL URL.`);
  }
  return url;
}

function getDatabaseConfig() {
  if (process.env.NODE_ENV === 'test-integration') {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString) throw new Error('TEST_DATABASE_URL must be set.');
    const url = parsePostgresUrl(connectionString, 'TEST_DATABASE_URL');
    if (url.search || decodeURIComponent(url.pathname.slice(1)) !== TEST_DATABASE) {
      throw new Error(`TEST_DATABASE_URL must target the isolated ${TEST_DATABASE} database.`);
    }
    return { connectionString, databaseName: TEST_DATABASE, databaseUser: null };
  }

  const connectionString = process.env.DEMO_DATABASE_URL;
  if (!connectionString) throw new Error('DEMO_DATABASE_URL must be set.');

  let url;
  try {
    url = parsePostgresUrl(connectionString, 'DEMO_DATABASE_URL');
    if (
      decodeURIComponent(url.pathname.slice(1)) !== DEMO_DATABASE ||
      decodeURIComponent(url.username) !== DEMO_USER
    ) {
      throw new Error();
    }
  } catch {
    throw new Error(`DEMO_DATABASE_URL must target ${DEMO_DATABASE} using ${DEMO_USER}.`);
  }

  return { connectionString, databaseName: DEMO_DATABASE, databaseUser: DEMO_USER };
}

module.exports = { getDatabaseConfig };
