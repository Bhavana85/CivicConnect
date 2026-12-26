/**
 * CivicConnect — integration test harness
 *
 * Runs the real server entry point against the test database, with a random
 * signing key and throwaway accounts. Accounts use e2e-it- emails and complaints
 * use E2E IT titles. Records are kept between runs, so every run has its own id.
 */

'use strict';

const crypto = require('node:crypto');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Client } = require('pg');
const { requireTestDatabaseUrl, assertConnectedToTestDatabase } = require('./guard');

const BACKEND_DIR = path.join(__dirname, '..', '..');
const COOKIE_NAME = 'cc_session';
const ORIGIN = 'http://localhost:3000';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const newPassword = () => `Tt1!${crypto.randomBytes(10).toString('hex')}`;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function createHarness() {
  const databaseUrl = requireTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  const sql = new Client({ connectionString: databaseUrl });
  await sql.connect();
  await assertConnectedToTestDatabase(sql);

  const runId = crypto.randomBytes(4).toString('hex');
  const jwtSecret = crypto.randomBytes(64).toString('hex');
  let phoneNumber = crypto.randomInt(1000000, 9000000);
  let address = 0;
  let server = null;
  let baseUrl = null;

  const email = (label) => `e2e-it-${label}-${runId}-cctest@gmail.com`;
  const phone = () => `9${String(phoneNumber++).padStart(9, '7')}`;

  async function api(apiPath, { method = 'GET', cookie, body, headers = {}, csrf = true } = {}) {
    address += 1;
    const response = await fetch(`${baseUrl}${apiPath}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Origin: ORIGIN,
        'X-Forwarded-For': `198.18.${Math.floor(address / 250)}.${(address % 250) + 1}`,
        ...(csrf ? { 'X-CC-CSRF': '1' } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try {
      json = await response.json();
    } catch {
      // Some responses have no body.
    }
    return { status: response.status, json, response };
  }

  /** A session cookie signed with the server's real key, for testing what claims can do. */
  function signedCookie(claims) {
    return `${COOKIE_NAME}=${jwt.sign(claims, jwtSecret, { algorithm: 'HS256' })}`;
  }

  /** A separate connection to the test database, for tests that need two sessions. */
  async function openClient() {
    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await assertConnectedToTestDatabase(client);
    return client;
  }

  function sessionCookie(result) {
    const header = result.response.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`));
    return header ? header.split(';')[0] : null;
  }

  async function login(identifier, password, roleType) {
    return api('/api/auth/login', { method: 'POST', body: { identifier, password, roleType } });
  }

  // Sign-up no longer signs anyone in (the email must be confirmed first), so the account is
  // created directly as a citizen whose email is already verified, then signs in normally.
  async function register(label) {
    const account = { full_name: `E2E IT ${label}`, email: email(label), phone: phone(), password: newPassword() };
    const { rows } = await sql.query(
      `INSERT INTO users (full_name, email, phone, password_hash, role, email_verified_at)
       VALUES ($1, $2, $3, $4, 'citizen', NOW()) RETURNING id`,
      [account.full_name, account.email, account.phone, await bcrypt.hash(account.password, 10)],
    );
    const result = await login(account.email, account.password, 'citizen');
    if (result.status !== 200) throw new Error(`login ${label} returned ${result.status}`);
    return { ...account, id: rows[0].id, cookie: sessionCookie(result) };
  }

  async function seedGovernmentUser(label, role) {
    const password = newPassword();
    const fullName = `E2E IT ${label}`;
    const { rows } = await sql.query(
      `INSERT INTO users (full_name, email, phone, password_hash, role, is_verified)
       VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING id`,
      [fullName, email(label), phone(), await bcrypt.hash(password, 10), role],
    );
    const result = await login(email(label), password, 'government');
    if (result.status !== 200) throw new Error(`login ${label} returned ${result.status}`);
    return { id: rows[0].id, full_name: fullName, email: email(label), password, cookie: sessionCookie(result) };
  }

  async function createComplaint(citizen, overrides = {}) {
    const result = await api('/api/reports', {
      method: 'POST',
      cookie: citizen.cookie,
      body: {
        category: 'garbage',
        title: `E2E IT complaint ${crypto.randomBytes(3).toString('hex')}`,
        description: 'Integration test complaint',
        lat: 16.1806,
        lng: 75.6958,
        address_text: 'Integration test address',
        ...overrides,
      },
    });
    if (result.status !== 201) throw new Error(`create complaint returned ${result.status}`);
    return result.json.report;
  }

  function setStatus(user, id, status, extra = {}) {
    return api(`/api/reports/${id}/status`, { method: 'PATCH', cookie: user.cookie, body: { status, ...extra } });
  }

  function setDepartment(user, id, department, extra = {}) {
    return api(`/api/reports/${id}/department`, { method: 'PATCH', cookie: user.cookie, body: { department, ...extra } });
  }

  async function startServer() {
    const port = await freePort();
    const { NODE_TEST_CONTEXT, ...base } = process.env;
    server = spawn(process.execPath, ['src/index.js'], {
      cwd: BACKEND_DIR,
      stdio: 'ignore',
      env: {
        ...base,
        NODE_ENV: 'test-integration',
        PORT: String(port),
        TEST_DATABASE_URL: databaseUrl,
        JWT_SECRET: jwtSecret,
        JWT_EXPIRES_IN: '12h',
        FRONTEND_URL: ORIGIN,
        TRUST_PROXY: 'loopback',
      },
    });
    baseUrl = `http://127.0.0.1:${port}`;

    for (let attempt = 0; attempt < 60; attempt += 1) {
      try {
        const health = await (await fetch(`${baseUrl}/health`)).json();
        if (health.mode !== 'postgresql') throw new Error('server is not on PostgreSQL');
        return;
      } catch (err) {
        if (err.message === 'server is not on PostgreSQL') throw err;
        await sleep(250);
      }
    }
    throw new Error('server did not start');
  }

  async function stopServer() {
    if (!server) return;
    const stopped = new Promise((resolve) => server.once('close', resolve));
    server.kill();
    await stopped;
    server = null;
  }

  async function close() {
    await stopServer();
    await sql.end();
  }

  return {
    sql,
    runId,
    email,
    api,
    login,
    sessionCookie,
    signedCookie,
    openClient,
    register,
    seedGovernmentUser,
    createComplaint,
    setStatus,
    setDepartment,
    startServer,
    stopServer,
    close,
  };
}

module.exports = { createHarness, COOKIE_NAME };
