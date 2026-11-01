/**
 * CivicConnect — Admin Citizen Support access control tests
 *
 * Verifies that the administrative surface that surfaces citizen support
 * information stays closed to anonymous and non-admin callers, while an
 * authorized admin token is accepted.
 *
 * Run with: npm test
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');

const express = require('express');

const reportsRouter = require('../src/routes/reports');
const { sessionCookie } = require('./helpers/session');

let server;
let baseUrl;

const TEST_USERS = { admin: 1, citizen: 2, government: 3 };

function cookieFor(role) {
  return sessionCookie(TEST_USERS[role]);
}

function api(path, options = {}) {
  return fetch(`${baseUrl}${path}`, options);
}

test.before(async () => {
  // Mount the real router (and therefore the real auth middleware) on a local
  // ephemeral port so the test owns the server lifecycle.
  const app = express();
  app.use(express.json());
  app.use('/api/reports', reportsRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

// ── 7. Unauthorized access ──────────────────────────────────────────────────

test('rejects anonymous access to the citizen support endpoint', async () => {
  const response = await api('/api/reports/10/support');
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, 'No token provided');
});

test('rejects anonymous access when adding citizen support', async () => {
  const response = await api('/api/reports/10/support', { method: 'POST' });
  assert.equal(response.status, 401);
});

test('rejects anonymous access when removing citizen support', async () => {
  const response = await api('/api/reports/10/support', { method: 'DELETE' });
  assert.equal(response.status, 401);
});

test('rejects an invalid token on the citizen support endpoint', async () => {
  const response = await api('/api/reports/10/support', {
    headers: { Cookie: 'cc_session=not-a-real-token' },
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, 'Invalid or expired token');
});

test('rejects an anonymous caller from the admin status workflow', async () => {
  const response = await api('/api/reports/10/status', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'RESOLVED' }),
  });
  assert.equal(response.status, 401);
});

test('rejects a non-admin citizen from the admin status workflow', async () => {
  const response = await api('/api/reports/10/status', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookieFor('citizen'),
    },
    body: JSON.stringify({ status: 'RESOLVED' }),
  });
  assert.equal(response.status, 403);
});

test('rejects a non-admin citizen from admin-only priority updates', async () => {
  const response = await api('/api/reports/10/priority', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookieFor('citizen'),
    },
    body: JSON.stringify({ priority: 'CRITICAL' }),
  });
  assert.equal(response.status, 403);
});

test('an authorized admin token passes the guard', async () => {
  const response = await api('/api/reports/10/support', {
    headers: { Cookie: cookieFor('admin') },
  });
  assert.notEqual(response.status, 401);
  assert.notEqual(response.status, 403);
});
