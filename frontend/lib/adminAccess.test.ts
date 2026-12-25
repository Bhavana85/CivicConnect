/**
 * CivicConnect — Admin dashboard access control tests
 *
 * The server decides who may read what. These tests run the frontend's data layer against
 * the real backend on its in-memory test data (no database), and confirm that anonymous,
 * citizen and officer callers are refused, whatever the browser's own storage claims.
 *
 * Run with: node --test lib/adminAccess.test.ts   (needs `npm ci` in backend/ too)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { sortReportsBySupport } from './adminSupport.ts';

const backend = createRequire(new URL('../../backend/test/helpers/env.js', import.meta.url));
backend('./env');
const app = backend('../../src/app');
const { sessionCookie } = backend('./session');

const USERS = { admin: 1, citizen: 2, government: 3 } as const;
type Role = keyof typeof USERS;

interface ApiRejection {
  response?: { status?: number };
}

const globalScope = globalThis as unknown as Record<string, unknown>;
const stored = new Map<string, string>();
globalScope.window = globalScope;
globalScope.localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => { stored.set(key, value); },
  removeItem: (key: string) => { stored.delete(key); },
  clear: () => stored.clear(),
};

// Node's fetch keeps no cookies, so the session cookie is added the way a browser would.
let cookie = '';
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  if (cookie) headers.set('Cookie', cookie);
  return realFetch(input, { ...init, headers });
};

/** A real server session, or none. The browser's stored role is set separately. */
function signInAs(role: Role | null, claimedRole: string | null = role) {
  stored.clear();
  cookie = role ? sessionCookie(USERS[role]) : '';
  if (claimedRole) {
    localStorage.setItem('cc_user_id', String(USERS.admin));
    localStorage.setItem('cc_user_role', claimedRole);
  }
}

const refusedWith = (status: number) => (error: unknown) => {
  assert.equal((error as ApiRejection)?.response?.status, status);
  return true;
};

// Accounts and passwords an older version left behind; loading the data layer removes them.
localStorage.setItem('cc_store_users', '[{"password_hash":"legacy"}]');

let server: { close: () => void };
let api: typeof import('./api.ts');

test.before(async () => {
  const listening = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => listening.once('listening', resolve));
  server = listening;
  process.env.NEXT_PUBLIC_API_URL = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  api = await import('./api.ts');
});

test.after(() => {
  server.close();
  globalThis.fetch = realFetch;
});

test('accounts and passwords are not kept in the browser', async () => {
  assert.equal(localStorage.getItem('cc_store_users'), null);
  signInAs('admin');
  await api.getUsers();
  await api.getReports();
  for (const value of stored.values()) assert.ok(!value.includes('password'));
});

test('the admin dashboard data layer rejects an anonymous caller', async () => {
  signInAs(null, 'admin'); // the browser claims to be an admin, but has no session
  await assert.rejects(() => api.getUsers(), refusedWith(401));
});

test('the admin dashboard data layer rejects a signed-in citizen', async () => {
  signInAs('citizen', 'admin');
  await assert.rejects(() => api.getUsers(), refusedWith(403));
});

test('the admin dashboard data layer rejects a government officer', async () => {
  signInAs('government', 'admin');
  await assert.rejects(() => api.getUsers(), refusedWith(403));
});

test('an authorized admin can load the dashboard data', async () => {
  signInAs('admin');
  const { data } = await api.getUsers();
  assert.ok(data.users.length > 0);
  for (const user of data.users) assert.ok(!('password_hash' in user));
});

test('the admin complaint list carries the citizen support aggregate', async () => {
  signInAs('admin');
  const { data } = await api.getReports();
  assert.ok(data.reports.length > 0);
  for (const report of data.reports) {
    assert.equal(typeof report.upvotes, 'number');
    assert.ok(report.upvotes >= 0);
  }
});

test('the admin complaint list can be ordered by most supported', async () => {
  signInAs('admin');
  const { data } = await api.getReports();
  const counts = sortReportsBySupport(data.reports).map((r) => r.upvotes);
  assert.ok(new Set(counts).size > 1, 'the fixtures need different support counts');
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
});
