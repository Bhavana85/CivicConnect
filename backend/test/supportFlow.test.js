/**
 * CivicConnect — citizen support flow tests
 *
 * Covers duplicate prevention, counter accuracy, ownership, authentication and
 * complaint-access rules for POST/DELETE/GET /api/reports/:id/support, in both
 * the PostgreSQL and the in-memory (demo) code paths.
 *
 * The database is stubbed so each branch is exercised deterministically without
 * requiring a live PostgreSQL instance.
 *
 * Run with: npm test
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'src');
const DB_PATH = path.join(SRC, 'models', 'db.js');
const ROUTER_PATH = path.join(SRC, 'routes', 'reports.js');
const DB_DEPENDENTS = [
  ROUTER_PATH,
  path.join(SRC, 'models', 'userStore.js'),
  path.join(SRC, 'middleware', 'authMiddleware.js'),
];

const express = require('express');
const { sessionCookie } = require('./helpers/session');

const REPORT_ID = '11111111-1111-1111-1111-111111111111';
const SUBMITTED_REPORT = '22222222-2222-2222-2222-222222222222';
const MISSING_REPORT = '99999999-9999-9999-9999-999999999999';
const ALICE = 'aaaaaaaa-0000-0000-0000-000000000001';
const BOB = 'bbbbbbbb-0000-0000-0000-000000000002';
const CAROL = 'cccccccc-0000-0000-0000-000000000003';

function testUser(id) {
  return { id, role: 'citizen', is_active: true, is_verified: true, email_verified_at: new Date(), token_version: 0 };
}

function makePostgresStub() {
  const reports = new Map([
    [REPORT_ID, { id: REPORT_ID, status: 'IN_PROGRESS', upvotes: 0 }],
    [SUBMITTED_REPORT, { id: SUBMITTED_REPORT, status: 'SUBMITTED', upvotes: 0 }],
  ]);
  const likes = [];
  const state = { reports, likes };
  return {
    _state: state,
    get isInMemory() { return false; },
    get store() { return { reports: [], report_likes: [] }; },
    async query(text, params = []) {
      if (/FROM users WHERE id = \$1/i.test(text)) {
        return { rows: [testUser(params[0])], rowCount: 1 };
      }
      if (/SELECT id, status FROM reports/i.test(text)) {
        const row = reports.get(params[0]);
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (/INSERT INTO report_likes/i.test(text)) {
        const [report_id, user_id] = params;
        if (likes.some((l) => l.report_id === report_id && l.user_id === user_id)) {
          return { rows: [], rowCount: 0 };
        }
        likes.push({ report_id, user_id });
        return { rows: [{ report_id }], rowCount: 1 };
      }
      if (/UPDATE reports SET upvotes = GREATEST/i.test(text)) {
        const row = reports.get(params[0]);
        if (row) row.upvotes = Math.max(0, row.upvotes - 1);
        return { rows: [], rowCount: row ? 1 : 0 };
      }
      if (/UPDATE reports SET upvotes/i.test(text)) {
        const row = reports.get(params[0]);
        if (row) row.upvotes += 1;
        return { rows: [], rowCount: row ? 1 : 0 };
      }
      if (/DELETE FROM report_likes/i.test(text)) {
        const [report_id, user_id] = params;
        const index = likes.findIndex(
          (l) => l.report_id === report_id && l.user_id === user_id,
        );
        if (index === -1) return { rows: [], rowCount: 0 };
        likes.splice(index, 1);
        return { rows: [likes[index]], rowCount: 1 };
      }
      if (/SELECT COUNT\(\*\) FROM report_likes/i.test(text)) {
        const count = likes.filter((l) => l.report_id === params[0]).length;
        return { rows: [{ count: String(count) }], rowCount: 1 };
      }
      if (/SELECT 1 FROM report_likes/i.test(text)) {
        const hit = likes.some(
          (l) => l.report_id === params[0] && l.user_id === params[1],
        );
        return { rows: hit ? [{ found: 1 }] : [], rowCount: hit ? 1 : 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
}

function makeInMemoryStub() {
  const store = {
    reports: [
      { id: 10, status: 'IN_PROGRESS', upvotes: 3 },
      { id: 11, status: 'SUBMITTED', upvotes: 0 },
    ],
    report_likes: [],
    users: [ALICE, BOB, CAROL].map(testUser),
  };
  return {
    _store: store,
    get isInMemory() { return true; },
    get store() { return store; },
    async query() { return { rows: [], rowCount: 0 }; },
  };
}

function installDb(fake) {
  const previous = require.cache[DB_PATH];
  const stubModule = new Module(DB_PATH, null);
  stubModule.filename = DB_PATH;
  stubModule.loaded = true;
  stubModule.exports = fake;
  require.cache[DB_PATH] = stubModule;
  DB_DEPENDENTS.forEach((dependent) => delete require.cache[dependent]);
  return () => {
    if (previous) require.cache[DB_PATH] = previous;
    else delete require.cache[DB_PATH];
    DB_DEPENDENTS.forEach((dependent) => delete require.cache[dependent]);
  };
}

async function withApi(fake, run) {
  const restore = installDb(fake);
  const router = require(ROUTER_PATH);
  const app = express();
  app.use(express.json());
  app.use('/api/reports', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (p, options = {}) => fetch(base + p, options);
  const asUser = (id) => ({
    'Content-Type': 'application/json',
    Cookie: sessionCookie(id),
  });
  try {
    await run(call, asUser, fake);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    restore();
  }
}

// ── Duplicate prevention and counter accuracy (PostgreSQL path) ──────────────

test('a citizen cannot support the same complaint twice', async () => {
  await withApi(makePostgresStub(), async (call, asUser, db) => {
    const first = await call(`/api/reports/${REPORT_ID}/support`, {
      method: 'POST', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(first.status, 201);

    const second = await call(`/api/reports/${REPORT_ID}/support`, {
      method: 'POST', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(second.status, 409);
    assert.equal(db._state.likes.length, 1);
  });
});

test('a duplicate attempt does not inflate the support count', async () => {
  await withApi(makePostgresStub(), async (call, asUser, db) => {
    for (let i = 0; i < 3; i += 1) {
      await call(`/api/reports/${REPORT_ID}/support`, {
        method: 'POST', headers: asUser(ALICE, 'citizen'),
      });
    }
    assert.equal(db._state.reports.get(REPORT_ID).upvotes, 1);
    assert.equal(db._state.likes.length, 1);

    const info = await call(`/api/reports/${REPORT_ID}/support`, {
      headers: asUser(ALICE, 'citizen'),
    });
    const body = await info.json();
    assert.equal(body.support_count, 1);
    assert.equal(body.user_supported, true);
  });
});

test('the count increases once per distinct citizen', async () => {
  await withApi(makePostgresStub(), async (call, asUser, db) => {
    for (const id of [ALICE, BOB, CAROL]) {
      const res = await call(`/api/reports/${REPORT_ID}/support`, {
        method: 'POST', headers: asUser(id, 'citizen'),
      });
      assert.equal(res.status, 201);
    }
    assert.equal(db._state.reports.get(REPORT_ID).upvotes, 3);
    assert.equal(db._state.likes.length, 3);
  });
});

test('the count decreases when support is removed', async () => {
  await withApi(makePostgresStub(), async (call, asUser, db) => {
    for (const id of [ALICE, BOB]) {
      await call(`/api/reports/${REPORT_ID}/support`, {
        method: 'POST', headers: asUser(id, 'citizen'),
      });
    }
    assert.equal(db._state.reports.get(REPORT_ID).upvotes, 2);

    const removed = await call(`/api/reports/${REPORT_ID}/support`, {
      method: 'DELETE', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(removed.status, 200);
    assert.equal(db._state.reports.get(REPORT_ID).upvotes, 1);

    const info = await call(`/api/reports/${REPORT_ID}/support`, {
      headers: asUser(BOB, 'citizen'),
    });
    const body = await info.json();
    assert.equal(body.support_count, 1);
    assert.equal(body.user_supported, true);
  });
});

test('removing support twice does not double-decrement the count', async () => {
  await withApi(makePostgresStub(), async (call, asUser, db) => {
    await call(`/api/reports/${REPORT_ID}/support`, {
      method: 'POST', headers: asUser(ALICE, 'citizen'),
    });
    await call(`/api/reports/${REPORT_ID}/support`, {
      method: 'DELETE', headers: asUser(ALICE, 'citizen'),
    });
    const second = await call(`/api/reports/${REPORT_ID}/support`, {
      method: 'DELETE', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(second.status, 404);
    assert.equal(db._state.reports.get(REPORT_ID).upvotes, 0);
  });
});

test('a zero-support complaint reports zero', async () => {
  await withApi(makePostgresStub(), async (call, asUser) => {
    const info = await call(`/api/reports/${REPORT_ID}/support`, {
      headers: asUser(ALICE, 'citizen'),
    });
    const body = await info.json();
    assert.equal(body.support_count, 0);
    assert.equal(body.user_supported, false);
  });
});

// ── Ownership ────────────────────────────────────────────────────────────────

test('a citizen cannot remove another citizen support', async () => {
  await withApi(makePostgresStub(), async (call, asUser, db) => {
    await call(`/api/reports/${REPORT_ID}/support`, {
      method: 'POST', headers: asUser(BOB, 'citizen'),
    });

    const attempt = await call(`/api/reports/${REPORT_ID}/support`, {
      method: 'DELETE', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(attempt.status, 404);
    assert.equal(db._state.likes.length, 1);
    assert.equal(db._state.reports.get(REPORT_ID).upvotes, 1);

    const info = await call(`/api/reports/${REPORT_ID}/support`, {
      headers: asUser(BOB, 'citizen'),
    });
    const body = await info.json();
    assert.equal(body.user_supported, true);
    assert.equal(body.support_count, 1);
  });
});

// ── Authentication ───────────────────────────────────────────────────────────

test('an anonymous caller cannot add, remove or read support', async () => {
  await withApi(makePostgresStub(), async (call) => {
    const add = await call(`/api/reports/${REPORT_ID}/support`, { method: 'POST' });
    const remove = await call(`/api/reports/${REPORT_ID}/support`, { method: 'DELETE' });
    const read = await call(`/api/reports/${REPORT_ID}/support`);
    assert.equal(add.status, 401);
    assert.equal(remove.status, 401);
    assert.equal(read.status, 401);
  });
});

// ── Complaint access ─────────────────────────────────────────────────────────

test('support cannot be created for a nonexistent complaint', async () => {
  await withApi(makePostgresStub(), async (call, asUser, db) => {
    const res = await call(`/api/reports/${MISSING_REPORT}/support`, {
      method: 'POST', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(res.status, 404);
    assert.equal(db._state.likes.length, 0);
  });
});

test('support cannot be created for an invalid complaint id', async () => {
  await withApi(makePostgresStub(), async (call, asUser) => {
    const res = await call('/api/reports/not-a-uuid/support', {
      method: 'POST', headers: asUser(ALICE, 'citizen'),
    });
    assert.ok([400, 404].includes(res.status), `unexpected status ${res.status}`);
  });
});

test('support is refused for a complaint that is not yet supportable', async () => {
  await withApi(makePostgresStub(), async (call, asUser, db) => {
    const res = await call(`/api/reports/${SUBMITTED_REPORT}/support`, {
      method: 'POST', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(res.status, 400);
    assert.equal(db._state.likes.length, 0);
  });
});

// ── In-memory (demo) path ────────────────────────────────────────────────────

test('support works in the in-memory demo path', async () => {
  await withApi(makeInMemoryStub(), async (call, asUser, db) => {
    const added = await call('/api/reports/10/support', {
      method: 'POST', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(added.status, 201);
    assert.equal(db._store.report_likes.length, 1);
    assert.equal(db._store.reports[0].upvotes, 4);
  });
});

test('the in-memory path also prevents duplicates', async () => {
  await withApi(makeInMemoryStub(), async (call, asUser, db) => {
    await call('/api/reports/10/support', { method: 'POST', headers: asUser(ALICE, 'citizen') });
    const second = await call('/api/reports/10/support', {
      method: 'POST', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(second.status, 409);
    assert.equal(db._store.report_likes.length, 1);
    assert.equal(db._store.reports[0].upvotes, 4);
  });
});

test('the in-memory path enforces ownership on removal', async () => {
  await withApi(makeInMemoryStub(), async (call, asUser) => {
    await call('/api/reports/10/support', { method: 'POST', headers: asUser(BOB, 'citizen') });

    const stolen = await call('/api/reports/10/support', {
      method: 'DELETE', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(stolen.status, 404);

    const info = await call('/api/reports/10/support', { headers: asUser(BOB, 'citizen') });
    const body = await info.json();
    assert.equal(body.support_count, 1);
    assert.equal(body.user_supported, true);
  });
});

test('the in-memory path removes and decrements support', async () => {
  await withApi(makeInMemoryStub(), async (call, asUser, db) => {
    await call('/api/reports/10/support', { method: 'POST', headers: asUser(ALICE, 'citizen') });
    const removed = await call('/api/reports/10/support', {
      method: 'DELETE', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(removed.status, 200);
    assert.equal(db._store.reports[0].upvotes, 3);
    assert.equal(db._store.report_likes.length, 0);
  });
});

test('the in-memory path rejects anonymous support changes', async () => {
  await withApi(makeInMemoryStub(), async (call) => {
    const add = await call('/api/reports/10/support', { method: 'POST' });
    const remove = await call('/api/reports/10/support', { method: 'DELETE' });
    assert.equal(add.status, 401);
    assert.equal(remove.status, 401);
  });
});

test('the in-memory path rejects a nonexistent complaint', async () => {
  await withApi(makeInMemoryStub(), async (call, asUser) => {
    const res = await call('/api/reports/9999/support', {
      method: 'POST', headers: asUser(ALICE, 'citizen'),
    });
    assert.equal(res.status, 404);
  });
});
