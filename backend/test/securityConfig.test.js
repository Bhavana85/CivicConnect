/**
 * CivicConnect — startup security checks
 *
 * Starts the real server entry point in child processes to prove it refuses to
 * run without safe configuration. No database or network service is needed.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ENTRY = path.join(__dirname, '..', 'src', 'index.js');
const STRONG_SECRET = crypto.randomBytes(48).toString('hex');
const DEMO_URL = 'postgresql://civicconnect_demo_app:ignored@127.0.0.1:1/civicconnect_demo';

function start(env) {
  // Runtime configuration is explicit; server startup never reads backend/.env.
  const { NODE_TEST_CONTEXT, ...base } = process.env;
  return spawnSync(process.execPath, [ENTRY], {
    env: { ...base, NODE_ENV: 'development', JWT_SECRET: '', DATABASE_URL: '', DEMO_DATABASE_URL: '', ...env },
    encoding: 'utf8',
    timeout: 15000,
  });
}

test('the server refuses to start without a JWT secret', () => {
  const result = start({ DEMO_DATABASE_URL: DEMO_URL });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /JWT_SECRET must be set/);
});

test('the server refuses a short JWT secret', () => {
  const result = start({ JWT_SECRET: 'too-short', DEMO_DATABASE_URL: DEMO_URL });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /JWT_SECRET must be set/);
});

test('the server refuses an obvious placeholder secret', () => {
  const result = start({
    JWT_SECRET: 'please_change_this_value_before_going_to_production',
    DEMO_DATABASE_URL: DEMO_URL,
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /JWT_SECRET must be set/);
});

test('the server refuses to start without the demo database URL, even when DATABASE_URL exists', () => {
  const result = start({ JWT_SECRET: STRONG_SECRET, DATABASE_URL: DEMO_URL });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEMO_DATABASE_URL must be set/);
});

test('the server refuses a URL targeting any database or role other than the demo target', () => {
  const result = start({
    JWT_SECRET: STRONG_SECRET,
    DEMO_DATABASE_URL: 'postgresql://other_role:ignored@127.0.0.1:1/civicconnect',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEMO_DATABASE_URL must target civicconnect_demo using civicconnect_demo_app/);
});

test('the server exits instead of falling back when the database is unreachable', () => {
  const result = start({ JWT_SECRET: STRONG_SECRET, DEMO_DATABASE_URL: DEMO_URL });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Cannot connect to the database/);
});

test('the server cannot run in test mode, which is the only mode with in-memory data', () => {
  const result = start({ NODE_ENV: 'test', JWT_SECRET: STRONG_SECRET, DEMO_DATABASE_URL: DEMO_URL });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cannot run with NODE_ENV=test/);
});

test('production requires an HTTPS frontend origin', () => {
  const result = start({
    NODE_ENV: 'production',
    JWT_SECRET: STRONG_SECRET,
    DEMO_DATABASE_URL: DEMO_URL,
    FRONTEND_URL: 'http://example.test',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /FRONTEND_URL must list the HTTPS/);
});

test('the in-memory store is unavailable outside tests', () => {
  const script = `
    const db = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'models', 'db.js'))});
    console.log(JSON.stringify({ inMemory: db.isInMemory }));
    try { db.store; console.log('store-available'); } catch (err) { console.log('store-refused'); }
  `;
  const { NODE_TEST_CONTEXT, ...base } = process.env;
  const result = spawnSync(process.execPath, ['-e', script], {
    env: { ...base, NODE_ENV: 'development', DEMO_DATABASE_URL: DEMO_URL },
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.match(result.stdout, /"inMemory":false/);
  assert.match(result.stdout, /store-refused/);
});
