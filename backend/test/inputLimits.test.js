/**
 * CivicConnect: text length, request size, id validation and per-user rate limit tests.
 *
 * Runs against the real application with the in-memory test store.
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
const { TEXT_LIMITS, RATE_LIMITS } = require('../src/config/limits');
const { isValidId } = require('../src/middleware/validation');

const OFFICER = 3;
let server;
let baseUrl;
let counter = 0;

const HEADERS = { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' };

function send(url, { method = 'GET', cookie, body, raw } = {}) {
  return fetch(`${baseUrl}${url}`, {
    method,
    headers: { ...HEADERS, ...(cookie ? { Cookie: cookie } : {}) },
    body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body),
  });
}

async function newCitizenCookie() {
  counter += 1;
  const email = `limits${counter}-cctest@gmail.com`;
  const password = `Tt1!${crypto.randomBytes(8).toString('hex')}`;
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { ...HEADERS, 'X-Forwarded-For': `203.0.113.${counter}` },
    body: JSON.stringify({ full_name: 'Limits Tester', email, phone: String(7000000000 + counter), password, area_type: 'ward', ward_number: 5 }),
  });
  assert.equal(response.status, 202);
  // Email verification has its own tests; here the new account counts as verified.
  db.store.users.find((u) => u.email === email).email_verified_at = new Date();
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST', headers: HEADERS, body: JSON.stringify({ identifier: email, password, roleType: 'citizen' }),
  });
  assert.equal(login.status, 200);
  return login.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE_NAME}=`)).split(';')[0];
}

const supportable = () => db.store.reports.find((r) => r.status === 'RESOLVED').id;
const officer = () => sessionCookie(OFFICER);

const complaint = (overrides = {}) => ({
  category: 'pothole', title: 'Pothole near the bus stand', description: 'Deep hole.',
  lat: 16.18, lng: 75.7, address_text: 'Station Road', ...overrides,
});

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

// ── Text length ──────────────────────────────────────────────────────────────

test('complaint fields accept their maximum and refuse one more', async () => {
  const cookie = await newCitizenCookie();
  const cases = [
    ['title', TEXT_LIMITS.complaint_title],
    ['description', TEXT_LIMITS.complaint_description],
    ['address_text', TEXT_LIMITS.complaint_address],
  ];
  for (const [field, max] of cases) {
    const ok = await send('/api/reports', { method: 'POST', cookie, body: complaint({ [field]: 'a'.repeat(max) }) });
    assert.equal(ok.status, 201, `${field} at ${max}`);
    const tooLong = await send('/api/reports', { method: 'POST', cookie, body: complaint({ [field]: 'a'.repeat(max + 1) }) });
    assert.equal(tooLong.status, 400, `${field} at ${max + 1}`);
    assert.match((await tooLong.json()).error, new RegExp(`${field}.*${max}`));
  }
});

test('comments, forum posts and replies have their own limits', async () => {
  const cookie = await newCitizenCookie();
  const reportId = supportable();
  const comment = (text) => send(`/api/reports/${reportId}/comments`, { method: 'POST', cookie, body: { body: text } });
  assert.equal((await comment('c'.repeat(TEXT_LIMITS.comment))).status, 201);
  assert.equal((await comment('c'.repeat(TEXT_LIMITS.comment + 1))).status, 400);

  const post = (body) => send('/api/forum', { method: 'POST', cookie, body });
  assert.equal((await post({ title: 't'.repeat(TEXT_LIMITS.forum_title), body: 'p'.repeat(TEXT_LIMITS.forum_post) })).status, 201);
  assert.equal((await post({ body: 'p'.repeat(TEXT_LIMITS.forum_post + 1) })).status, 400);
  assert.equal((await post({ title: 't'.repeat(TEXT_LIMITS.forum_title + 1), body: 'x' })).status, 400);

  const parent = await (await post({ body: 'A question' })).json();
  const reply = (body) => post({ body, parent_id: parent.post.id });
  assert.equal((await reply('r'.repeat(TEXT_LIMITS.forum_reply))).status, 201);
  assert.equal((await reply('r'.repeat(TEXT_LIMITS.forum_reply + 1))).status, 400);
});

test('length is counted in characters, not bytes: Kannada and emoji fit as many as English', async () => {
  const cookie = await newCitizenCookie();
  const reportId = supportable();
  const send1 = (text) => send(`/api/reports/${reportId}/comments`, { method: 'POST', cookie, body: { body: text } });
  assert.equal((await send1('ಕ'.repeat(TEXT_LIMITS.comment))).status, 201);
  assert.equal((await send1('\u{1F600}'.repeat(TEXT_LIMITS.comment))).status, 201);
  assert.equal((await send1('\u{1F600}'.repeat(TEXT_LIMITS.comment + 1))).status, 400);
});

test('text fields reject non-text values and empty bodies instead of failing with 500', async () => {
  const cookie = await newCitizenCookie();
  const reportId = supportable();
  for (const body of [{ body: { x: 1 } }, { body: ['a'] }, { body: 123 }, { body: '   ' }, {}]) {
    const response = await send(`/api/reports/${reportId}/comments`, { method: 'POST', cookie, body });
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  assert.equal((await send(`/api/reports/${reportId}/comments`, { method: 'POST', cookie })).status, 400);
  assert.equal((await send('/api/forum', { method: 'POST', cookie, body: { body: 'ok', ward_number: 'abc' } })).status, 400);
  assert.equal((await send('/api/reports', { method: 'POST', cookie, body: complaint({ title: { a: 1 } }) })).status, 400);
});

test('staff remarks and resolution notes are limited too', async () => {
  const id = db.store.reports.find((r) => r.status === 'SUBMITTED').id;
  const tooLong = await send(`/api/reports/${id}/status`, {
    method: 'PATCH', cookie: officer(), body: { status: 'UNDER_REVIEW', remark: 'r'.repeat(TEXT_LIMITS.remark + 1) },
  });
  assert.equal(tooLong.status, 400);
  const resolveLong = await send(`/api/reports/${id}/resolve`, {
    method: 'PATCH', cookie: officer(), body: { resolution_description: 'r'.repeat(TEXT_LIMITS.resolution + 1) },
  });
  assert.equal(resolveLong.status, 400);
});

// ── Request size ─────────────────────────────────────────────────────────────

test('ordinary routes refuse a large JSON body, and a malformed one gets 400', async () => {
  const cookie = await newCitizenCookie();
  const big = await send(`/api/reports/${supportable()}/comments`, {
    method: 'POST', cookie, raw: JSON.stringify({ body: 'x', padding: 'y'.repeat(40 * 1024) }),
  });
  assert.equal(big.status, 413);
  assert.deepEqual(await big.json(), { error: 'The request is too large.' });
  assert.equal((await send('/api/forum', { method: 'POST', cookie, raw: '{not json' })).status, 400);
});

test('the routes that carry an image still accept a large body', async () => {
  const cookie = await newCitizenCookie();
  const padded = complaint({ photo_url: `data:image/png;base64,${'A'.repeat(300 * 1024)}` });
  const response = await send('/api/reports', { method: 'POST', cookie, body: padded });
  assert.notEqual(response.status, 413); // rejected for the image content, not for its size
  assert.equal(response.status, 400);
});

// ── Invalid ids and query values ──────────────────────────────────────────────

test('a malformed id gets 400 on every route that takes one', async () => {
  const cookie = await newCitizenCookie();
  const bad = ['not-an-id', '1%27%20OR%20%271', '..%2F..%2Fetc', '00000000-0000-0000-0000-00000000000g'];
  for (const id of bad) {
    for (const [method, url] of [
      ['GET', `/api/reports/${id}`],
      ['GET', `/api/reports/${id}/comments`],
      ['POST', `/api/reports/${id}/comments`],
      ['POST', `/api/reports/${id}/support`],
      ['DELETE', `/api/reports/${id}/support`],
      ['GET', `/api/forum/${id}/replies`],
      ['POST', `/api/forum/${id}/upvote`],
      ['PATCH', `/api/notifications/${id}/read`],
      ['DELETE', `/api/alerts/${id}`],
    ]) {
      const response = await send(url, { method, cookie, body: method === 'GET' ? undefined : { body: 'x' } });
      assert.equal(response.status, 400, `${method} ${url}`);
    }
  }
  assert.equal((await send('/api/forum', { method: 'POST', cookie, body: { body: 'x', parent_id: 'nope' } })).status, 400);
});

test('only UUIDs are valid ids outside the in-memory test store', () => {
  assert.equal(isValidId('3f2504e0-4f89-41d3-9a0c-0305e82c3301'), true);
  assert.equal(isValidId('abc'), false);
  assert.equal(isValidId(''), false);
  assert.equal(isValidId(undefined), false);
  assert.equal(isValidId('10'), true); // in-memory ids only; real ids are UUIDs
});

test('nearby and list queries refuse impossible values', async () => {
  for (const query of ['lat=abc&lng=75', 'lat=91&lng=75', 'lat=16&lng=181', 'lat=16&lng=75&radius=0',
    'lat=16&lng=75&radius=999999999', 'lat=16&lng=75&radius=far']) {
    assert.equal((await send(`/api/reports/nearby?${query}`)).status, 400, query);
  }
  assert.equal((await send('/api/reports/nearby?lat=16.18&lng=75.7&radius=5000')).status, 200);
  for (const query of ['limit=0', 'limit=abc', 'page=0', 'page=-1', 'ward=x', 'status=a&status=b']) {
    assert.equal((await send(`/api/reports?${query}`)).status, 400, query);
    assert.equal((await send(`/api/forum?${query.replace('status=a&status=b', 'ward=x')}`)).status, 400, query);
  }
  const capped = await (await send('/api/reports?limit=500')).json();
  assert.equal(capped.limit, 100);
});

// ── Per-user rate limits ──────────────────────────────────────────────────────

async function exhaust(max, makeRequest) {
  for (let i = 0; i < max; i += 1) {
    const response = await makeRequest(i);
    assert.ok(response.status < 300, `request ${i + 1} of ${max} returned ${response.status}`);
  }
  return makeRequest(max);
}

test('complaints are limited per user, and another user is unaffected', async () => {
  const cookie = await newCitizenCookie();
  const blocked = await exhaust(RATE_LIMITS.complaints.max, () => send('/api/reports', { method: 'POST', cookie, body: complaint() }));
  assert.equal(blocked.status, 429);
  assert.equal((await blocked.json()).code, 'RATE_LIMITED');
  const other = await newCitizenCookie();
  assert.equal((await send('/api/reports', { method: 'POST', cookie: other, body: complaint() })).status, 201);
});

test('comments are limited per user', async () => {
  const cookie = await newCitizenCookie();
  const url = `/api/reports/${supportable()}/comments`;
  const blocked = await exhaust(RATE_LIMITS.comments.max, () => send(url, { method: 'POST', cookie, body: { body: 'hello' } }));
  assert.equal(blocked.status, 429);
});

test('forum posts and replies are limited per user', async () => {
  const cookie = await newCitizenCookie();
  const blocked = await exhaust(RATE_LIMITS.forum.max, (i) => send('/api/forum', { method: 'POST', cookie, body: { body: `post ${i}` } }));
  assert.equal(blocked.status, 429);
});

test('support and upvote actions are limited per user', async () => {
  const cookie = await newCitizenCookie();
  const id = supportable();
  const blocked = await exhaust(RATE_LIMITS.support.max, (i) => send(`/api/reports/${id}/support`, { method: i % 2 ? 'DELETE' : 'POST', cookie }));
  assert.equal(blocked.status, 429);
});

test('failed requests do not use up the allowance', async () => {
  const cookie = await newCitizenCookie();
  const url = `/api/reports/${supportable()}/comments`;
  for (let i = 0; i < RATE_LIMITS.comments.max + 10; i += 1) {
    assert.equal((await send(url, { method: 'POST', cookie, body: { body: '' } })).status, 400);
  }
  assert.equal((await send(url, { method: 'POST', cookie, body: { body: 'a real comment' } })).status, 201);
});

test('normal use is never blocked', async () => {
  const cookie = await newCitizenCookie();
  const id = supportable();
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await send('/api/reports', { method: 'POST', cookie, body: complaint({ title: `Issue ${i}` }) })).status, 201);
  }
  for (let i = 0; i < 10; i += 1) {
    assert.equal((await send(`/api/reports/${id}/comments`, { method: 'POST', cookie, body: { body: `Comment ${i}` } })).status, 201);
  }
  const first = await (await send('/api/forum', { method: 'POST', cookie, body: { title: 'Water', body: 'Timings?' } })).json();
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await send('/api/forum', { method: 'POST', cookie, body: { body: `Reply ${i}`, parent_id: first.post.id } })).status, 201);
  }
  for (let i = 0; i < 20; i += 1) {
    const response = await send(`/api/reports/${id}/support`, { method: i % 2 ? 'DELETE' : 'POST', cookie });
    assert.ok(response.status < 300, `support toggle ${i}: ${response.status}`);
  }
});

// ── The frontend copy of the limits ───────────────────────────────────────────

test('frontend/lib/limits.ts has the same text limits as the server', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../frontend/lib/limits.ts'), 'utf8');
  const frontend = Object.fromEntries([...source.matchAll(/^\s+(\w+): (\d+),/gm)].map((m) => [m[1], Number(m[2])]));
  assert.deepEqual(frontend, TEXT_LIMITS);
});
