/**
 * CivicConnect: sign-up takes @gmail.com addresses only; signing in, forgot password and email
 * codes also take the demo accounts named in DEMO_LOGIN_ALLOWED.
 */

require('./helpers/env');
process.env.TRUST_PROXY = 'loopback';
delete process.env.DEMO_LOGIN_ALLOWED; // the default: civicconnect.example

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { store } = require('./fixtures/memStore');
const passwordReset = require('../src/services/passwordReset');
const { defaultSender } = require('./helpers/email');

const MESSAGE = 'Please use an email address that ends with @gmail.com';
const PASSWORD = 'Brand#New9pass';
const OTHERS = ['name-cctest@gmail.com.fake.com', 'name-cctest@notgmail.com', 'name-cctest@yahoo.com'];

let server; let baseUrl; let counter = 0;

function post(url, body) {
  counter += 1;
  return fetch(`${baseUrl}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1', 'X-Forwarded-For': `198.19.3.${counter % 250}` },
    body: JSON.stringify(body),
  });
}
const login = (identifier, password = PASSWORD) => post('/api/auth/login', { identifier, password, roleType: 'citizen' });
const register = (email) => post('/api/auth/register', {
  full_name: 'Domain Tester', email, phone: String(8100000000 + (counter += 1)), password: PASSWORD, area_type: 'ward', ward_number: 5,
});
async function assertRefused(response) {
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: MESSAGE, code: 'EMAIL_DOMAIN' });
}
function addCitizen(email) {
  const user = {
    id: 9700 + store.users.length, full_name: 'Domain Tester', email, phone: String(8200000000 + store.users.length),
    password_hash: bcrypt.hashSync(PASSWORD, 4), ward_number: null, role: 'citizen', is_verified: false, is_active: true,
    token_version: 0, email_verified_at: new Date().toISOString(), created_at: new Date().toISOString(),
  };
  store.users.push(user);
  return user;
}
const account = (email) => store.users.find((u) => u.email === email);

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  addCitizen('normal-cctest@gmail.com');
  addCitizen('citizen@civicconnect.example');
  addCitizen('old-cctest@yahoo.com');
});
test.after(async () => {
  await passwordReset.idle();
  server.closeAllConnections();
  server.close();
});

test('sign-up accepts Gmail, whatever the capital letters and spaces at the ends', async () => {
  assert.equal((await register('new-cctest@gmail.com')).status, 202);
  assert.equal((await register('  Caps-CCTest@GMail.COM  ')).status, 202);
  assert.ok(account('new-cctest@gmail.com'));
  assert.ok(account('caps-cctest@gmail.com'));
});

test('sign-up refuses other addresses, demo ones included, and creates nothing', async () => {
  const before = store.users.length;
  const sent = defaultSender.sent.length;
  for (const email of [...OTHERS, 'new@civicconnect.example', 'citizen@civicconnect.example']) {
    await assertRefused(await register(email));
  }
  process.env.DEMO_LOGIN_ALLOWED = 'demo-cctest@gmail.com';
  await assertRefused(await register('Demo-CCTest@gmail.com'));
  delete process.env.DEMO_LOGIN_ALLOWED;
  assert.equal(store.users.length, before);
  assert.equal(defaultSender.sent.length, sent);
});

test('login takes Gmail and demo accounts', async () => {
  assert.equal((await login('normal-cctest@gmail.com')).status, 200);
  assert.equal((await login(' Normal-CCTest@Gmail.Com ')).status, 200);
  assert.equal((await login('Citizen@CivicConnect.example')).status, 200);
  assert.equal((await login('nobody@civicconnect.example')).status, 401);
});

test('a refused login looks the same whether or not the account exists, and changes nothing', async () => {
  const before = JSON.stringify(account('old-cctest@yahoo.com'));
  for (const email of ['old-cctest@yahoo.com', 'nobody-cctest@yahoo.com', ...OTHERS]) await assertRefused(await login(email));
  assert.equal(JSON.stringify(account('old-cctest@yahoo.com')), before);
});

test('the setting takes single addresses and domains, and can be empty', async () => {
  process.env.DEMO_LOGIN_ALLOWED = ' old-cctest@yahoo.com , other.example ';
  assert.equal((await login('old-cctest@yahoo.com')).status, 200);
  await assertRefused(await login('someone@yahoo.com'));
  await assertRefused(await login('citizen@civicconnect.example'));
  process.env.DEMO_LOGIN_ALLOWED = '';
  await assertRefused(await login('citizen@civicconnect.example'));
  delete process.env.DEMO_LOGIN_ALLOWED;
});

test('forgot password and email codes follow the login rule', async () => {
  const sent = defaultSender.sent.length;
  const email = 'old-cctest@yahoo.com';
  await assertRefused(await post('/api/auth/password/forgot', { email }));
  await assertRefused(await post('/api/auth/password/reset', { email, code: '123456', password: PASSWORD }));
  await assertRefused(await post('/api/auth/email/send-code', { email, password: PASSWORD }));
  await assertRefused(await post('/api/auth/email/verify', { email, password: PASSWORD, code: '123456' }));
  await passwordReset.idle();
  assert.equal(defaultSender.sent.length, sent);
  for (const allowed of ['normal-cctest@gmail.com', 'citizen@civicconnect.example']) {
    assert.equal((await post('/api/auth/password/forgot', { email: allowed })).status, 202);
  }
  await passwordReset.idle();
});
