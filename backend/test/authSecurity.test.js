/**
 * CivicConnect — authentication and authorization security tests
 *
 * Runs against the real application (middleware, CSRF and rate limits included)
 * using the in-memory test store.
 *
 * Run with: npm test
 */

require('./helpers/env');

// These tests give each account its own client address, as a deployment behind
// one reverse proxy would. proxyRateLimit.test.js covers the default of no proxy.
process.env.TRUST_PROXY = 'loopback';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = require('../src/app');
const db = require('../src/models/db');
const otpDelivery = require('../src/services/otpDelivery');
const { COOKIE_NAME } = require('../src/services/session');
const { sessionCookie } = require('./helpers/session');
const { passwords } = require('./fixtures/memStore');

const ADMIN = 1;
const CITIZEN = 2;
const OFFICER = 3;
const SECRET = process.env.JWT_SECRET;

let server;
let baseUrl;
let nextEmail = 0;
let nextAddress = 0;

const JSON_HEADERS = { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' };

function send(path, { method = 'GET', cookie, body, headers = {} } = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...JSON_HEADERS, ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const login = (identifier, password, roleType) =>
  send('/api/auth/login', { method: 'POST', body: { identifier, password, roleType } });

function newCitizen(overrides = {}) {
  nextEmail += 1;
  return {
    full_name: 'New Citizen',
    email: `citizen${nextEmail}-cctest@gmail.com`,
    phone: String(8000000000 + nextEmail),
    password: `Tt1!${crypto.randomBytes(8).toString('hex')}`,
    area_type: 'ward',
    ward_number: 5,
    ...overrides,
  };
}

// Each account comes from its own client address, so the per-address
// registration limit is not shared between tests.
function register(account) {
  nextAddress += 1;
  return send('/api/auth/register', {
    method: 'POST',
    body: account,
    headers: { 'X-Forwarded-For': `198.51.100.${nextAddress}` },
  });
}

// Sign-up no longer signs anyone in. This registers, then signs in with the same password,
// which is how a citizen gets a session before verifying their email.
async function signUpAndLogin(account) {
  const created = await register(account);
  assert.equal(created.status, 202);
  const response = await login(account.email, account.password, 'citizen');
  assert.equal(response.status, 200);
  return response;
}

function cookieFrom(response) {
  const header = response.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return header ? header.split(';')[0] : null;
}

function user(id) {
  return db.store.users.find((u) => u.id === id);
}

function resetAccount(id) {
  Object.assign(user(id), { is_active: true, token_version: 0 });
}

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

// ── Registration and password hashing ───────────────────────────────────────

test('registration stores a bcrypt hash, never the password, and signs nobody in', async () => {
  const account = newCitizen();
  const response = await register(account);
  assert.equal(response.status, 202);
  assert.equal(cookieFrom(response), null, 'registration must not set a session');

  const body = await response.json();
  assert.equal('user' in body, false);
  assert.equal('token' in body, false);
  assert.match(body.message, /If this email address can be used/);

  const stored = db.store.users.find((u) => u.email === account.email);
  assert.notEqual(stored.password_hash, account.password);
  assert.match(stored.password_hash, /^\$2[aby]\$12\$/);
  assert.equal(await bcrypt.compare(account.password, stored.password_hash), true);
});

test('registration cannot choose a role', async () => {
  const account = newCitizen({ role: 'admin' });
  assert.equal((await register(account)).status, 202);
  assert.equal(db.store.users.find((u) => u.email === account.email).role, 'citizen');
});

test('registering an email that already has an account looks the same and changes nothing', async () => {
  const account = newCitizen();
  const first = await register(account);
  const before = { ...db.store.users.find((u) => u.email === account.email) };
  const again = await register(newCitizen({ email: account.email.toUpperCase() }));
  assert.equal(first.status, 202);
  assert.equal(again.status, 202);
  assert.equal(db.store.users.filter((u) => u.email === account.email).length, 1);
  assert.equal(db.store.users.find((u) => u.email === account.email).full_name, before.full_name);
});

// ── Login ───────────────────────────────────────────────────────────────────

test('a valid login sets an HttpOnly SameSite=Strict cookie and returns no token', async () => {
  const response = await login('citizen-cctest@gmail.com', passwords.citizen, 'citizen');
  assert.equal(response.status, 200);

  const body = await response.json();
  assert.equal(body.user.role, 'citizen');
  assert.equal('token' in body, false);
  assert.equal(JSON.stringify(body).includes('password_hash'), false);

  const header = response.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`));
  assert.match(header, /HttpOnly/i);
  assert.match(header, /SameSite=Strict/i);
  assert.match(header, /Max-Age=\d+/i);
  assert.match(header, /Path=\//i);
});

test('the Secure cookie flag is set in production', () => {
  const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const { setSessionCookie } = require('../src/services/session');
    let options;
    setSessionCookie({ cookie: (name, value, opts) => { options = opts; } }, { id: 1, token_version: 0 });
    assert.equal(options.secure, true);
    assert.equal(options.httpOnly, true);
  } finally {
    process.env.NODE_ENV = previous;
  }
});

test('login succeeds for a non-Gmail government email', async () => {
  const response = await login('officer-cctest@gmail.com', passwords.government, 'government');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.role, 'government');
});

test('Senior Administrators sign in through the Government section', async () => {
  const response = await login('admin-cctest@gmail.com', passwords.admin, 'government');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.role, 'admin');
});

test('there is no separate admin login section', async () => {
  const response = await login('admin-cctest@gmail.com', passwords.admin, 'admin');
  assert.equal(response.status, 400);
});

test('an account cannot sign in through the wrong section', async () => {
  const asGovernment = await login('citizen-cctest@gmail.com', passwords.citizen, 'government');
  assert.equal(asGovernment.status, 401);
  const asCitizen = await login('officer-cctest@gmail.com', passwords.government, 'citizen');
  assert.equal(asCitizen.status, 401);
});

test('a wrong password and an unknown account give the same answer', async () => {
  const wrong = await login('admin-cctest@gmail.com', 'Wrong!pass1', 'government');
  const unknown = await login('nobody-cctest@gmail.com', 'Wrong!pass1', 'government');
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(await wrong.json(), await unknown.json());
  assert.equal(wrong.headers.getSetCookie().length, 0);
});

test('non-string credentials are rejected', async () => {
  const response = await login({ $ne: null }, { $ne: null }, 'citizen');
  assert.equal(response.status, 400);
});

// ── Session tokens ──────────────────────────────────────────────────────────

test('/me returns the current user for a valid session', async () => {
  const response = await send('/api/auth/me', { cookie: sessionCookie(OFFICER) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.user.role, 'government');
  assert.ok(body.permissions.includes('complaints.manage'));
  assert.equal(body.permissions.includes('users.manage'), false);
});

test('requests without a session are rejected', async () => {
  assert.equal((await send('/api/auth/me')).status, 401);
});

test('a tampered token is rejected', async () => {
  const [header, payload, signature] = sessionCookie(CITIZEN).split('=')[1].split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  const forged = Buffer.from(JSON.stringify({ ...claims, uid: ADMIN })).toString('base64url');
  const response = await send('/api/auth/me', { cookie: `${COOKIE_NAME}=${header}.${forged}.${signature}` });
  assert.equal(response.status, 401);
});

test('a token signed with another key is rejected', async () => {
  const token = jwt.sign({ uid: ADMIN, tv: 0 }, crypto.randomBytes(48).toString('hex'), { algorithm: 'HS256' });
  assert.equal((await send('/api/auth/me', { cookie: `${COOKIE_NAME}=${token}` })).status, 401);
});

test('an expired token is rejected', async () => {
  const token = jwt.sign({ uid: ADMIN, tv: 0 }, SECRET, { algorithm: 'HS256', expiresIn: -10 });
  assert.equal((await send('/api/auth/me', { cookie: `${COOKIE_NAME}=${token}` })).status, 401);
});

test('a token using a different algorithm is rejected', async () => {
  const token = jwt.sign({ uid: ADMIN, tv: 0 }, SECRET, { algorithm: 'HS512' });
  assert.equal((await send('/api/auth/me', { cookie: `${COOKIE_NAME}=${token}` })).status, 401);
});

test('an unsigned alg=none token is rejected', async () => {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const token = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ uid: ADMIN, tv: 0 })}.`;
  assert.equal((await send('/api/auth/me', { cookie: `${COOKIE_NAME}=${token}` })).status, 401);
});

test('the old unsigned browser token format is rejected', async () => {
  const token = Buffer.from(JSON.stringify({ id: ADMIN, role: 'admin', is_verified: true })).toString('base64');
  assert.equal((await send('/api/auth/me', { cookie: `${COOKIE_NAME}=${token}` })).status, 401);
});

test('a role claim inside a token grants nothing', async () => {
  const token = jwt.sign({ uid: CITIZEN, tv: 0, role: 'admin' }, SECRET, { algorithm: 'HS256' });
  const response = await send('/api/analytics/summary', { cookie: `${COOKIE_NAME}=${token}` });
  assert.equal(response.status, 403);
});

test('a Bearer header is not accepted as a session', async () => {
  const token = sessionCookie(ADMIN).split('=')[1];
  const response = await send('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(response.status, 401);
});

// ── Current role and status come from the database ──────────────────────────

test('a role change applies to an existing session immediately', async () => {
  const cookie = sessionCookie(OFFICER);
  try {
    user(OFFICER).role = 'citizen';
    assert.equal((await send('/api/analytics/summary', { cookie })).status, 403);
  } finally {
    user(OFFICER).role = 'government';
  }
  assert.equal((await send('/api/analytics/summary', { cookie })).status, 200);
});

test('a deactivated account is refused at login and loses existing sessions', async () => {
  const cookie = sessionCookie(CITIZEN);
  try {
    user(CITIZEN).is_active = false;
    assert.equal((await send('/api/auth/me', { cookie })).status, 401);
    const response = await login('citizen-cctest@gmail.com', passwords.citizen, 'citizen');
    assert.equal(response.status, 403);
    assert.equal(cookieFrom(response), null);
  } finally {
    resetAccount(CITIZEN);
  }
});

test('logout clears the cookie and invalidates the token on the server', async () => {
  const account = newCitizen();
  const registered = await signUpAndLogin(account);
  const cookie = cookieFrom(registered);
  assert.equal((await send('/api/auth/me', { cookie })).status, 200);

  const out = await send('/api/auth/logout', { method: 'POST', cookie });
  assert.equal(out.status, 200);
  const cleared = out.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`));
  assert.match(cleared, /Expires=Thu, 01 Jan 1970/i);

  // The copied token no longer works, even though it has not expired.
  assert.equal((await send('/api/auth/me', { cookie })).status, 401);
});

// ── CSRF ────────────────────────────────────────────────────────────────────

test('state-changing requests need the CSRF header', async () => {
  const response = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: sessionCookie(CITIZEN) },
  });
  assert.equal(response.status, 403);
  assert.equal((await send('/api/auth/me', { cookie: sessionCookie(CITIZEN) })).status, 200);
});

test('requests from a foreign origin are rejected', async () => {
  const response = await send('/api/auth/logout', {
    method: 'POST',
    cookie: sessionCookie(CITIZEN),
    headers: { Origin: 'https://attacker.example' },
  });
  assert.equal(response.status, 403);
});

test('cross-site fetch metadata is rejected', async () => {
  const response = await send('/api/auth/logout', {
    method: 'POST',
    cookie: sessionCookie(CITIZEN),
    headers: { 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(response.status, 403);
});

test('an allowed frontend origin passes', async () => {
  const response = await send('/api/auth/login', {
    method: 'POST',
    headers: { Origin: 'http://localhost:3000' },
    body: { identifier: 'citizen-cctest@gmail.com', password: passwords.citizen, roleType: 'citizen' },
  });
  assert.equal(response.status, 200);
});

test('CORS never allows a foreign origin to read responses', async () => {
  const response = await fetch(`${baseUrl}/api/auth/me`, { headers: { Origin: 'https://attacker.example' } });
  assert.equal(response.headers.get('access-control-allow-origin'), null);
});

// ── Permission matrix ───────────────────────────────────────────────────────

const GOVERNMENT_ROUTES = [
  ['PATCH', '/api/reports/12/priority', { priority: 'HIGH' }],
  ['PATCH', '/api/reports/999/status', { status: 'UNDER_REVIEW' }],
  ['PATCH', '/api/reports/999/resolve', { after_photo_url: 'https://example.test/a.jpg' }],
  ['GET', '/api/analytics/summary'],
  ['GET', '/api/analytics/by-status'],
  ['POST', '/api/alerts', { alert_type: 'event', title_en: 'Test', body_en: 'Test' }],
  ['DELETE', '/api/alerts/999'],
];

for (const [method, path, body] of GOVERNMENT_ROUTES) {
  test(`anonymous callers are refused: ${method} ${path}`, async () => {
    assert.equal((await send(path, { method, body })).status, 401);
  });

  test(`citizens are refused: ${method} ${path}`, async () => {
    assert.equal((await send(path, { method, body, cookie: sessionCookie(CITIZEN) })).status, 403);
  });

  test(`Officers are allowed: ${method} ${path}`, async () => {
    const { status } = await send(path, { method, body, cookie: sessionCookie(OFFICER) });
    assert.ok(![401, 403].includes(status), `unexpected status ${status}`);
  });

  test(`Senior Administrators are allowed: ${method} ${path}`, async () => {
    const { status } = await send(path, { method, body, cookie: sessionCookie(ADMIN) });
    assert.ok(![401, 403].includes(status), `unexpected status ${status}`);
  });
}

test('the permission map separates Officers from Senior Administrators', () => {
  const { ROLE_PERMISSIONS } = require('../src/middleware/permissions');
  const seniorOnly = ['users.manage', 'departments.manage', 'wards.manage', 'settings.manage', 'budget.manage'];
  for (const permission of seniorOnly) {
    assert.equal(ROLE_PERMISSIONS.government.includes(permission), false, permission);
    assert.equal(ROLE_PERMISSIONS.admin.includes(permission), true, permission);
  }
  for (const permission of ROLE_PERMISSIONS.government) {
    assert.equal(ROLE_PERMISSIONS.admin.includes(permission), true, permission);
  }
  assert.deepEqual(ROLE_PERMISSIONS.citizen, []);
});

// ── Complaint privacy ───────────────────────────────────────────────────────

test('anonymous callers see only verified complaints, without identity details', async () => {
  const response = await send('/api/reports');
  const { reports } = await response.json();
  assert.ok(reports.length > 0);
  for (const report of reports) {
    assert.notEqual(report.status, 'SUBMITTED');
    for (const field of ['user_id', 'reporter_name', 'assigned_to', 'resolved_by']) {
      assert.equal(field in report, false, field);
    }
  }
});

test('an unverified complaint is hidden from strangers but not its reporter or staff', async () => {
  const stranger = await signUpAndLogin(newCitizen());
  const cookie = cookieFrom(stranger);
  assert.equal((await send('/api/reports/11')).status, 404);
  assert.equal((await send('/api/reports/11', { cookie })).status, 404);
  assert.equal((await send('/api/reports/11/history', { cookie })).status, 404);
  assert.equal((await send('/api/reports/11/comments', { cookie })).status, 404);
  assert.equal((await send('/api/reports/11', { cookie: sessionCookie(CITIZEN) })).status, 200);
  assert.equal((await send('/api/reports/11', { cookie: sessionCookie(OFFICER) })).status, 200);
});

test('public complaint details and history expose no identity or internal remarks', async () => {
  const response = await send('/api/reports/10');
  assert.equal(response.status, 200);
  const { report } = await response.json();
  assert.equal('user_id' in report, false);
  assert.equal('reporter_name' in report, false);
  for (const entry of report.status_history) {
    for (const field of ['remark', 'changed_by', 'changed_by_name', 'changed_by_role']) {
      assert.equal(field in entry, false, field);
    }
  }
});

test('government users see reporter details', async () => {
  const { report } = await (await send('/api/reports/10', { cookie: sessionCookie(OFFICER) })).json();
  assert.equal(report.reporter_name, 'Demo Citizen');
});

test('/mine returns only the signed-in citizen\'s complaints', async () => {
  assert.equal((await send('/api/reports/mine')).status, 401);

  const owner = await send('/api/reports/mine', { cookie: sessionCookie(CITIZEN) });
  assert.ok((await owner.json()).reports.length > 0);

  const stranger = await signUpAndLogin(newCitizen());
  const other = await send('/api/reports/mine', { cookie: cookieFrom(stranger) });
  assert.deepEqual((await other.json()).reports, []);
});

test('nearby results are limited to public complaints', async () => {
  const { reports } = await (await send('/api/reports/nearby?lat=12.97&lng=77.59')).json();
  for (const report of reports) {
    assert.notEqual(report.status, 'SUBMITTED');
    assert.equal('reporter_name' in report, false);
  }
});

test('/resolve cannot skip the workflow', async () => {
  const response = await send('/api/reports/15/resolve', {
    method: 'PATCH',
    cookie: sessionCookie(OFFICER),
    body: { after_photo_url: require('./fixtures/images').IMAGES.png, resolution_description: 'Repaired' },
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Invalid status transition/);
  assert.equal(db.store.reports.find((r) => r.id === 15).status, 'SUBMITTED');
});

// ── OTP ─────────────────────────────────────────────────────────────────────

test('OTP routes require a session', async () => {
  assert.equal((await send('/api/auth/request-otp', { method: 'POST' })).status, 401);
  assert.equal((await send('/api/auth/verify-otp', { method: 'POST', body: { otp: '000000' } })).status, 401);
});

test('without a provider no code is issued and verification cannot succeed', async () => {
  const registered = await signUpAndLogin(newCitizen());
  const cookie = cookieFrom(registered);
  const before = db.store.residency_verifications.length;

  const request = await send('/api/auth/request-otp', { method: 'POST', cookie });
  assert.equal(request.status, 503);
  assert.equal(db.store.residency_verifications.length, before);

  const verify = await send('/api/auth/verify-otp', { method: 'POST', cookie, body: { otp: '000000' } });
  assert.equal(verify.status, 400);
  assert.equal((await (await send('/api/auth/me', { cookie })).json()).user.is_verified, false);
});

test('OTP codes are never written to the console', async () => {
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  let code;
  otpDelivery.configureProvider(async (phone, sent) => { code = sent; });
  try {
    const registered = await signUpAndLogin(newCitizen());
    await send('/api/auth/request-otp', { method: 'POST', cookie: cookieFrom(registered) });
  } finally {
    console.log = original;
    otpDelivery.configureProvider(null);
  }
  assert.match(code, /^\d{6}$/);
  assert.equal(lines.some((line) => line.includes(code)), false);
});

async function citizenWithOtp() {
  const registered = await signUpAndLogin(newCitizen());
  const cookie = cookieFrom(registered);
  const { id } = (await registered.json()).user;
  let code;
  otpDelivery.configureProvider(async (phone, sent) => { code = sent; });
  const response = await send('/api/auth/request-otp', { method: 'POST', cookie });
  otpDelivery.configureProvider(null);
  assert.equal(response.status, 200);
  return { cookie, id, code };
}

const verifyOtp = (cookie, otp) => send('/api/auth/verify-otp', { method: 'POST', cookie, body: { otp } });
const otpRow = (id) => db.store.residency_verifications.find((r) => r.user_id === id);
const wrongCode = (code) => (code === '111111' ? '222222' : '111111');

test('the correct code verifies the account and is stored only as a hash', async () => {
  const { cookie, id, code } = await citizenWithOtp();
  assert.notEqual(otpRow(id).otp_hash, code);
  assert.match(otpRow(id).otp_hash, /^\$2[aby]\$/);

  assert.equal((await verifyOtp(cookie, code)).status, 200);
  assert.equal((await (await send('/api/auth/me', { cookie })).json()).user.is_verified, true);
});

test('a code cannot be used twice', async () => {
  const { cookie, code } = await citizenWithOtp();
  assert.equal((await verifyOtp(cookie, code)).status, 200);
  assert.equal((await verifyOtp(cookie, code)).status, 400);
});

test('an expired code is rejected', async () => {
  const { cookie, id, code } = await citizenWithOtp();
  otpRow(id).otp_expires_at = new Date(Date.now() - 1000);
  assert.equal((await verifyOtp(cookie, code)).status, 400);
  assert.equal(user(id).is_verified, false);
});

test('a code stops working after 5 wrong attempts, even when correct', async () => {
  const { cookie, id, code } = await citizenWithOtp();
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await verifyOtp(cookie, wrongCode(code))).status, 400);
  }
  assert.equal(otpRow(id).otp_attempts, 5);
  assert.equal((await verifyOtp(cookie, code)).status, 400);
  assert.equal(user(id).is_verified, false);
});

test('a code belonging to one citizen does not verify another', async () => {
  const first = await citizenWithOtp();
  const second = await citizenWithOtp();
  assert.equal((await verifyOtp(second.cookie, first.code === second.code ? wrongCode(first.code) : first.code)).status, 400);
  assert.equal(user(second.id).is_verified, false);
});

test('OTP requests are rate limited per user', async () => {
  const registered = await signUpAndLogin(newCitizen());
  const cookie = cookieFrom(registered);
  const statuses = [];
  for (let i = 0; i < 4; i += 1) {
    statuses.push((await send('/api/auth/request-otp', { method: 'POST', cookie })).status);
  }
  assert.deepEqual(statuses, [503, 503, 503, 429]);
});

test('OTP verification is rate limited per user', async () => {
  const registered = await signUpAndLogin(newCitizen());
  const cookie = cookieFrom(registered);
  const statuses = [];
  for (let i = 0; i < 11; i += 1) statuses.push((await verifyOtp(cookie, '000000')).status);
  assert.equal(statuses[9], 400);
  assert.equal(statuses[10], 429);
});

// These two tests are about residency OTP, so the account's email counts as verified here.
async function registerWithVerifiedEmail() {
  const registered = await signUpAndLogin(newCitizen());
  const { user: created } = await registered.clone().json();
  user(created.id).email_verified_at = new Date().toISOString();
  return registered;
}

test('forum posting does not require OTP while no provider is configured', async () => {
  const registered = await registerWithVerifiedEmail();
  const response = await send('/api/forum', {
    method: 'POST', cookie: cookieFrom(registered), body: { body: 'Hello ward' },
  });
  assert.equal(response.status, 201);
});

test('forum posting requires verification once a provider is configured', async () => {
  const registered = await registerWithVerifiedEmail();
  otpDelivery.configureProvider(async () => {});
  try {
    const response = await send('/api/forum', {
      method: 'POST', cookie: cookieFrom(registered), body: { body: 'Hello ward' },
    });
    assert.equal(response.status, 403);
  } finally {
    otpDelivery.configureProvider(null);
  }
});

test('registration is rate limited per client address', async () => {
  const headers = { 'X-Forwarded-For': '203.0.113.50' };
  const statuses = [];
  for (let i = 0; i < 11; i += 1) {
    const response = await send('/api/auth/register', { method: 'POST', body: newCitizen(), headers });
    statuses.push(response.status);
  }
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(202));
  assert.equal(statuses[10], 429);
});

// ── Login rate limiting (last: it blocks further attempts for this account) ─

test('repeated failures lock out one account without affecting others', async () => {
  const email = 'lockout-target-cctest@gmail.com';
  const statuses = [];
  for (let i = 0; i < 6; i += 1) {
    statuses.push((await login(email, 'Wrong!pass1', 'citizen')).status);
  }
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
  assert.equal((await login('citizen-cctest@gmail.com', passwords.citizen, 'citizen')).status, 200);
});

test('the account limit ignores case and spacing in the email', async () => {
  const statuses = [];
  for (const email of ['Variant-cctest@gmail.com', 'variant-cctest@gmail.com', ' VARIANT-cctest@gmail.com ', 'variant-cctest@GMAIL.com', 'variant-cctest@gmail.com', 'variant-cctest@gmail.com']) {
    statuses.push((await login(email, 'Wrong!pass1', 'citizen')).status);
  }
  assert.equal(statuses[5], 429);
});

test('successful logins do not count toward the limit', async () => {
  for (let i = 0; i < 8; i += 1) {
    assert.equal((await login('officer-cctest@gmail.com', passwords.government, 'government')).status, 200);
  }
});

test('failures from one address are limited across many accounts', async () => {
  const statuses = [];
  for (let i = 0; i < 31; i += 1) {
    statuses.push((await login(`spray${i}-cctest@gmail.com`, 'Wrong!pass1', 'citizen')).status);
  }
  assert.equal(statuses.at(-1), 429);
});
