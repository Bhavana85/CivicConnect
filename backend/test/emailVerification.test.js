/**
 * CivicConnect: sign-up, email verification and the EmailJS sender.
 *
 * Runs against the real application with the in-memory store. Routes are tested with a fake
 * sender (no network, no EmailJS account needed). The EmailJS client itself is tested with a
 * fake fetch and a fake clock.
 */

require('./helpers/env');
process.env.TRUST_PROXY = 'loopback';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const app = require('../src/app');
const db = require('../src/models/db');
const { COOKIE_NAME } = require('../src/services/session');
const { sessionCookie } = require('./helpers/session');
const { fakeSender, installDefaultSender, codeFrom } = require('./helpers/email');
const { passwords } = require('./fixtures/memStore');
const emailSender = require('../src/services/emailSender');
const { EMAIL_CODE } = require('../src/config/limits');

const { EmailSendError, createEmailJsSender } = emailSender;
const ADMIN = 1;
const CITIZEN = 2;
const OFFICER = 3;
const HEADERS = { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' };
const SECRET = process.env.EMAIL_CODE_SECRET;

let server;
let baseUrl;
let counter = 0;

function post(url, { cookie, body, method = 'POST' } = {}) {
  counter += 1;
  return fetch(`${baseUrl}${url}`, {
    method,
    headers: { ...HEADERS, 'X-Forwarded-For': `198.18.${Math.floor(counter / 250)}.${counter % 250}`, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const get = (url, cookie) => fetch(`${baseUrl}${url}`, { headers: { ...HEADERS, ...(cookie ? { Cookie: cookie } : {}) } });
const cookieOf = (response) => {
  const header = response.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return header ? header.split(';')[0] : null;
};

function account(overrides = {}) {
  counter += 1;
  return {
    full_name: 'Verify Tester',
    email: `verify${counter}-cctest@gmail.com`,
    phone: String(6000000000 + counter),
    password: `Tt1!${crypto.randomBytes(8).toString('hex')}`,
    area_type: 'ward',
    ward_number: 5,
    ...overrides,
  };
}
const row = (email) => db.store.users.find((u) => u.email === email.toLowerCase());
const codeRows = (userId) => db.store.email_codes.filter((r) => r.user_id === userId);
const ageRows = (userId, ms) => {
  for (const r of codeRows(userId)) r.created_at = new Date(new Date(r.created_at).getTime() - ms);
};

/** Signs up with a fake sender installed and returns the account, the sender and the code emailed. */
async function signUp(overrides = {}, sender = fakeSender()) {
  emailSender.useSender(sender);
  const details = account(overrides);
  const response = await post('/api/auth/register', { body: details });
  return { details, response, sender, code: sender.sent.length ? codeFrom(sender.sent.at(-1)) : undefined };
}
const verifyBody = (details, code, overrides = {}) => ({ email: details.email, password: details.password, code, ...overrides });
const login = (details) => post('/api/auth/login', { body: { identifier: details.email, password: details.password, roleType: 'citizen' } });
const wrongCode = (code) => String((Number(code) + 1) % 1000000).padStart(6, '0');

const complaint = { category: 'pothole', title: 'Pothole', description: 'Deep.', lat: 16.18, lng: 75.7, address_text: 'Road' };

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });
test.afterEach(() => {
  installDefaultSender();
  process.env.EMAIL_CODE_SECRET = SECRET;
  process.env.EMAIL_DAILY_CAP = '100000';
});

// ── The EmailJS client ───────────────────────────────────────────────────────

const ENV = {
  EMAILJS_SERVICE_ID: 'svc_sentinel', EMAILJS_TEMPLATE_ID: 'tpl_sentinel',
  EMAILJS_PUBLIC_KEY: 'pub_sentinel', EMAILJS_PRIVATE_KEY: 'priv_sentinel',
};
const email = { to: 'a@example.org', message: 'Your code is: 123456' };

function recordingFetch(status = 200) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(status === 200 ? 'OK' : 'refused', { status });
  };
  fn.calls = calls;
  return fn;
}

test('EmailJS gets only to_email and message, and goes to the EmailJS API', async () => {
  const fetchImpl = recordingFetch();
  await createEmailJsSender({ env: ENV, fetchImpl }).sendEmail(email);
  const [call] = fetchImpl.calls;
  assert.equal(call.url, 'https://api.emailjs.com/api/v1.0/email/send');
  assert.equal(call.init.method, 'POST');
  assert.deepEqual(call.body, {
    service_id: 'svc_sentinel', template_id: 'tpl_sentinel', user_id: 'pub_sentinel',
    accessToken: 'priv_sentinel',
    template_params: { to_email: 'a@example.org', message: 'Your code is: 123456' },
  });
});

test('the sender reports not configured when any of the four settings is empty', async () => {
  for (const name of Object.keys(ENV)) {
    const fetchImpl = recordingFetch();
    const sender = createEmailJsSender({ env: { ...ENV, [name]: '  ' }, fetchImpl });
    assert.equal(sender.isConfigured(), false, name);
    await assert.rejects(sender.sendEmail(email), (err) => err.code === 'NOT_CONFIGURED');
    assert.equal(fetchImpl.calls.length, 0);
  }
  assert.equal(createEmailJsSender({ env: {} }).isConfigured(), false);
});

test('sends are spaced out to stay under 1 request per second', async () => {
  let clock = 1000;
  const starts = [];
  const fetchImpl = async () => { starts.push(clock); return new Response('OK'); };
  const sender = createEmailJsSender({
    env: ENV, fetchImpl, minGapMs: 1100, now: () => clock, sleep: async (ms) => { clock += ms; },
  });
  await Promise.all([1, 2, 3, 4].map(() => sender.sendEmail(email)));
  assert.equal(starts.length, 4);
  for (let i = 1; i < starts.length; i += 1) {
    assert.ok(starts[i] - starts[i - 1] >= 1100, `gap ${i}: ${starts[i] - starts[i - 1]}`);
  }
});

test('a full queue is refused instead of growing without limit', async () => {
  const sender = createEmailJsSender({ env: ENV, fetchImpl: async () => new Response('OK'), minGapMs: 0, maxQueue: 2 });
  const accepted = [sender.sendEmail(email), sender.sendEmail(email)];
  await assert.rejects(sender.sendEmail(email), (err) => err.code === 'BUSY');
  await Promise.all(accepted);
  await sender.sendEmail(email);
});

test('provider failures are classified, and never contain the message or keys', async () => {
  const refused = await createEmailJsSender({ env: ENV, fetchImpl: recordingFetch(400) }).sendEmail(email).catch((e) => e);
  assert.ok(refused instanceof EmailSendError);
  assert.equal(refused.code, 'REJECTED');
  assert.equal(refused.maybeDelivered, false);

  const serverError = await createEmailJsSender({ env: ENV, fetchImpl: recordingFetch(503) }).sendEmail(email).catch((e) => e);
  assert.equal(serverError.code, 'FAILED');
  assert.equal(serverError.maybeDelivered, true);

  const offline = await createEmailJsSender({ env: ENV, fetchImpl: async () => { throw new TypeError('offline'); } })
    .sendEmail(email).catch((e) => e);
  assert.equal(offline.code, 'FAILED');
  assert.equal(offline.maybeDelivered, true);

  for (const err of [refused, serverError, offline]) {
    for (const secret of [...Object.values(ENV), email.message]) assert.ok(!err.message.includes(secret));
  }
});

// ── Sign-up: new email ───────────────────────────────────────────────────────

test('sign-up answers 202, signs nobody in, and emails one code to the address', async () => {
  const { details, response, sender, code } = await signUp();
  assert.equal(response.status, 202);
  assert.equal(cookieOf(response), null);
  const text = await response.text();
  assert.ok(!text.includes(code), 'the response must not contain the code');
  assert.equal(JSON.parse(text).user, undefined);

  assert.equal(sender.sent.length, 1);
  assert.deepEqual(Object.keys(sender.sent[0]).sort(), ['message', 'to']);
  assert.equal(sender.sent[0].to, details.email);
  assert.match(code, /^\d{6}$/);
  assert.equal(row(details.email).signup_pending, true);
  assert.equal(row(details.email).email_verified_at, null);
});

test('no text typed at sign-up is put into the email', async () => {
  const { details, sender } = await signUp({ full_name: 'Click http://evil.example to claim a prize' });
  assert.ok(!sender.sent[0].message.includes('evil.example'));
  assert.ok(!sender.sent[0].message.includes(details.full_name));
});

test('Kannada accounts get the Kannada text first and the English text after it', async () => {
  const { sender } = await signUp({ preferred_lang: 'kn' });
  const message = sender.sent[0].message;
  assert.match(message, /ನಿಮ್ಮ ಕೋಡ್/);
  assert.match(message, /your verification code/);
});

test('an unverified citizen can sign in and browse but cannot post', async () => {
  const { details } = await signUp();
  const signedIn = await login(details);
  assert.equal(signedIn.status, 200);
  const cookie = cookieOf(signedIn);
  assert.equal((await (await get('/api/auth/me', cookie)).json()).user.email_verified, false);
  assert.equal((await get('/api/reports?limit=5', cookie)).status, 200);

  const supportable = db.store.reports.find((r) => r.status === 'RESOLVED').id;
  const attempts = [
    ['/api/reports', 'POST', complaint],
    [`/api/reports/${supportable}/comments`, 'POST', { body: 'hello' }],
    [`/api/reports/${supportable}/support`, 'POST'],
    [`/api/reports/${supportable}/support`, 'DELETE'],
    ['/api/forum', 'POST', { body: 'hello ward' }],
    ['/api/forum/1/upvote', 'POST'],
  ];
  for (const [url, method, body] of attempts) {
    const response = await post(url, { method, cookie, body });
    assert.equal(response.status, 403, `${method} ${url}`);
    assert.equal((await response.json()).code, 'EMAIL_NOT_VERIFIED');
  }
});

// ── Verifying with the password ──────────────────────────────────────────────

test('the code plus the password verifies the account, signs in, and works once', async () => {
  const { details, code } = await signUp();
  const response = await post('/api/auth/email/verify', { body: verifyBody(details, code) });
  assert.equal(response.status, 200);
  const cookie = cookieOf(response);
  assert.ok(cookie, 'the person is signed in after verifying');
  const body = await response.json();
  assert.equal(body.user.email_verified, true);
  assert.equal(row(details.email).signup_pending, false);
  assert.ok(row(details.email).email_verified_at);
  assert.equal((await post('/api/reports', { cookie, body: complaint })).status, 201);

  assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, code) })).status, 400, 'a used code is dead');
});

test('every way of failing gives exactly the same answer', async () => {
  const { details, code } = await signUp();
  const verified = await signUp();
  await post('/api/auth/email/verify', { body: verifyBody(verified.details, verified.code) });

  const attempts = {
    'wrong code': verifyBody(details, wrongCode(code)),
    'wrong password': verifyBody(details, code, { password: 'Wrong!pass123' }),
    'no password': { email: details.email, code },
    'unknown email': verifyBody(details, code, { email: 'nobody-cctest@gmail.com' }),
    'already verified': verifyBody(verified.details, verified.code),
    'government account': { email: 'officer-cctest@gmail.com', password: passwords.government, code },
    'admin account': { email: 'admin-cctest@gmail.com', password: passwords.admin, code },
    'verified citizen': { email: 'citizen-cctest@gmail.com', password: passwords.citizen, code },
  };
  const answers = new Set();
  for (const [name, body] of Object.entries(attempts)) {
    const response = await post('/api/auth/email/verify', { body });
    assert.equal(response.status, 400, name);
    answers.add(await response.text());
  }
  assert.equal(answers.size, 1, 'all failures must look identical');
  assert.equal(row(details.email).email_verified_at, null);
});

test('guesses are limited: five wrong guesses lock the code even for the right one', async () => {
  const { details, code } = await signUp();
  for (let i = 0; i < EMAIL_CODE.maxAttempts; i += 1) {
    assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, wrongCode(code)) })).status, 400);
  }
  assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, code) })).status, 400);
  assert.equal(row(details.email).email_verified_at, null);
});

test('a wrong password also uses up a guess', async () => {
  const { details, code } = await signUp();
  for (let i = 0; i < EMAIL_CODE.maxAttempts; i += 1) {
    await post('/api/auth/email/verify', { body: verifyBody(details, code, { password: 'Wrong!pass123' }) });
  }
  assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, code) })).status, 400);
});

test('repeated failures for one address are blocked even from different clients', async () => {
  const { details, code } = await signUp();
  const statuses = [];
  for (let i = 0; i < 10; i += 1) {
    statuses.push((await post('/api/auth/email/verify', { body: verifyBody(details, wrongCode(code)) })).status);
  }
  assert.ok(statuses.includes(429), statuses.join(','));
  assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, code) })).status, 429);
});

test('the code format is checked, and a code expires after 10 minutes', async () => {
  const { details, code } = await signUp();
  for (const bad of [undefined, 123456, '12345', '1234567', 'abcdef']) {
    assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, bad) })).status, 400);
  }
  const [stored] = codeRows(row(details.email).id);
  assert.ok(Math.abs(new Date(stored.expires_at) - Date.now() - EMAIL_CODE.ttlMs) < 5000);
  stored.expires_at = new Date(Date.now() - 1000);
  assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, code) })).status, 400);
  assert.equal(row(details.email).email_verified_at, null);
});

test('a new code can be asked for with the password, and not without it', async () => {
  const { details, sender } = await signUp();
  ageRows(row(details.email).id, EMAIL_CODE.cooldownMs + 1000);
  const refused = await post('/api/auth/email/send-code', { body: { email: details.email, password: 'Wrong!pass123' } });
  assert.equal(refused.status, 400);
  assert.equal((await post('/api/auth/email/send-code', { body: { email: details.email } })).status, 400);
  assert.equal(sender.sent.length, 1, 'nothing is sent for a wrong or missing password');

  const ok = await post('/api/auth/email/send-code', { body: { email: details.email, password: details.password } });
  assert.equal(ok.status, 200);
  assert.equal(sender.sent.length, 2);
  assert.equal(sender.sent[1].to, details.email);
  const [first, second] = sender.sent.map(codeFrom);
  if (first !== second) {
    assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, first) })).status, 400, 'the old code is replaced');
  }
  assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, second) })).status, 200);
});

test('a signed-in citizen can verify without typing the password, with the same generic error', async () => {
  const { details, code } = await signUp();
  const cookie = cookieOf(await login(details));
  const wrong = await post('/api/auth/email/verify', { cookie, body: { code: wrongCode(code) } });
  assert.equal(wrong.status, 400);
  const anonymousWrong = await post('/api/auth/email/verify', { body: verifyBody(details, wrongCode(code)) });
  assert.equal(await wrong.text(), await anonymousWrong.text());
  const ok = await post('/api/auth/email/verify', { cookie, body: { code } });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).user.email_verified, true);
  assert.equal((await post('/api/auth/email/send-code', { cookie })).status, 409);
});

test('government and admin accounts are not asked to verify, and the post gate skips them', async () => {
  for (const id of [OFFICER, ADMIN]) {
    const response = await post('/api/auth/email/send-code', { cookie: sessionCookie(id) });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'EMAIL_NOT_REQUIRED');
  }
  const posted = await post('/api/reports', { cookie: sessionCookie(OFFICER), body: complaint });
  assert.notEqual((await posted.json()).code, 'EMAIL_NOT_VERIFIED');
});

// ── Sign-up must never alter another account ─────────────────────────────────

const snapshot = (user) => JSON.stringify({ ...user });

test('sign-up cannot alter an existing verified citizen, a government officer or an admin', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  for (const [id, email] of [[CITIZEN, 'citizen-cctest@gmail.com'], [OFFICER, 'officer-cctest@gmail.com'], [ADMIN, 'admin-cctest@gmail.com']]) {
    const before = snapshot(db.store.users.find((u) => u.id === id));
    const attacker = account({ email: email.toUpperCase(), full_name: 'Mallory', password: 'Mallory!pass99' });
    const response = await post('/api/auth/register', { body: attacker });
    assert.equal(response.status, 202, email);
    assert.equal(snapshot(db.store.users.find((u) => u.id === id)), before, `${email} must be untouched`);
    assert.equal(db.store.users.filter((u) => u.email === email).length, 1);
  }
  // each got a notice, and none of those emails carries a code
  assert.equal(sender.sent.length, 3);
  for (const sent of sender.sent) {
    assert.ok(!codeFrom(sent));
    assert.match(sent.message, /Someone tried to create a CivicConnect account/);
  }
  // and the owners' own passwords still work while the attacker's does not
  assert.equal((await post('/api/auth/login', { body: { identifier: 'citizen-cctest@gmail.com', password: passwords.citizen, roleType: 'citizen' } })).status, 200);
  assert.equal((await post('/api/auth/login', { body: { identifier: 'citizen-cctest@gmail.com', password: 'Mallory!pass99', roleType: 'citizen' } })).status, 401);
  assert.equal((await post('/api/auth/login', { body: { identifier: 'officer-cctest@gmail.com', password: 'Mallory!pass99', roleType: 'government' } })).status, 401);
});

test('sign-up cannot replace a citizen who verified, or one not made by the sign-up flow', async () => {
  const sender = fakeSender();
  const verified = await signUp({}, sender);
  await post('/api/auth/email/verify', { body: verifyBody(verified.details, verified.code) });
  const legacy = account();
  db.store.users.push({
    id: 900 + counter, full_name: 'Older Account', email: legacy.email, phone: legacy.phone,
    password_hash: db.store.users.find((u) => u.id === CITIZEN).password_hash, ward_number: null,
    preferred_lang: 'en', is_verified: false, role: 'citizen', is_active: true, token_version: 0,
    email_verified_at: null, created_at: new Date().toISOString(),
  });
  const deactivated = await signUp({}, sender);
  row(deactivated.details.email).is_active = false;
  ageRows(row(deactivated.details.email).id, EMAIL_CODE.cooldownMs + 1000);

  for (const target of [verified.details.email, legacy.email, deactivated.details.email]) {
    const before = snapshot(row(target));
    const response = await post('/api/auth/register', { body: account({ email: target, password: 'Mallory!pass99', full_name: 'Mallory' }) });
    assert.equal(response.status, 202);
    assert.equal(snapshot(row(target)), before, `${target} must be untouched`);
  }
});

test('the SQL that replaces a sign-up refuses anything that is not a never-verified sign-up', async () => {
  const userStore = require('../src/models/userStore');
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'models', 'userStore.js'), 'utf8');
  const update = source.slice(source.indexOf('async function replaceSignup'));
  for (const condition of ["role = 'citizen'", 'signup_pending = TRUE', 'email_verified_at IS NULL', 'is_active = TRUE']) {
    assert.ok(update.includes(condition), condition);
  }
  // and the in-memory twin agrees
  for (const user of db.store.users.filter((u) => [ADMIN, CITIZEN, OFFICER].includes(u.id))) {
    assert.equal(userStore.isReplaceableSignup(user), false, user.email);
    assert.equal(await userStore.replaceSignup(user.id, { full_name: 'X', phone: '9999999999', password_hash: 'x', ward_number: null, preferred_lang: 'en' }), null);
  }
});

test('a phone number that belongs to another account creates nothing and sends nothing', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const details = account({ phone: '9000000002' }); // the verified test citizen's phone
  const response = await post('/api/auth/register', { body: details });
  assert.equal(response.status, 202);
  assert.equal(row(details.email), undefined);
  assert.equal(sender.sent.length, 0);
});

// ── Re-registering a never-verified sign-up ──────────────────────────────────

test('re-registering a never-verified sign-up replaces it, and old sessions and old codes stop working', async () => {
  const sender = fakeSender();
  const first = await signUp({ full_name: 'First Person', password: 'First!pass1234' }, sender);
  const oldSession = cookieOf(await login(first.details));
  assert.equal((await get('/api/auth/me', oldSession)).status, 200);
  const before = row(first.details.email);
  const idBefore = before.id;
  const versionBefore = before.token_version;
  ageRows(idBefore, EMAIL_CODE.cooldownMs + 1000);

  const second = account({ email: first.details.email, full_name: 'Second Person', password: 'Second!pass1234' });
  assert.equal((await post('/api/auth/register', { body: second })).status, 202);
  const after = row(first.details.email);
  assert.equal(after.id, idBefore, 'the same account row is replaced, not duplicated');
  assert.equal(db.store.users.filter((u) => u.email === first.details.email).length, 1);
  assert.equal(after.full_name, 'Second Person');
  assert.equal(after.phone, second.phone);
  assert.equal(after.token_version, versionBefore + 1);

  // the old session is dead
  assert.equal((await get('/api/auth/me', oldSession)).status, 401);
  // the old code is dead, whichever password is used
  const oldCode = first.code;
  const newCode = codeFrom(sender.sent.at(-1));
  assert.equal(sender.sent.length, 2);
  assert.notEqual(oldCode, newCode);
  assert.equal((await post('/api/auth/email/verify', { body: { email: first.details.email, password: 'First!pass1234', code: oldCode } })).status, 400);
  assert.equal((await post('/api/auth/email/verify', { body: { email: first.details.email, password: 'Second!pass1234', code: oldCode } })).status, 400);
  assert.equal(codeRows(idBefore).filter((r) => !r.used_at).length, 1, 'only the new code is open');
  // the old password no longer signs in
  assert.equal((await login(first.details)).status, 401);
});

test('the original person cannot activate the new password with their old code', async () => {
  const sender = fakeSender();
  const first = await signUp({ password: 'First!pass1234' }, sender);
  ageRows(row(first.details.email).id, EMAIL_CODE.cooldownMs + 1000);
  await post('/api/auth/register', { body: account({ email: first.details.email, password: 'Second!pass1234' }) });
  const oldCode = first.code;
  const newCode = codeFrom(sender.sent.at(-1));

  const tries = [
    ['old password, old code', 'First!pass1234', oldCode],
    ['old password, new code', 'First!pass1234', newCode],
    ['new password, old code', 'Second!pass1234', oldCode],
  ];
  for (const [name, password, code] of tries) {
    assert.equal((await post('/api/auth/email/verify', { body: { email: first.details.email, password, code } })).status, 400, name);
    assert.equal(row(first.details.email).email_verified_at, null, name);
  }
  assert.equal((await post('/api/auth/email/verify', { body: { email: first.details.email, password: 'Second!pass1234', code: newCode } })).status, 200);
});

test('a sign-up repeated within the cooldown changes nothing', async () => {
  const sender = fakeSender();
  const first = await signUp({ password: 'First!pass1234' }, sender);
  const before = snapshot(row(first.details.email));
  const again = await post('/api/auth/register', { body: account({ email: first.details.email, password: 'Second!pass1234' }) });
  assert.equal(again.status, 202);
  assert.equal(snapshot(row(first.details.email)), before);
  assert.equal(sender.sent.length, 1);
});

// ── Limits on sending ────────────────────────────────────────────────────────

test('asking again too soon is refused with the time to wait, and an hour limit applies', async () => {
  const { details, sender } = await signUp();
  const cookie = cookieOf(await login(details));
  const again = await post('/api/auth/email/send-code', { cookie });
  assert.equal(again.status, 429);
  const body = await again.json();
  assert.equal(body.code, 'EMAIL_COOLDOWN');
  assert.ok(body.retry_after_seconds > 0 && body.retry_after_seconds <= 60);
  assert.equal(sender.sent.length, 1);

  const id = row(details.email).id;
  for (let i = 1; i < EMAIL_CODE.perUserPerHour; i += 1) {
    ageRows(id, 2 * 60 * 1000);
    assert.equal((await post('/api/auth/email/send-code', { cookie })).status, 200, `send ${i + 1}`);
  }
  ageRows(id, 2 * 60 * 1000);
  const sixth = await post('/api/auth/email/send-code', { cookie });
  assert.equal(sixth.status, 429);
  assert.equal((await sixth.json()).code, 'EMAIL_HOURLY_LIMIT');
  assert.equal(sender.sent.length, EMAIL_CODE.perUserPerHour);
});

test('the daily cap stops all sending, including sign-up, before anything is created', async () => {
  const sender = fakeSender();
  emailSender.useSender(sender);
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const already = (db.store.email_codes || []).filter((r) => new Date(r.created_at) >= today).length;
  process.env.EMAIL_DAILY_CAP = String(already + 1);

  const first = await post('/api/auth/register', { body: account() });
  assert.equal(first.status, 202);
  const blocked = account();
  const refused = await post('/api/auth/register', { body: blocked });
  assert.equal(refused.status, 503);
  assert.equal((await refused.json()).code, 'EMAIL_DAILY_CAP');
  assert.equal(row(blocked.email), undefined, 'no account is created when the email cannot be sent');
  assert.equal(sender.sent.length, 1);
  // existing emails get the same refusal, so the cap does not reveal which addresses have accounts
  const existing = await post('/api/auth/register', { body: account({ email: 'citizen-cctest@gmail.com' }) });
  assert.equal(existing.status, 503);
});

// ── Not set up, and failures, never skip verification ────────────────────────

test('when email is not set up, sign-up fails clearly and creates no account', async () => {
  const sender = fakeSender({ configured: false });
  const { details, response } = await signUp({}, sender);
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, 'EMAIL_NOT_CONFIGURED');
  assert.match(body.error, /not set up/i);
  assert.equal(row(details.email), undefined);
  assert.equal(sender.sent.length, 0);
  // an existing email gets exactly the same answer
  const existing = await post('/api/auth/register', { body: account({ email: 'citizen-cctest@gmail.com' }) });
  assert.equal(existing.status, 503);
});

test('without EMAIL_CODE_SECRET (or with a short one) email counts as not set up', async () => {
  for (const value of [undefined, '', 'too-short']) {
    if (value === undefined) delete process.env.EMAIL_CODE_SECRET; else process.env.EMAIL_CODE_SECRET = value;
    const sender = fakeSender();
    const { details, response } = await signUp({}, sender);
    assert.equal(response.status, 503, String(value));
    assert.equal((await response.json()).code, 'EMAIL_NOT_CONFIGURED');
    assert.equal(row(details.email), undefined);
    assert.equal(sender.sent.length, 0);
  }
  delete process.env.EMAIL_CODE_SECRET;
  const { details } = await signUp({}, fakeSender());
  assert.equal(row(details.email), undefined);
  const me = account();
  // verifying cannot succeed either
  assert.equal((await post('/api/auth/email/verify', { body: { email: me.email, password: me.password, code: '123456' } })).status, 400);
});

test('with no EmailJS settings at all, the real sender refuses instead of skipping', async () => {
  for (const name of Object.keys(ENV)) delete process.env[name];
  emailSender.useSender(null);
  assert.equal(emailSender.isConfigured(), false);
  const details = account();
  const response = await post('/api/auth/register', { body: details });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'EMAIL_NOT_CONFIGURED');
  assert.equal(row(details.email), undefined);
});

test('a refused send gives a clear error, frees the daily cap and leaves the account unverified', async () => {
  const sender = fakeSender({ failWith: new EmailSendError('REJECTED', 'refused') });
  const { details, response } = await signUp({}, sender);
  assert.equal(response.status, 502);
  assert.equal((await response.json()).code, 'EMAIL_SEND_FAILED');
  assert.equal(codeRows(row(details.email).id).length, 0, 'a send that certainly did not happen is not counted');
  assert.equal(row(details.email).email_verified_at, null);
  // the person can ask again with their password
  sender.failWith = null;
  assert.equal((await post('/api/auth/email/send-code', { body: { email: details.email, password: details.password } })).status, 200);
});

test('an uncertain send (timeout) stays counted and its code is dead', async () => {
  const sender = fakeSender({ failWith: new EmailSendError('FAILED', 'timeout', { maybeDelivered: true }) });
  const { details, response } = await signUp({}, sender);
  assert.equal(response.status, 502);
  const rows = codeRows(row(details.email).id);
  assert.equal(rows.length, 1, 'still counted against the quota');
  assert.ok(rows[0].used_at, 'but the code cannot be used');
});

test('a failed notice looks the same as a failed code', async () => {
  const sender = fakeSender({ failWith: new EmailSendError('REJECTED', 'refused') });
  const fresh = await post('/api/auth/register', { body: account() }).then(() => null);
  emailSender.useSender(sender);
  ageRows(CITIZEN, 2 * 60 * 60 * 1000); // earlier tests already sent this address a notice
  const forNew = await post('/api/auth/register', { body: account() });
  const forExisting = await post('/api/auth/register', { body: account({ email: 'citizen-cctest@gmail.com' }) });
  assert.equal(forNew.status, 502);
  assert.equal(forExisting.status, 502);
  assert.equal(await forNew.text(), await forExisting.text());
  assert.equal(fresh, null);
});

test('new and existing emails get identical answers when the cap is reached, email is not set up, or sending fails', async () => {
  const wire = async (response) => JSON.stringify({
    status: response.status,
    body: await response.text(),
    type: response.headers.get('content-type'),
    retry: response.headers.get('retry-after'),
  });
  const pair = async () => {
    ageRows(CITIZEN, 2 * 60 * 60 * 1000);
    const forNew = await post('/api/auth/register', { body: account() });
    const forExisting = await post('/api/auth/register', { body: account({ email: 'citizen-cctest@gmail.com' }) });
    return [await wire(forNew), await wire(forExisting), forNew.status];
  };

  // 1. daily cap reached
  emailSender.useSender(fakeSender());
  // One email dated now, so a cap of 1 is reached at any hour (pair() ages other rows, which
  // just after midnight UTC moves them into yesterday).
  db.store.email_codes.push({ id: 'cap-marker', user_id: -1, purpose: 'notice', code_hash: '', attempts: 0, used_at: null, created_at: new Date(), expires_at: new Date() });
  process.env.EMAIL_DAILY_CAP = '1';
  let [a, b, status] = await pair();
  assert.equal(status, 503);
  assert.equal(a, b, 'daily cap');
  process.env.EMAIL_DAILY_CAP = '100000';

  // 2. email not set up
  emailSender.useSender(fakeSender({ configured: false }));
  [a, b, status] = await pair();
  assert.equal(status, 503);
  assert.equal(a, b, 'not set up');

  // 3. send refused, 4. send uncertain (timeout)
  for (const failure of [new EmailSendError('REJECTED', 'refused'), new EmailSendError('FAILED', 'timeout', { maybeDelivered: true })]) {
    emailSender.useSender(fakeSender({ failWith: failure }));
    [a, b, status] = await pair();
    assert.equal(status, 502);
    assert.equal(a, b, failure.code);
  }
});

// ── The code is keyed with EMAIL_CODE_SECRET ─────────────────────────────────

test('only a keyed hash is stored, and it depends on EMAIL_CODE_SECRET', async () => {
  const { details, code } = await signUp();
  const [stored] = codeRows(row(details.email).id);
  assert.match(stored.code_hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(stored).includes(code));

  process.env.EMAIL_CODE_SECRET = crypto.randomBytes(32).toString('hex');
  assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, code) })).status, 400, 'a different secret cannot verify');
  process.env.EMAIL_CODE_SECRET = SECRET;
  assert.equal((await post('/api/auth/email/verify', { body: verifyBody(details, code) })).status, 200);

  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'emailVerification.js'), 'utf8');
  assert.ok(!/jwtSecret|JWT_SECRET/.test(source.replace(/\/\*[\s\S]*?\*\//g, '')), 'the JWT secret must not be used for codes');
});

// ── Nothing from EmailJS reaches the browser ─────────────────────────────────

test('no response or header carries a code or any EmailJS setting', async () => {
  Object.assign(process.env, ENV);
  const fetchImpl = recordingFetch();
  emailSender.useSender(createEmailJsSender({ env: process.env, fetchImpl, minGapMs: 0 }));
  const seen = [];
  const capture = async (response) => {
    seen.push(response.headers.getSetCookie().join(';'), [...response.headers].join(';'), await response.text());
    return response;
  };

  const details = account();
  ageRows(CITIZEN, 2 * 60 * 60 * 1000); // earlier tests already sent this address a notice
  await capture(await post('/api/auth/register', { body: details }));
  await capture(await post('/api/auth/register', { body: account({ email: 'citizen-cctest@gmail.com' }) }));
  const { template_params } = fetchImpl.calls[0].body;
  assert.deepEqual(Object.keys(template_params).sort(), ['message', 'to_email']);
  const code = codeFrom({ message: template_params.message });
  await capture(await post('/api/auth/email/verify', { body: verifyBody(details, wrongCode(code)) }));
  const ok = await capture(await post('/api/auth/email/verify', { body: verifyBody(details, code) }));
  await capture(await get('/api/auth/me', cookieOf(ok)));

  assert.equal(fetchImpl.calls.length, 2, 'one code and one notice');
  const everything = seen.join('\n').toLowerCase();
  for (const secret of [...Object.values(ENV), code, 'accesstoken', 'emailjs', SECRET]) {
    assert.ok(!everything.includes(secret.toLowerCase()), `leaked: ${secret}`);
  }
  for (const name of Object.keys(ENV)) delete process.env[name];
});

// ── Setup files ──────────────────────────────────────────────────────────────

test('.env.example lists the EmailJS settings and EMAIL_CODE_SECRET with empty values', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
  for (const name of [...Object.keys(ENV), 'EMAIL_CODE_SECRET']) {
    assert.match(text, new RegExp(`^${name}=\\r?$`, 'm'), name);
  }
  assert.match(text, /randomBytes\(32\)\.toString\('hex'\)/, 'it shows how to generate the secret');
  assert.ok(!/NEXT_PUBLIC_EMAILJS/i.test(text));
});

test('the frontend never reads an EmailJS setting', () => {
  const root = path.join(__dirname, '..', '..', 'frontend');
  const stack = ['app', 'components', 'lib'].map((d) => path.join(root, d));
  while (stack.length) {
    const entry = stack.pop();
    if (fs.statSync(entry).isDirectory()) {
      for (const child of fs.readdirSync(entry)) stack.push(path.join(entry, child));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry)) {
      assert.ok(!/emailjs|EMAIL_CODE_SECRET/i.test(fs.readFileSync(entry, 'utf8')), entry);
    }
  }
});

test('the migration marks existing users as not replaceable by default', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', '..', 'database', 'migrations', '012_email_verification.sql'), 'utf8');
  assert.match(sql, /signup_pending BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(sql, /email_verified_at TIMESTAMPTZ/);
});

test('the daily cap setting falls back to a safe default', () => {
  const { emailDailyCap } = require('../src/config/limits');
  assert.equal(emailDailyCap({}), 6);
  assert.equal(emailDailyCap({ EMAIL_DAILY_CAP: 'abc' }), 6);
  assert.equal(emailDailyCap({ EMAIL_DAILY_CAP: '-1' }), 6);
  assert.equal(emailDailyCap({ EMAIL_DAILY_CAP: '12' }), 12);
});

// ── /stats and /nearby ───────────────────────────────────────────────────────

test('/stats is for staff only', async () => {
  assert.equal((await get('/api/reports/stats')).status, 401);
  assert.equal((await get('/api/reports/stats', sessionCookie(CITIZEN))).status, 403);
  assert.equal((await get('/api/reports/stats', sessionCookie(OFFICER))).status, 200);
  assert.equal((await get('/api/reports/stats', sessionCookie(ADMIN))).status, 200);
});
