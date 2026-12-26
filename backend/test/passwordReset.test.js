/**
 * CivicConnect: Forgot password.
 *
 * Runs against the real application with the in-memory store and a fake email sender.
 * Throttling cases call the service directly, because the route limiters (tested separately
 * below) would stop a test that needs many requests for one address.
 */

require('./helpers/env');
process.env.TRUST_PROXY = 'loopback';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');
const { fakeSender, installDefaultSender, codeFrom } = require('./helpers/email');
const emailSender = require('../src/services/emailSender');
const passwordReset = require('../src/services/passwordReset');
const verification = require('../src/services/emailVerification');
const { passwords } = require('./fixtures/memStore');

const HEADERS = { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' };
const SECRET = process.env.EMAIL_CODE_SECRET;
process.env.EMAIL_RESET_DAILY_CAP = '100000'; // the cap itself is tested below
const NEW_PASSWORD = 'Brand#New9pass';

let server;
let baseUrl;
let counter = 0;
let nextUserId = 9000;

function post(url, { cookie, body } = {}) {
  counter += 1;
  return fetch(`${baseUrl}${url}`, {
    method: 'POST',
    headers: { ...HEADERS, 'X-Forwarded-For': `198.19.${Math.floor(counter / 250)}.${counter % 250}`, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const get = (url, cookie) => fetch(`${baseUrl}${url}`, { headers: { ...HEADERS, ...(cookie ? { Cookie: cookie } : {}) } });
const forgot = (email) => post('/api/auth/password/forgot', { body: { email } });
const reset = (email, code, password = NEW_PASSWORD) => post('/api/auth/password/reset', { body: { email, code, password } });
const login = (email, password, roleType = 'citizen') => post('/api/auth/login', { body: { identifier: email, password, roleType } });
/** An address with no account; each call is a new one, because the route limits are per address. */
const ghost = () => `nobody${++counter}-cctest@gmail.com`;
const snapshot = async (response) => ({ status: response.status, body: await response.text() });

/** Adds an account straight to the in-memory store. */
function addUser(overrides = {}) {
  nextUserId += 1;
  const password = `Tt1!${crypto.randomBytes(8).toString('hex')}`;
  const user = {
    id: nextUserId, full_name: 'Reset Tester', email: `reset${nextUserId}-cctest@gmail.com`,
    phone: String(7000000000 + nextUserId), password_hash: bcrypt.hashSync(password, 4), ward_number: null,
    preferred_lang: 'en', is_verified: false, role: 'citizen', is_active: true, token_version: 0,
    email_verified_at: new Date().toISOString(), signup_pending: false, created_at: new Date().toISOString(),
    ...overrides,
  };
  db.store.users.push(user);
  return { user, password };
}

const codeRows = (userId, purpose) => (db.store.email_codes || []).filter((r) => r.user_id === userId && (!purpose || r.purpose === purpose));
const ageRows = (userId, ms) => {
  for (const r of codeRows(userId)) r.created_at = new Date(new Date(r.created_at).getTime() - ms);
};

/** Asks for a reset through the route, waits for the background send, returns what was emailed. */
async function requestThroughRoute(email, sender) {
  const response = await forgot(email);
  await passwordReset.idle();
  return { response, code: sender.sent.length ? codeFrom(sender.sent.at(-1)) : undefined };
}

function captureErrors() {
  const lines = [];
  const original = console.error;
  console.error = (...args) => { lines.push(args.map(String).join(' ')); };
  return { lines, restore: () => { console.error = original; } };
}

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });
test.afterEach(async () => {
  await passwordReset.idle();
  installDefaultSender();
  process.env.EMAIL_CODE_SECRET = SECRET;
  process.env.EMAIL_DAILY_CAP = '100000';
  process.env.EMAIL_RESET_DAILY_CAP = '100000';
});

// ── Asking for a code ────────────────────────────────────────────────────────

test('the answer to "forgot password" is identical for every kind of address', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const citizen = addUser();
  const pending = addUser({ signup_pending: true, email_verified_at: null });
  const deactivated = addUser({ is_active: false });
  const cases = [
    citizen.user.email, ghost(), 'admin-cctest@gmail.com', 'officer-cctest@gmail.com',
    pending.user.email, deactivated.user.email, citizen.user.email.toUpperCase(),
  ];
  const answers = [];
  for (const email of cases) {
    answers.push(await snapshot(await forgot(email)));
    await passwordReset.idle();
  }
  for (const answer of answers) assert.deepEqual(answer, answers[0]);
  assert.equal(answers[0].status, 202);

  // Only the real, active, non-pending citizen was emailed (the upper-case spelling was throttled).
  assert.deepEqual(sender.sent.map((m) => m.to), [citizen.user.email]);
});

test('the code goes only to the account email, and the response never contains it', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user } = addUser();
  const { response, code } = await requestThroughRoute(user.email, sender);
  const text = await response.text();
  assert.equal(response.status, 202);
  assert.match(code, /^\d{6}$/);
  assert.ok(!text.includes(code));
  assert.equal(sender.sent.length, 1);
  assert.deepEqual(Object.keys(sender.sent[0]).sort(), ['message', 'to']);
  assert.match(sender.sent[0].message, /password reset code/);
  assert.equal(codeRows(user.id, 'password_reset').length, 1);
  assert.notEqual(codeRows(user.id, 'password_reset')[0].code_hash, code, 'only a hash is stored');
});

test('a malformed email is refused with 400 before anything else', async () => {
  const response = await forgot('not-an-email');
  assert.equal(response.status, 400);
  assert.equal((await post('/api/auth/password/forgot', { body: {} })).status, 400);
});

test('officer and administrator accounts get no code, and nothing about them changes', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const before = db.store.users.filter((u) => u.role !== 'citizen').map((u) => u.password_hash);
  await forgot('admin-cctest@gmail.com');
  await forgot('officer-cctest@gmail.com');
  await passwordReset.idle();
  assert.equal(sender.sent.length, 0);
  assert.deepEqual(db.store.users.filter((u) => u.role !== 'citizen').map((u) => u.password_hash), before);
});

test('even a reset code that exists for an officer, an admin or a pending sign-up cannot be used', async () => {
  const targets = [
    { email: 'officer-cctest@gmail.com', id: 3, password: passwords.government, role: 'government' },
    { email: 'admin-cctest@gmail.com', id: 1, password: passwords.admin, role: 'admin' },
  ];
  const pending = addUser({ signup_pending: true, email_verified_at: null });
  targets.push({ email: pending.user.email, id: pending.user.id, password: pending.password, role: 'citizen' });
  for (const target of targets) {
    const code = '123456';
    await require('../src/models/emailCodeStore').createCode(
      target.id, verification.hashCode(target.id, code, 'password_reset'), new Date(Date.now() + 60000), 'password_reset');
    const response = await reset(target.email, code);
    assert.equal(response.status, 400, target.email);
    assert.equal((await response.json()).code, 'PASSWORD_RESET_FAILED');
    const user = db.store.users.find((u) => u.id === target.id);
    assert.ok(bcrypt.compareSync(target.password, user.password_hash), 'password unchanged');
  }
});

// ── Using the code ───────────────────────────────────────────────────────────

test('a correct code sets the new password, signs every old session out and marks the email verified', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user, password } = addUser({ email_verified_at: null }); // an older account that never verified
  const oldCookie = sessionCookie(user.id, user.token_version);
  assert.equal((await get('/api/auth/me', oldCookie)).status, 200);

  const { code } = await requestThroughRoute(user.email, sender);
  const response = await reset(user.email, code);
  assert.equal(response.status, 200);
  assert.equal(response.headers.getSetCookie().find((c) => c.startsWith('cc_session=') && !/=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c)), undefined, 'no automatic sign-in');

  assert.equal((await get('/api/auth/me', oldCookie)).status, 401, 'the old session is dead');
  assert.equal((await login(user.email, password)).status, 401, 'the old password no longer works');
  assert.equal((await login(user.email, NEW_PASSWORD)).status, 200, 'the new password works');
  assert.ok(user.email_verified_at, 'email is now verified');
  assert.equal(user.signup_pending, false);
  assert.ok(codeRows(user.id).every((r) => r.used_at), 'no code is left usable');
});

test('a code can be used only once', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user } = addUser();
  const { code } = await requestThroughRoute(user.email, sender);
  assert.equal((await reset(user.email, code)).status, 200);
  assert.equal((await reset(user.email, code, 'Another#Pass77')).status, 400);
  assert.equal((await login(user.email, 'Another#Pass77')).status, 401);
});

test('a wrong code, an unknown email and an account that cannot be reset all fail identically', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user } = addUser();
  const { code } = await requestThroughRoute(user.email, sender);
  const wrong = String((Number(code) + 1) % 1000000).padStart(6, '0');
  const answers = [
    await snapshot(await reset(user.email, wrong)),
    await snapshot(await reset(ghost(), wrong)),
    await snapshot(await reset('officer-cctest@gmail.com', wrong)),
  ];
  for (const answer of answers) assert.deepEqual(answer, answers[0]);
  assert.equal(answers[0].status, 400);
});

test('an expired code fails', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user } = addUser();
  const { code } = await requestThroughRoute(user.email, sender);
  codeRows(user.id, 'password_reset')[0].expires_at = new Date(Date.now() - 1000);
  assert.equal((await reset(user.email, code)).status, 400);
});

test('five wrong guesses use the code up, even if the sixth guess is right', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user, password } = addUser();
  const { code } = await requestThroughRoute(user.email, sender);
  const wrong = String((Number(code) + 1) % 1000000).padStart(6, '0');
  for (let i = 0; i < 5; i += 1) assert.equal((await reset(user.email, wrong)).status, 400);
  assert.equal((await reset(user.email, code)).status, 400);
  assert.ok(bcrypt.compareSync(password, user.password_hash), 'password unchanged');
});

test('a weak new password is refused first and does not use up a guess', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user } = addUser();
  const { code } = await requestThroughRoute(user.email, sender);
  for (const weak of ['short1!', 'allletters!!!', '']) {
    const response = await reset(user.email, code, weak);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'PASSWORD_POLICY');
  }
  assert.equal(codeRows(user.id, 'password_reset')[0].attempts, 0);
  assert.equal((await reset(user.email, code)).status, 200);
});

test('the code must be six digits', async () => {
  const { user } = addUser();
  for (const bad of ['12345', '1234567', 'abcdef', 123456, null]) {
    assert.equal((await reset(user.email, bad)).status, 400);
  }
});

// ── Separate purposes ────────────────────────────────────────────────────────

test('a verification code cannot reset a password, and a reset code cannot verify an email', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user, password } = addUser({ email_verified_at: null });

  const send = await post('/api/auth/email/send-code', { body: { email: user.email, password } });
  assert.equal(send.status, 200);
  const verifyCode = codeFrom(sender.sent.at(-1));
  assert.match(sender.sent.at(-1).message, /verification code/);

  // The two requests are far enough apart for the shared cooldown.
  ageRows(user.id, 2 * 60 * 1000);
  const { code: resetCode } = await requestThroughRoute(user.email, sender);
  assert.match(sender.sent.at(-1).message, /password reset code/);
  assert.notEqual(verifyCode, resetCode);

  // Verification code on the reset route: refused, password unchanged.
  assert.equal((await reset(user.email, verifyCode)).status, 400);
  assert.ok(bcrypt.compareSync(password, user.password_hash));

  // Reset code on the verification route: refused, email still unverified.
  const verified = await post('/api/auth/email/verify', { body: { email: user.email, password, code: resetCode } });
  assert.equal(verified.status, 400);
  assert.equal(user.email_verified_at, null);

  // Each code still works for its own purpose.
  assert.equal((await reset(user.email, resetCode)).status, 200);
});

test('the stored hash is bound to the purpose', () => {
  const a = verification.hashCode(5, '111111', 'verify_email');
  const b = verification.hashCode(5, '111111', 'password_reset');
  assert.notEqual(a, b);
  assert.equal(a, verification.hashCode(5, '111111'), 'verification hashes are unchanged from before');
});

// ── Limits ───────────────────────────────────────────────────────────────────

test('a second request inside the cooldown sends nothing', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user } = addUser();
  passwordReset.requestReset(user.email); await passwordReset.idle();
  passwordReset.requestReset(user.email); await passwordReset.idle();
  assert.equal(sender.sent.length, 1);
});

test('at most 3 reset emails per account per day', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user } = addUser();
  for (let i = 0; i < 5; i += 1) {
    passwordReset.requestReset(user.email); await passwordReset.idle();
    ageRows(user.id, 2 * 60 * 1000); // past the cooldown
  }
  assert.equal(sender.sent.length, 3);
  assert.equal(codeRows(user.id, 'password_reset').length, 3);
});

test('the hourly limit shared with verification emails still applies', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user } = addUser();
  const codesStore = require('../src/models/emailCodeStore');
  for (let i = 0; i < 5; i += 1) await codesStore.createCode(user.id, '', new Date(Date.now() + 1000), 'notice');
  ageRows(user.id, 2 * 60 * 1000);
  passwordReset.requestReset(user.email); await passwordReset.idle();
  assert.equal(sender.sent.length, 0);
});

test('EMAIL_RESET_DAILY_CAP stops reset emails for the whole site, with the same answer for every address', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const today = (db.store.email_codes || []).filter((r) => r.purpose === 'password_reset' && new Date(r.created_at) >= verification.startOfUtcDay(new Date())).length;
  process.env.EMAIL_RESET_DAILY_CAP = String(today + 1);
  const first = addUser(); const second = addUser();
  assert.equal((await forgot(first.user.email)).status, 202);
  await passwordReset.idle();
  assert.equal(sender.sent.length, 1);

  const answers = [];
  for (const email of [second.user.email, ghost(), 'officer-cctest@gmail.com']) {
    answers.push(await snapshot(await forgot(email)));
  }
  for (const answer of answers) assert.deepEqual(answer, answers[0]);
  assert.equal(answers[0].status, 503);
  assert.equal(sender.sent.length, 1);
});

test('the default reset cap is 10, and a bad setting falls back to it', () => {
  const { emailResetDailyCap } = require('../src/config/limits');
  assert.equal(emailResetDailyCap({}), 10);
  assert.equal(emailResetDailyCap({ EMAIL_RESET_DAILY_CAP: '' }), 10);
  assert.equal(emailResetDailyCap({ EMAIL_RESET_DAILY_CAP: 'x' }), 10);
  assert.equal(emailResetDailyCap({ EMAIL_RESET_DAILY_CAP: '-3' }), 10);
  assert.equal(emailResetDailyCap({ EMAIL_RESET_DAILY_CAP: '4' }), 4);
  assert.equal(emailResetDailyCap({ EMAIL_RESET_DAILY_CAP: '0' }), 0);
});

test('the overall EMAIL_DAILY_CAP also stops reset emails, the same for every address', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  process.env.EMAIL_DAILY_CAP = '0';
  const { user } = addUser();
  const a = await snapshot(await forgot(user.email));
  const b = await snapshot(await forgot(ghost()));
  assert.deepEqual(a, b);
  assert.equal(a.status, 503);
  assert.equal(sender.sent.length, 0);
});

test('when email is not set up, every address gets the same 503 and nothing is sent', async () => {
  const sender = fakeSender({ configured: false });
  emailSender.useSender(sender);
  const { user } = addUser();
  const a = await snapshot(await forgot(user.email));
  const b = await snapshot(await forgot(ghost()));
  assert.deepEqual(a, b);
  assert.equal(a.status, 503);
  assert.equal(codeRows(user.id).length, 0);
  // and a reset cannot succeed either
  assert.equal((await reset(user.email, '123456')).status, 400);
});

test('the route limits count every request per address and per client', async () => {
  const email = 'limit-test-cctest@gmail.com';
  const statuses = [];
  for (let i = 0; i < 5; i += 1) statuses.push((await forgot(email)).status);
  assert.deepEqual(statuses, [202, 202, 202, 429, 429]);
  // the same limit applies to an address with an account, so it says nothing about accounts
  const { user } = addUser();
  const real = [];
  for (let i = 0; i < 4; i += 1) real.push((await forgot(user.email)).status);
  assert.deepEqual(real, [202, 202, 202, 429]);
});

test('reset guesses are limited per address', async () => {
  const email = 'guess-limit-cctest@gmail.com';
  const statuses = [];
  for (let i = 0; i < 10; i += 1) statuses.push((await reset(email, '000000')).status);
  assert.deepEqual(statuses, [400, 400, 400, 400, 400, 400, 400, 400, 429, 429]);
});

// ── Failures are hidden and logged without secrets ───────────────────────────

test('a send failure is hidden from the caller and logged without the address or the code', async () => {
  const sender = fakeSender({ failWith: new emailSender.EmailSendError('FAILED', 'The email service had an error.', { maybeDelivered: true }) });
  emailSender.useSender(sender);
  const { user } = addUser();
  const errors = captureErrors();
  let response;
  try {
    response = await forgot(user.email);
    await passwordReset.idle();
  } finally { errors.restore(); }
  assert.equal(response.status, 202);
  assert.ok(errors.lines.length >= 1, 'the failure was logged');
  for (const line of errors.lines) {
    assert.ok(!line.includes(user.email));
    assert.ok(!line.includes('example.org'));
    assert.ok(!/\d{6}/.test(line));
  }
  assert.ok(codeRows(user.id, 'password_reset').every((r) => r.used_at), 'an uncertain send leaves no usable code');
});

test('a send that certainly failed does not use up the daily caps', async () => {
  const sender = fakeSender({ failWith: new emailSender.EmailSendError('REJECTED', 'refused', { maybeDelivered: false }) });
  emailSender.useSender(sender);
  const { user } = addUser();
  const errors = captureErrors();
  try { await forgot(user.email); await passwordReset.idle(); } finally { errors.restore(); }
  assert.equal(codeRows(user.id).length, 0);
});

test('"your password was changed" is emailed, and if that fails the reset still succeeds', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user } = addUser();
  const { code } = await requestThroughRoute(user.email, sender);
  assert.equal((await reset(user.email, code)).status, 200);
  await passwordReset.idle();
  assert.equal(sender.sent.length, 2);
  assert.equal(sender.sent[1].to, user.email);
  assert.match(sender.sent[1].message, /password was changed/);
  assert.ok(!sender.sent[1].message.includes(NEW_PASSWORD));

  // Second account: the notice fails.
  const other = addUser();
  const { code: code2 } = await requestThroughRoute(other.user.email, sender);
  sender.failWith = new emailSender.EmailSendError('FAILED', 'down', { maybeDelivered: true });
  const errors = captureErrors();
  let response;
  try { response = await reset(other.user.email, code2); await passwordReset.idle(); } finally { errors.restore(); }
  assert.equal(response.status, 200);
  assert.equal((await login(other.user.email, NEW_PASSWORD)).status, 200);
  for (const line of errors.lines) assert.ok(!line.includes(other.user.email));
});

test('the forgot request is answered before the email is sent', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const sender = fakeSender();
  sender.sendEmail = async (email) => { await gate; sender.sent.push(email); };
  emailSender.useSender(sender);
  const { user } = addUser();
  const response = await forgot(user.email); // returns while the send is still waiting
  assert.equal(response.status, 202);
  assert.equal(sender.sent.length, 0);
  release();
  await passwordReset.idle();
  assert.equal(sender.sent.length, 1);
});

test('a reset does not touch other accounts', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const { user } = addUser();
  const bystander = addUser();
  const versionBefore = bystander.user.token_version;
  const { code } = await requestThroughRoute(user.email, sender);
  await reset(user.email, code);
  assert.equal(bystander.user.token_version, versionBefore);
  assert.ok(bcrypt.compareSync(bystander.password, bystander.user.password_hash));
});

// ── Files ────────────────────────────────────────────────────────────────────

test('migration 013 widens the purpose check and docker-compose mounts it', () => {
  const root = path.join(__dirname, '..', '..');
  const sql = fs.readFileSync(path.join(root, 'database', 'migrations', '013_password_reset_codes.sql'), 'utf8');
  assert.match(sql, /CHECK \(purpose IN \('verify_email', 'notice', 'password_reset'\)\)/);
  assert.match(sql, /^BEGIN;/m);
  assert.match(sql, /^COMMIT;/m);
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
  assert.match(compose, /013_password_reset_codes\.sql:\/docker-entrypoint-initdb\.d\/03_013_password_reset_codes\.sql:ro/);
});
