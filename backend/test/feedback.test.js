/**
 * CivicConnect: citizen feedback on resolved complaints.
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');
const { TEXT_LIMITS, RATE_LIMITS } = require('../src/config/limits');

let server; let baseUrl;
const CITIZEN = sessionCookie(2);
const OFFICER = sessionCookie(3);

function call(url, { cookie, body } = {}) {
  return fetch(`${baseUrl}/api/feedback${url}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1', ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}
const good = { rating: 4, resolved_confirmation: true, comment: 'Fixed well' };

function addResolvedReport(userId = 2) {
  const id = db.store.nextId++;
  db.store.reports.push({ id, user_id: userId, category: 'water', title: `Leak ${id}`, status: 'RESOLVED' });
  return id;
}

test.before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('a citizen sends feedback once and can read it back', async () => {
  const id = addResolvedReport();
  assert.equal((await (await call(`/mine/${id}`, { cookie: CITIZEN })).json()).feedback, null);
  const sent = await call(`/${id}`, { cookie: CITIZEN, body: good });
  assert.equal(sent.status, 201);
  assert.equal((await sent.json()).feedback.rating, 4);
  assert.equal((await (await call(`/mine/${id}`, { cookie: CITIZEN })).json()).feedback.comment, 'Fixed well');
  assert.equal((await call(`/${id}`, { cookie: CITIZEN, body: good })).status, 409);
});

test('bad input is refused and nothing is stored', async () => {
  const id = addResolvedReport();
  const before = (db.store.feedback || []).length;
  for (const body of [
    { ...good, rating: 0 }, { ...good, rating: 6 }, { ...good, rating: 2.5 }, { ...good, rating: '4' },
    { rating: 4 }, { ...good, resolved_confirmation: 'yes' }, { ...good, comment: 7 },
    { ...good, comment: 'x'.repeat(TEXT_LIMITS.feedback + 1) },
  ]) {
    assert.equal((await call(`/${id}`, { cookie: CITIZEN, body })).status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal((db.store.feedback || []).length, before);
});

test('only the reporter, only once resolved, only citizens', async () => {
  const othersReport = addResolvedReport(999);
  assert.equal((await call(`/${othersReport}`, { cookie: CITIZEN, body: good })).status, 404);
  assert.equal((await call(`/mine/${othersReport}`, { cookie: CITIZEN })).status, 404);
  assert.equal((await call('/11', { cookie: CITIZEN, body: good })).status, 409); // report 11 is SUBMITTED
  const own = addResolvedReport();
  assert.equal((await call(`/${own}`, { cookie: OFFICER, body: good })).status, 403);
  assert.equal((await call(`/${own}`, { body: good })).status, 401);
});

test('only officers list feedback, and filters work', async () => {
  const id = addResolvedReport();
  await call(`/${id}`, { cookie: CITIZEN, body: { rating: 1, resolved_confirmation: false } });
  assert.equal((await call('', { cookie: CITIZEN })).status, 403);
  assert.equal((await call('')).status, 401);
  const list = async (query) => (await call(query, { cookie: OFFICER })).json();
  const low = await list('?rating=1&resolved=false&category=water');
  assert.ok(low.total >= 1);
  assert.ok(low.feedback.every((f) => f.rating === 1 && f.resolved_confirmation === false && f.category === 'water'));
  assert.equal((await list('?category=pothole&rating=1')).total, 0);
  for (const query of ['?rating=9', '?resolved=maybe', '?category=dragons', '?page=0', '?rating=1&rating=2']) {
    assert.equal((await call(query, { cookie: OFFICER })).status, 400, query);
  }
});

test('feedback is rate limited per user', async () => {
  let last;
  for (let i = 0; i <= RATE_LIMITS.feedback.max; i += 1) {
    last = await call(`/${addResolvedReport()}`, { cookie: CITIZEN, body: good });
    if (last.status === 429) break;
  }
  assert.equal(last.status, 429);
});
