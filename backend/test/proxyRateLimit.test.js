/**
 * CivicConnect — client address handling
 *
 * Rate limits depend on the client address. With no reverse proxy declared the
 * server must ignore X-Forwarded-For, or a client could fake a new address on
 * every request and never be limited.
 */

require('./helpers/env');

delete process.env.TRUST_PROXY;

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const app = require('../src/app');
const { trustProxySetting } = require('../src/config/security');

let server;
let baseUrl;

// express-rate-limit reports the ignored header once; that warning is expected here.
const originalError = console.error;

test.before(async () => {
  console.error = () => {};
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  console.error = originalError;
  await new Promise((resolve) => server.close(resolve));
});

function send(path, body, fakeAddress) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1', 'X-Forwarded-For': fakeAddress },
    body: JSON.stringify(body),
  });
}

test('the default is to trust no proxy', () => {
  assert.equal(app.get('trust proxy'), false);
});

test('TRUST_PROXY accepts a hop count or a named range', () => {
  try {
    process.env.TRUST_PROXY = '1';
    assert.equal(trustProxySetting(), 1);
    process.env.TRUST_PROXY = 'loopback';
    assert.equal(trustProxySetting(), 'loopback');
  } finally {
    delete process.env.TRUST_PROXY;
  }
});

test('faking X-Forwarded-For does not avoid the registration limit', async () => {
  const statuses = [];
  for (let i = 0; i < 11; i += 1) {
    const response = await send('/api/auth/register', {
      area_type: 'ward',
      ward_number: 5,
      full_name: 'Spoofing Client',
      email: `spoof${i}-cctest@gmail.com`,
      phone: String(7000000000 + i),
      password: `Tt1!${crypto.randomBytes(8).toString('hex')}`,
    }, `203.0.113.${i + 1}`);
    statuses.push(response.status);
  }
  assert.equal(statuses[9], 202);
  assert.equal(statuses[10], 429);
});

test('faking X-Forwarded-For does not avoid the failed-login limit', async () => {
  const statuses = [];
  for (let i = 0; i < 31; i += 1) {
    const response = await send('/api/auth/login', {
      identifier: `spray${i}-cctest@gmail.com`,
      password: 'Wrong!pass1',
      roleType: 'citizen',
    }, `198.51.100.${i + 1}`);
    statuses.push(response.status);
  }
  assert.equal(statuses[29], 401);
  assert.equal(statuses[30], 429);
});
