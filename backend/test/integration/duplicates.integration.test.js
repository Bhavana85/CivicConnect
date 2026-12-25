/**
 * CivicConnect: "possible duplicates" on PostgreSQL and PostGIS.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createHarness } = require('./harness');

let h; let asker; let other; let officer;
// Records are kept between runs, so each run works at its own empty spot.
const LAT = 10 + crypto.randomInt(0, 100000) / 10000;
const LNG = 60 + crypto.randomInt(0, 100000) / 10000;
const north = (metres) => LAT + metres / 111195;
const made = {};

const add = (key, who, metres, over = {}) => h.createComplaint(who, { category: 'pothole', title: `E2E IT ${key}`, lat: north(metres), lng: LNG, ...over })
  .then((report) => { made[key] = report.id; });
const set = (key, column, value) => h.sql.query(`UPDATE reports SET ${column} = $1 WHERE id = $2`, [value, made[key]]);
const check = async (over = {}, cookie = asker.cookie) => {
  const result = await h.api('/api/reports/duplicates', {
    method: 'POST', cookie,
    body: { category: 'pothole', title: 'broken road', description: '', lat: LAT, lng: LNG, ...over },
  });
  assert.equal(result.status, 200);
  return result.json.duplicates;
};

test.before(async () => {
  h = await createHarness();
  await h.startServer();
  asker = await h.register('dup-asker');
  other = await h.register('dup-other');
  officer = await h.seedGovernmentUser('dup-officer', 'government');

  await add('near', other, 20);
  await add('mine', asker, 60);
  await add('unreviewed', other, 10);
  await add('resolved', other, 15);
  await add('old', other, 25);
  await add('outside', other, 130);
  await add('category', other, 5, { category: 'garbage' });
  for (const key of ['near', 'resolved', 'old', 'outside', 'category']) await set(key, 'status', 'IN_PROGRESS');
  await set('resolved', 'status', 'RESOLVED');
  await h.sql.query("UPDATE reports SET created_at = NOW() - INTERVAL '31 days' WHERE id = $1", [made.old]);
});
test.after(async () => { await h.close(); });

test('only near, recent, unresolved and visible complaints of the category are listed', async () => {
  const list = await check();
  assert.deepEqual(list.map((d) => d.id), [made.near, made.mine]);
  assert.deepEqual(list[0], { id: made.near, title: 'E2E IT near', status: 'IN_PROGRESS', distance_m: 20, can_support: true, is_mine: false });
  assert.deepEqual([list[1].is_mine, list[1].can_support, list[1].status], [true, false, 'SUBMITTED']);
});

test('an officer gets no wider view here than the public plus their own', async () => {
  assert.deepEqual((await check({}, officer.cookie)).map((d) => d.id), [made.near]);
});

test('similar words move a farther complaint up, and only three are shown', async () => {
  for (const key of ['unreviewed', 'outside']) await set(key, 'status', 'VERIFIED');
  await add('words', other, 70, { title: 'broken road', description: '' });
  await set('words', 'status', 'VERIFIED');
  const list = await check();
  assert.equal(list.length, 3);
  assert.equal(list[0].id, made.words);
});

test('a listed complaint can be supported, and checking creates nothing', async () => {
  const count = async () => Number((await h.sql.query('SELECT COUNT(*) FROM reports')).rows[0].count);
  const before = await count();
  await check();
  assert.equal(await count(), before);
  assert.equal((await h.api(`/api/reports/${made.near}/support`, { method: 'POST', cookie: asker.cookie })).status, 201);
});
