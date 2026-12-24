/**
 * CivicConnect — department configuration and assignment
 *
 * Checks the provisional configuration, and the same assignment rules on the
 * in-memory store that the PostgreSQL suite checks on the real database.
 *
 * Run with: npm test
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');

const reportsRouter = require('../src/routes/reports');
const {
  PROVISIONAL_NOTE,
  CATEGORY_DEPARTMENTS,
  DEPARTMENTS,
  suggestDepartment,
  isValidDepartment,
} = require('../src/config/departments');
const { sessionCookie } = require('./helpers/session');

const EXPECTED = {
  pothole: 'Roads & Infrastructure',
  streetlight: 'Electricity',
  water: 'Water Supply',
  sewage: 'Drainage & Sewage',
  garbage: 'Waste Management',
  other: 'Other',
};

const USERS = { admin: 1, citizen: 2, government: 3 };
const REPORT_ID = 10;

let server;
let baseUrl;

function api(apiPath, { role, method = 'GET', body } = {}) {
  return fetch(`${baseUrl}${apiPath}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(role ? { Cookie: sessionCookie(USERS[role]) } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const assign = (role, department, extra = {}) => api(`/api/reports/${REPORT_ID}/department`, {
  role, method: 'PATCH', body: { department, ...extra },
});

test.before(async () => {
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

// ── Configuration ────────────────────────────────────────────────────────────

test('the six provisional mappings are configured', () => {
  assert.deepEqual({ ...CATEGORY_DEPARTMENTS }, EXPECTED);
  assert.deepEqual([...DEPARTMENTS], Object.values(EXPECTED));
});

for (const [category, department] of Object.entries(EXPECTED)) {
  test(`${category} suggests ${department}`, () => {
    assert.equal(suggestDepartment(category), department);
    assert.equal(isValidDepartment(department), true);
  });
}

test('the configuration is labelled provisional', () => {
  assert.match(PROVISIONAL_NOTE, /provisional/i);
  assert.match(PROVISIONAL_NOTE, /not a verified official/i);
  const source = fs.readFileSync(path.join(__dirname, '../src/config/departments.js'), 'utf8');
  assert.match(source, /PROVISIONAL\. These names are working labels/);
});

test('the configuration cannot be changed while running', () => {
  assert.equal(Object.isFrozen(CATEGORY_DEPARTMENTS), true);
  assert.equal(Object.isFrozen(DEPARTMENTS), true);
});

test('every department fits the database column', () => {
  for (const department of DEPARTMENTS) assert.ok(department.length <= 100, department);
});

test('the mappings match migration 004, which the baseline check verifies', () => {
  const file = path.join(__dirname, '../../database/migrations/004_add_department_to_reports.sql');
  const migration = fs.readFileSync(file, 'utf8');
  for (const [category, department] of Object.entries(EXPECTED)) {
    if (category === 'other') assert.ok(migration.includes(`ELSE '${department}'`));
    else assert.ok(migration.includes(`WHEN category = '${category}' THEN '${department}'`), category);
  }
});

test('an unknown category gets no suggestion', () => {
  for (const category of ['road', '', undefined, null, 'constructor', '__proto__', 'toString']) {
    assert.equal(suggestDepartment(category), null, String(category));
  }
});

test('near matches are not valid departments', () => {
  for (const name of ['roads & infrastructure', 'Other ', ' Other', 'Roads', '', null, undefined, 1, {}, ['Other']]) {
    assert.equal(isValidDepartment(name), false, String(name));
  }
});

// ── Assignment rules on the in-memory store ──────────────────────────────────

test('a new complaint receives the suggested department', async () => {
  const response = await api('/api/reports', {
    role: 'citizen',
    method: 'POST',
    body: { category: 'sewage', title: 'Overflowing drain', lat: 16.18, lng: 75.69, department: 'Other' },
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).report.department, 'Drainage & Sewage');
});

test('anonymous callers and citizens cannot assign a department', async () => {
  assert.equal((await assign(undefined, 'Other')).status, 401);
  assert.equal((await assign('citizen', 'Other')).status, 403);
});

test('an officer can assign a department and the change is recorded', async () => {
  const response = await assign('government', 'Electricity', { remark: 'Cable fault' });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.report.department, 'Electricity');
  assert.match(data.history_entry.remark, /^Department changed from .* to Electricity: Cable fault$/);
  assert.equal(data.history_entry.changed_by, USERS.government);
  assert.equal(data.history_entry.changed_by_role, 'government');
  assert.ok(data.history_entry.changed_at);
});

test('a senior administrator can assign a department', async () => {
  const response = await assign('admin', 'Water Supply');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).history_entry.changed_by_role, 'admin');
});

test('saving the same department records nothing', async () => {
  const response = await assign('admin', 'Water Supply');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).history_entry, null);
});

test('invalid requests are refused', async () => {
  assert.equal((await assign('admin', 'Not a department')).status, 400);
  assert.equal((await assign('admin', '')).status, 400);
  assert.equal((await assign('admin', 'Other', { remark: 5 })).status, 400);
  assert.equal((await api(`/api/reports/${REPORT_ID}/department`, { role: 'admin', method: 'PATCH' })).status, 400);
});

test('an unknown complaint returns 404', async () => {
  const response = await api('/api/reports/999999/department', { role: 'admin', method: 'PATCH', body: { department: 'Other' } });
  assert.equal(response.status, 404);
});

test('only government users can read the department list', async () => {
  assert.equal((await api('/api/reports/departments')).status, 401);
  assert.equal((await api('/api/reports/departments', { role: 'citizen' })).status, 403);
  const response = await api('/api/reports/departments', { role: 'government' });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.deepEqual(data.departments, Object.values(EXPECTED));
  assert.deepEqual(data.category_departments, EXPECTED);
  assert.equal(data.provisional, true);
  assert.equal(data.note, PROVISIONAL_NOTE);
});
