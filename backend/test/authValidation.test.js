require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const express = require('express');
const authRouter = require('../src/routes/auth');
const { passwords } = require('./fixtures/memStore');

let server;
let baseUrl;

const validPassword = () => `Tt1!${crypto.randomBytes(6).toString('hex')}`;

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test('register rejects a phone number that is not exactly 10 digits', async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      area_type: 'ward',
      ward_number: 5,
      full_name: 'Test User',
      email: 'invalidphone-cctest@gmail.com',
      phone: '987654321',
      password: validPassword(),
    }),
  });

  const body = await response.json();
  assert.equal(response.status, 400);
  assert.match(body.error, /10 digits/i);
});

test('register rejects a malformed email', async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      area_type: 'ward',
      ward_number: 5,
      full_name: 'Bad Email User',
      email: 'not-an-email',
      phone: '9876543211',
      password: validPassword(),
    }),
  });

  const body = await response.json();
  assert.equal(response.status, 400);
  assert.match(body.error, /valid email/i);
});

test('register accepts email providers other than Gmail', async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      area_type: 'ward',
      ward_number: 5,
      full_name: 'Other Provider',
      email: 'someone-cctest@gmail.com',
      phone: '9876543213',
      password: validPassword(),
    }),
  });

  assert.equal(response.status, 202);
});

test('register rejects weak passwords', async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      area_type: 'ward',
      ward_number: 5,
      full_name: 'Weak Password User',
      email: 'weakpass-cctest@gmail.com',
      phone: '9876543212',
      password: 'x',
    }),
  });

  const body = await response.json();
  assert.equal(response.status, 400);
  assert.match(body.error, /between 8 and 72/i);
});

test('register accepts special characters in the password', async () => {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      area_type: 'ward',
      ward_number: 5,
      full_name: 'Valid User',
      email: 'specialpass-cctest@gmail.com',
      phone: '9876543210',
      password: `${validPassword()}!#`,
    }),
  });

  const body = await response.json();
  assert.equal(response.status, 202);
  assert.equal('user' in body, false);
});

test('government login accepts email credentials instead of ward numbers', async () => {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      area_type: 'ward',
      ward_number: 5,
      identifier: 'officer-cctest@gmail.com',
      password: passwords.government,
      roleType: 'government',
    }),
  });

  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.user.role, 'government');
  assert.equal(body.user.email, 'officer-cctest@gmail.com');
});
