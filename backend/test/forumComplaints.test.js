/**
 * CivicConnect: the Forum's complaint list.
 *
 * GET /api/reports?include_mine=1 lists every public complaint plus the caller's own, at any
 * status; mine=1 lists only the caller's own. Other people's unreviewed or rejected
 * complaints must never appear in it, and must not be readable or commentable either.
 */

require('./helpers/env');
process.env.TRUST_PROXY = 'loopback';

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');

const HEADERS = { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' };
const ALICE = 2;       // the verified citizen from the shared fixtures
const OFFICER = 3;
const BOB = 9201;      // a second verified citizen
const DAN = 9202;      // a citizen whose email is not verified

let server; let baseUrl; let counter = 0;
const url = (p) => `${baseUrl}${p}`;
function call(p, { cookie, method = 'GET', body } = {}) {
  counter += 1;
  return fetch(url(p), {
    method,
    headers: { ...HEADERS, 'X-Forwarded-For': `198.20.${Math.floor(counter / 250)}.${counter % 250}`, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const json = async (r) => ({ status: r.status, body: await r.json().catch(() => null) });

function addCitizen(id, verified) {
  db.store.users.push({
    id, full_name: `Forum Tester ${id}`, email: `forum${id}-cctest@gmail.com`, phone: `70000${id}`, password_hash: 'x',
    ward_number: null, preferred_lang: 'en', is_verified: false, role: 'citizen', is_active: true, token_version: 0,
    email_verified_at: verified ? new Date().toISOString() : null, signup_pending: false, created_at: new Date().toISOString(),
  });
}
const STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'REJECTED', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED'];
function addReport(id, userId, status, category = 'pothole') {
  db.store.reports.push({
    id, user_id: userId, category, title: `Forum case ${id} ${status}`, description: 'Text', lat: 16.18, lng: 75.69,
    address_text: 'Somewhere', ward_number: 5, status, priority: 'MEDIUM', upvotes: 0, photo_url: null, after_photo_url: null,
    reporter_name: 'x', created_at: new Date(Date.now() + id * 1000).toISOString(), updated_at: new Date().toISOString(),
  });
}

test.before(async () => {
  addCitizen(BOB, true); addCitizen(DAN, false);
  // Bob owns one complaint at every status; Alice owns one unreviewed complaint.
  STATUSES.forEach((s, i) => addReport(9300 + i, BOB, s, i % 2 ? 'garbage' : 'pothole'));
  addReport(9400, ALICE, 'SUBMITTED');
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { await new Promise((resolve) => server.close(resolve)); });

const ids = (reports) => reports.map((r) => Number(r.id));
const bobCase = (status) => 9300 + STATUSES.indexOf(status);
const alice = () => sessionCookie(ALICE);
const bob = () => sessionCookie(BOB);

test('signed-out visitors cannot ask for their own complaints', async () => {
  assert.equal((await call('/api/reports?include_mine=1')).status, 401);
  assert.equal((await call('/api/reports?mine=1')).status, 401);
});

test('include_mine shows public complaints from everyone plus the caller\'s own, never others\' unreviewed ones', async () => {
  const { body } = await json(await call('/api/reports?include_mine=1&limit=100', { cookie: alice() }));
  const got = ids(body.reports);
  for (const s of ['VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED']) assert.ok(got.includes(bobCase(s)), `Bob's ${s} is listed`);
  for (const s of ['SUBMITTED', 'UNDER_REVIEW', 'REJECTED']) assert.ok(!got.includes(bobCase(s)), `Bob's ${s} is hidden from Alice`);
  assert.ok(got.includes(9400), 'Alice sees her own unreviewed complaint');
  for (const r of body.reports) assert.equal(r.user_id, undefined, 'no owner id in the rows');
  assert.equal(body.reports.find((r) => Number(r.id) === 9400).is_mine, true);
  assert.equal(body.reports.find((r) => Number(r.id) === bobCase('VERIFIED')).is_mine, false);
});

test('each owner sees their own complaints at every status', async () => {
  const { body } = await json(await call('/api/reports?include_mine=1&limit=100', { cookie: bob() }));
  for (const s of STATUSES) assert.ok(ids(body.reports).includes(bobCase(s)), s);
  assert.ok(!ids(body.reports).includes(9400), 'but not Alice\'s unreviewed one');
});

test('mine=1 lists only the caller\'s complaints, with filters and newest first', async () => {
  const { body } = await json(await call('/api/reports?mine=1&limit=100', { cookie: bob() }));
  assert.ok(body.reports.every((r) => r.is_mine));
  assert.equal(body.total, STATUSES.length);
  const times = body.reports.map((r) => new Date(r.created_at).getTime());
  assert.deepEqual(times, [...times].sort((a, b) => b - a));

  const rejected = await json(await call('/api/reports?mine=1&status=REJECTED', { cookie: bob() }));
  assert.deepEqual(ids(rejected.body.reports), [bobCase('REJECTED')]);
  // Alice cannot reach Bob's rejected complaint by filtering
  const sneaky = await json(await call('/api/reports?include_mine=1&status=REJECTED', { cookie: alice() }));
  assert.ok(!ids(sneaky.body.reports).includes(bobCase('REJECTED')));
});

test('category filter and paging work together', async () => {
  const garbage = await json(await call('/api/reports?include_mine=1&category=garbage&limit=100', { cookie: bob() }));
  assert.ok(garbage.body.reports.length > 0 && garbage.body.reports.every((r) => r.category === 'garbage'));
  const first = await json(await call('/api/reports?include_mine=1&limit=3&page=1', { cookie: alice() }));
  const second = await json(await call('/api/reports?include_mine=1&limit=3&page=2', { cookie: alice() }));
  assert.equal(first.body.reports.length, 3);
  assert.ok(first.body.total > 3);
  assert.equal(first.body.limit, 3);
  assert.ok(!ids(first.body.reports).some((id) => ids(second.body.reports).includes(id)));
});

test('a government account gets no extra reach from the forum view', async () => {
  const { body } = await json(await call('/api/reports?include_mine=1&limit=100', { cookie: sessionCookie(OFFICER) }));
  assert.ok(!ids(body.reports).includes(bobCase('SUBMITTED')));
  assert.ok(!ids(body.reports).includes(9400));
});

test('the plain list is unchanged: public complaints only, no flags needed', async () => {
  const signedOut = await json(await call('/api/reports?limit=100'));
  assert.ok(!ids(signedOut.body.reports).includes(9400));
  assert.ok(!ids(signedOut.body.reports).includes(bobCase('SUBMITTED')));
  assert.ok(signedOut.body.reports.every((r) => r.location_approximate === true), 'locations stay approximate when signed out');
});

test('a verified citizen can comment on someone else\'s complaint at every listed status, and the owner sees it', async () => {
  const listed = await json(await call('/api/reports?include_mine=1&limit=100', { cookie: alice() }));
  const bobs = listed.body.reports.filter((r) => !r.is_mine && ids([r])[0] >= 9300 && ids([r])[0] < 9400);
  assert.ok(bobs.length >= 4);
  for (const r of bobs) {
    const posted = await json(await call(`/api/reports/${r.id}/comments`, { cookie: alice(), method: 'POST', body: { body: `Alice on ${r.status}` } }));
    assert.equal(posted.status, 201, `status ${r.status}`);
  }
  const seen = await json(await call(`/api/reports/${bobCase('VERIFIED')}/comments`, { cookie: bob() }));
  assert.ok(seen.body.comments.some((c) => c.body === 'Alice on VERIFIED'));
  const after = await json(await call('/api/reports?include_mine=1&limit=100', { cookie: bob() }));
  assert.equal(after.body.reports.find((r) => Number(r.id) === bobCase('VERIFIED')).comment_count, 1);
  // and the public can read it
  const anon = await json(await call(`/api/reports/${bobCase('VERIFIED')}/comments`));
  assert.ok(anon.body.comments.some((c) => c.body === 'Alice on VERIFIED'));
});

test('another user\'s unreviewed or rejected complaint cannot be read or commented on', async () => {
  for (const s of ['SUBMITTED', 'UNDER_REVIEW', 'REJECTED']) {
    const id = bobCase(s);
    assert.equal((await call(`/api/reports/${id}`, { cookie: alice() })).status, 404, `read ${s}`);
    assert.equal((await call(`/api/reports/${id}/comments`, { cookie: alice() })).status, 404, `list comments ${s}`);
    assert.equal((await call(`/api/reports/${id}/comments`, { cookie: alice(), method: 'POST', body: { body: 'hi' } })).status, 404, `comment ${s}`);
    assert.equal((await call(`/api/reports/${id}/comments`)).status, 404, `signed out ${s}`);
  }
  assert.equal(db.store.report_comments.filter((c) => [9300, 9301, 9302].includes(Number(c.report_id))).length, 0);
});

test('an owner can discuss their own unreviewed complaint', async () => {
  const r = await json(await call('/api/reports/9400/comments', { cookie: alice(), method: 'POST', body: { body: 'Mine' } }));
  assert.equal(r.status, 201);
});

test('unverified citizens and signed-out visitors can read but not comment', async () => {
  const dan = sessionCookie(DAN);
  assert.equal((await call(`/api/reports/${bobCase('VERIFIED')}/comments`, { cookie: dan })).status, 200);
  const blocked = await json(await call(`/api/reports/${bobCase('VERIFIED')}/comments`, { cookie: dan, method: 'POST', body: { body: 'hi' } }));
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.code, 'EMAIL_NOT_VERIFIED');
  assert.equal((await call(`/api/reports/${bobCase('VERIFIED')}/comments`, { method: 'POST', body: { body: 'hi' } })).status, 401);
});

test('the comment length limit still applies', async () => {
  const long = await call(`/api/reports/${bobCase('RESOLVED')}/comments`, { cookie: alice(), method: 'POST', body: { body: 'x'.repeat(1001) } });
  assert.equal(long.status, 400);
});
