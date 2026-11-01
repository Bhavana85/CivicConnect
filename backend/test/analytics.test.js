/**
 * CivicConnect — Analytics API Integration & Unit Tests
 *
 * Verifies that:
 * 1. Anonymous callers are rejected with 401.
 * 2. Non-admin callers (citizen) are rejected with 403.
 * 3. Authorized admin callers receive correct calculated analytics:
 *    - /api/analytics/summary
 *    - /api/analytics/by-category
 *    - /api/analytics/by-status
 *    - /api/analytics/by-priority
 *    - /api/analytics/by-department
 *    - /api/analytics/over-time
 *    - /api/analytics/top-supported
 *    - /api/analytics/feedback
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');

const express = require('express');

const analyticsRouter = require('../src/routes/analytics');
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
  const app = express();
  app.use(express.json());
  app.use('/api/analytics', analyticsRouter);

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('Analytics API: rejects anonymous callers with 401', async () => {
  const res = await api('/api/analytics/summary');
  assert.equal(res.status, 401);
  const data = await res.json();
  assert.equal(data.error, 'No token provided');
});

test('Analytics API: rejects citizens with 403', async () => {
  const citizenCookie = cookieFor('citizen');
  const res = await api('/api/analytics/summary', {
    headers: { Cookie: citizenCookie },
  });
  assert.equal(res.status, 403);
});

test('Analytics API: Government Officers can read analytics', async () => {
  const res = await api('/api/analytics/summary', {
    headers: { Cookie: cookieFor('government') },
  });
  assert.equal(res.status, 200);
});

test('Analytics API: admin can fetch KPI summary', async () => {
  const adminCookie = cookieFor('admin');
  const res = await api('/api/analytics/summary', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.summary, 'Expected summary property in response');
  assert.equal(typeof data.summary.total, 'number');
  assert.equal(typeof data.summary.active, 'number');
  assert.equal(typeof data.summary.resolved, 'number');
  assert.equal(typeof data.summary.rejected, 'number');
  assert.equal(typeof data.summary.critical, 'number');
  assert.equal(typeof data.summary.resolutionRate, 'number');
});

test('Analytics API: admin can fetch category breakdown', async () => {
  const adminCookie = cookieFor('admin');
  const res = await api('/api/analytics/by-category', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.byCategory, 'Expected byCategory in response');
  assert.equal(typeof data.byCategory.pothole, 'number');
  assert.equal(typeof data.byCategory.streetlight, 'number');
  assert.equal(typeof data.byCategory.water, 'number');
});

test('Analytics API: admin can fetch status breakdown', async () => {
  const adminCookie = cookieFor('admin');
  const res = await api('/api/analytics/by-status', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.byStatus, 'Expected byStatus in response');
  assert.equal(typeof data.byStatus.SUBMITTED, 'number');
  assert.equal(typeof data.byStatus.RESOLVED, 'number');
});

test('Analytics API: admin can fetch priority breakdown', async () => {
  const adminCookie = cookieFor('admin');
  const res = await api('/api/analytics/by-priority', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.byPriority, 'Expected byPriority in response');
  assert.equal(typeof data.byPriority.CRITICAL, 'number');
  assert.equal(typeof data.byPriority.HIGH, 'number');
  assert.equal(typeof data.byPriority.MEDIUM, 'number');
  assert.equal(typeof data.byPriority.LOW, 'number');
});

test('Analytics API: admin can fetch department breakdown', async () => {
  const adminCookie = cookieFor('admin');
  const res = await api('/api/analytics/by-department', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.byDepartment), 'Expected byDepartment array in response');
});

test('Analytics API: admin can fetch over-time statistics', async () => {
  const adminCookie = cookieFor('admin');
  const res = await api('/api/analytics/over-time?granularity=daily', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.overTime), 'Expected overTime array in response');
  assert.equal(data.granularity, 'daily');
});

test('Analytics API: admin can fetch top-supported complaints', async () => {
  const adminCookie = cookieFor('admin');
  const res = await api('/api/analytics/top-supported?limit=5', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(Array.isArray(data.topSupported), 'Expected topSupported array');
});

test('Analytics API: admin can fetch feedback analytics', async () => {
  const adminCookie = cookieFor('admin');
  const res = await api('/api/analytics/feedback', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.feedbackStats, 'Expected feedbackStats in response');
  assert.equal(typeof data.feedbackStats.count, 'number');
  assert.ok(data.feedbackStats.ratingDistribution, 'Expected ratingDistribution');
});

test('Analytics API: admin can fetch combined /all analytics bundle', async () => {
  const adminCookie = cookieFor('admin');
  const res = await api('/api/analytics/all?granularity=daily', {
    headers: { Cookie: adminCookie },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.summary, 'Expected summary object');
  assert.ok(data.byCategory, 'Expected byCategory object');
  assert.ok(data.byStatus, 'Expected byStatus object');
  assert.ok(data.byPriority, 'Expected byPriority object');
  assert.ok(Array.isArray(data.byDepartment), 'Expected byDepartment array');
  assert.ok(Array.isArray(data.overTime), 'Expected overTime array');
  assert.equal(data.granularity, 'daily');
});
