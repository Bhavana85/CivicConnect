/**
 * CivicConnect: "possible duplicates" shown before a complaint is submitted.
 *
 * POST /api/reports/duplicates lists unresolved complaints in the same category, within the
 * configured distance and age, that the caller may already see. It never blocks or merges.
 */

require('./helpers/env');
process.env.TRUST_PROXY = 'loopback';

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');
const { textSimilarity } = require('../src/services/duplicates');
const { DUPLICATES, RATE_LIMITS } = require('../src/config/limits');

const ME = 2;      // the verified citizen from the shared fixtures
const OTHER = 9601;
const LAT = 16.1800; const LNG = 75.6900;
const north = (metres) => LAT + metres / 111195;
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();

let server; let base; let counter = 0;
function check(body, cookie = sessionCookie(ME), headers = {}) {
  counter += 1;
  return fetch(`${base}/api/reports/duplicates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1', 'X-Forwarded-For': `198.21.0.${counter % 250}`, ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: JSON.stringify(body),
  });
}
const complaint = (over = {}) => ({ category: 'pothole', title: 'Deep pothole near bus stand', description: 'Water collects in it', lat: LAT, lng: LNG, ...over });
function add(id, { status = 'VERIFIED', category = 'pothole', metres = 20, age = 1, user = OTHER, title = `Case ${id}`, description = '' } = {}) {
  db.store.reports.push({
    id, user_id: user, category, title, description, lat: north(metres), lng: LNG, address_text: 'Secret street 1',
    status, priority: 'MEDIUM', upvotes: 0, reporter_name: 'Somebody Else', created_at: daysAgo(age), updated_at: daysAgo(age),
  });
}
const titles = async (body, cookie) => {
  const response = await check(body, cookie);
  assert.equal(response.status, 200);
  return (await response.json()).duplicates.map((d) => d.title);
};

test.before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.beforeEach(() => { db.store.reports.length = 0; });

test('the limits are 100 metres, 30 days and 3 results', () => {
  assert.equal(DUPLICATES.radiusMetres, 100);
  assert.equal(DUPLICATES.days, 30);
  assert.equal(DUPLICATES.maxResults, 3);
});

test('a matching complaint is listed with only its title, status, distance and support state', async () => {
  add(1, { metres: 23, status: 'IN_PROGRESS' });
  const { duplicates } = await (await check(complaint())).json();
  assert.deepEqual(duplicates, [{ id: 1, title: 'Case 1', status: 'IN_PROGRESS', distance_m: 20, can_support: true, is_mine: false }]);
});

test('other categories, far away, old, resolved and rejected complaints are left out', async () => {
  add(1, { category: 'garbage' });
  add(2, { metres: 130 });
  add(3, { age: 31 });
  add(4, { status: 'RESOLVED' });
  add(5, { status: 'REJECTED' });
  add(6, { metres: 95, age: 29 });
  assert.deepEqual(await titles(complaint()), ['Case 6']);
});

test("another person's unreviewed complaint is never shown, but the caller's own is", async () => {
  add(1, { status: 'SUBMITTED' });
  add(2, { status: 'UNDER_REVIEW' });
  add(3, { status: 'SUBMITTED', user: ME });
  const { duplicates } = await (await check(complaint())).json();
  assert.deepEqual(duplicates.map((d) => [d.id, d.is_mine, d.can_support]), [[3, true, false]]);
});

test('at most three are shown, ranked by distance and by similar words', async () => {
  add(1, { metres: 90 });
  add(2, { metres: 10 });
  add(3, { metres: 50, title: 'Deep pothole near the bus stand', description: 'Water collects' });
  add(4, { metres: 80 });
  assert.deepEqual(await titles(complaint()), ['Deep pothole near the bus stand', 'Case 2', 'Case 4']);
});

test('word similarity works for English and Kannada', () => {
  assert.equal(textSimilarity('Deep pothole', 'deep POTHOLE!'), 1);
  assert.equal(textSimilarity('street light', 'garbage pile'), 0);
  assert.equal(textSimilarity('ರಸ್ತೆ ಗುಂಡಿ', 'ರಸ್ತೆ ಗುಂಡಿ'), 1);
  assert.ok(textSimilarity('ರಸ್ತೆ ಗುಂಡಿ ದೊಡ್ಡದು', 'ರಸ್ತೆ ಗುಂಡಿ') > 0.5);
  assert.equal(textSimilarity('', ''), 0);
});

test('signed-out callers, missing CSRF header and bad input are refused', async () => {
  assert.equal((await check(complaint(), null)).status, 401);
  assert.equal((await check(complaint(), sessionCookie(ME), { 'X-CC-CSRF': '' })).status, 403);
  for (const bad of [{ lat: 'x' }, { lat: 95 }, { lng: 190 }, { category: '' }, { category: ['pothole'] }, { title: 'a'.repeat(151) }, { description: {} }]) {
    assert.equal((await check(complaint(bad))).status, 400, JSON.stringify(bad));
  }
});

test('the check is rate limited per person, and submitting is still allowed afterwards', async () => {
  let status = 200; let sent = 0;
  while (status === 200 && sent <= RATE_LIMITS.duplicate_checks.max) { status = (await check(complaint())).status; sent += 1; }
  assert.equal(status, 429);
  const submit = await fetch(`${base}/api/reports`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1', Cookie: sessionCookie(ME) },
    body: JSON.stringify(complaint()),
  });
  assert.equal(submit.status, 201);
});
