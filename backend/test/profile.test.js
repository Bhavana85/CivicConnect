/**
 * CivicConnect: the profile page's two actions, changing your ward or sector and your password.
 */

require('./helpers/env');
process.env.TRUST_PROXY = 'loopback';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');
const { fakeSender, installDefaultSender } = require('./helpers/email');
const emailSender = require('../src/services/emailSender');
const passwordReset = require('../src/services/passwordReset');
const { AREA_NUMBER } = require('../src/config/limits');

const HEADERS = { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' };
const NEW_PASSWORD = 'Brand#New9pass';
let server; let baseUrl; let counter = 0; let nextId = 9700;

function call(url, { method = 'GET', cookie, body, headers = HEADERS } = {}) {
  counter += 1;
  return fetch(`${baseUrl}${url}`, {
    method,
    headers: { ...headers, 'X-Forwarded-For': `198.22.${Math.floor(counter / 250)}.${counter % 250}`, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const setArea = (cookie, body) => call('/api/auth/profile/area', { method: 'PATCH', cookie, body });
const change = (cookie, current_password, new_password = NEW_PASSWORD) =>
  call('/api/auth/password/change', { method: 'POST', cookie, body: { current_password, new_password } });
const login = (email, password, roleType = 'citizen') =>
  call('/api/auth/login', { method: 'POST', body: { identifier: email, password, roleType } });
const cookieFrom = (response) => response.headers.getSetCookie().find((c) => c.startsWith('cc_session='))?.split(';')[0];
const me = (cookie) => call('/api/auth/me', { cookie });

function addUser(overrides = {}) {
  nextId += 1;
  const password = `Tt1!${crypto.randomBytes(8).toString('hex')}`;
  const user = {
    id: nextId, full_name: 'Profile Tester', email: `profile${nextId}-cctest@gmail.com`, phone: String(6700000000 + nextId),
    password_hash: bcrypt.hashSync(password, 4), ward_number: null, area_type: null, preferred_lang: 'en', is_verified: false,
    role: 'citizen', is_active: true, token_version: 0, email_verified_at: new Date().toISOString(), signup_pending: false,
    created_at: new Date().toISOString(), ...overrides,
  };
  db.store.users.push(user);
  return { user, password, cookie: sessionCookie(user.id) };
}

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });
test.afterEach(async () => { await passwordReset.idle(); installDefaultSender(); });

test('a citizen adds and then changes their own ward or sector, and nobody else\'s', async () => {
  const mine = addUser();
  const other = addUser({ ward_number: 3 });
  let response = await setArea(mine.cookie, { area_type: 'ward', ward_number: 8, id: other.user.id, user_id: other.user.id, role: 'admin' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.ward_number, 8);
  response = await setArea(mine.cookie, { area_type: 'sector', ward_number: 41 });
  assert.equal(response.status, 200);
  assert.deepEqual([mine.user.area_type, mine.user.ward_number, mine.user.role], ['sector', 41, 'citizen']);
  assert.equal(other.user.ward_number, 3);
});

test('the area is validated like at sign-up', async () => {
  const mine = addUser({ area_type: 'ward', ward_number: 5 });
  for (const body of [{}, { area_type: 'zone', ward_number: 2 }, { area_type: 'ward' }, { area_type: 'ward', ward_number: 0 },
    { area_type: 'ward', ward_number: '7' }, { area_type: 'ward', ward_number: 2.5 }, { area_type: 'ward', ward_number: AREA_NUMBER.max + 1 }]) {
    assert.equal((await setArea(mine.cookie, body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual([mine.user.area_type, mine.user.ward_number], ['ward', 5]);
});

test('only a signed-in citizen may set an area', async () => {
  const body = { area_type: 'ward', ward_number: 1 };
  assert.equal((await setArea(undefined, body)).status, 401);
  for (const role of ['government', 'admin']) {
    const staff = addUser({ role });
    assert.equal((await setArea(staff.cookie, body)).status, 403, role);
    assert.equal(staff.user.ward_number, null);
  }
});

test('changing the password ends other sessions, keeps this one, and emails a notice', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  for (const [role, roleType] of [['citizen', 'citizen'], ['government', 'government']]) {
    const account = addUser({ role });
    const otherDevice = cookieFrom(await login(account.user.email, account.password, roleType));
    const response = await change(account.cookie, account.password);
    assert.equal(response.status, 200, role);
    const renewed = cookieFrom(response);
    assert.ok(renewed);
    assert.equal((await me(renewed)).status, 200);
    assert.equal((await me(otherDevice)).status, 401);
    assert.equal((await me(account.cookie)).status, 401);
    assert.equal((await login(account.user.email, account.password, roleType)).status, 401);
    assert.equal((await login(account.user.email, NEW_PASSWORD, roleType)).status, 200);
    await passwordReset.idle();
    assert.equal(sender.sent.at(-1).to, account.user.email);
    assert.ok(!sender.sent.at(-1).message.includes(NEW_PASSWORD));
  }
});

test('an unverified address gets no notice, and a failed send does not undo the change', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const unverified = addUser({ email_verified_at: null });
  assert.equal((await change(unverified.cookie, unverified.password)).status, 200);
  await passwordReset.idle();
  assert.equal(sender.sent.length, 0);

  emailSender.useSender(fakeSender({ failWith: new emailSender.EmailSendError('FAILED', 'down') }));
  const account = addUser();
  assert.equal((await change(account.cookie, account.password)).status, 200);
  assert.equal((await login(account.user.email, NEW_PASSWORD)).status, 200);
});

test('a wrong current password or a bad new one changes nothing, and is not a 401', async () => {
  const account = addUser();
  const before = account.user.password_hash;
  for (const [current, next, code] of [
    ['Wrong!pass1', NEW_PASSWORD, 'CURRENT_PASSWORD_WRONG'],
    [account.password, 'short', 'PASSWORD_WEAK'],
    [account.password, account.password, 'PASSWORD_SAME'],
    [undefined, NEW_PASSWORD, 'PASSWORD_FIELDS_REQUIRED'],
    [['x'], NEW_PASSWORD, 'PASSWORD_FIELDS_REQUIRED'],
  ]) {
    const response = await change(account.cookie, current, next);
    assert.equal(response.status, 400, code);
    assert.equal((await response.json()).code, code);
  }
  assert.equal(account.user.password_hash, before);
  assert.equal((await me(account.cookie)).status, 200);
});

test('password changes need a session and the CSRF header', async () => {
  assert.equal((await change(undefined, 'a')).status, 401);
  const account = addUser();
  const response = await call('/api/auth/password/change', {
    method: 'POST', cookie: account.cookie, headers: { 'Content-Type': 'application/json' },
    body: { current_password: account.password, new_password: NEW_PASSWORD },
  });
  assert.equal(response.status, 403);
});

test('five wrong guesses lock further attempts for that account only', async () => {
  const account = addUser();
  for (let i = 0; i < 5; i += 1) assert.equal((await change(account.cookie, 'Wrong!pass1')).status, 400);
  const locked = await change(account.cookie, account.password);
  assert.equal(locked.status, 429);
  assert.equal((await locked.json()).code, 'PASSWORD_CHANGE_LIMITED');
  const other = addUser();
  assert.equal((await change(other.cookie, other.password)).status, 200);
});

test('an account can change its password three times a day', async () => {
  const account = addUser();
  let { cookie, password } = account;
  for (let i = 1; i <= 3; i += 1) {
    const response = await change(cookie, password, `Brand#New9pass${i}`);
    assert.equal(response.status, 200);
    cookie = cookieFrom(response);
    password = `Brand#New9pass${i}`;
  }
  assert.equal((await change(cookie, password, 'Brand#New9pass4')).status, 429);
});
