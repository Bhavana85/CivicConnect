/**
 * CivicConnect — forum upvote tests
 *
 * POST /api/forum/:id/upvote used to add one on every call with no record of who
 * voted. These tests cover one upvote per user per post, counter accuracy,
 * authentication and input checks, in the PostgreSQL and in-memory code paths.
 *
 * The database is stubbed, so no live PostgreSQL instance is needed and the
 * migration database/migrations/011_forum_upvotes.sql is not applied by this file.
 *
 * Run with: npm test
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const express = require('express');
const { sessionCookie } = require('./helpers/session');

const SRC = path.join(__dirname, '..', 'src');
const DB_PATH = path.join(SRC, 'models', 'db.js');
const ROUTER_PATH = path.join(SRC, 'routes', 'forum.js');
const DB_DEPENDENTS = [
  ROUTER_PATH,
  path.join(SRC, 'models', 'userStore.js'),
  path.join(SRC, 'middleware', 'authMiddleware.js'),
];

const POST_ID = '11111111-1111-1111-1111-111111111111';
const DELETED_POST = '22222222-2222-2222-2222-222222222222';
const MISSING_POST = '99999999-9999-9999-9999-999999999999';
const ALICE = 'aaaaaaaa-0000-0000-0000-000000000001';
const BOB = 'bbbbbbbb-0000-0000-0000-000000000002';
const CAROL = 'cccccccc-0000-0000-0000-000000000003';

function testUser(id) {
  return { id, role: 'citizen', is_active: true, is_verified: true, email_verified_at: new Date(), token_version: 0 };
}

function makePostgresStub({ startingUpvotes = 0 } = {}) {
  const posts = new Map([
    [POST_ID, { id: POST_ID, upvotes: startingUpvotes, is_deleted: false }],
    [DELETED_POST, { id: DELETED_POST, upvotes: 5, is_deleted: true }],
  ]);
  const votes = [];
  const state = { posts, votes, transactions: 0 };

  // Behaves like the real constraint: a second (post, user) pair inserts nothing.
  const run = async (text, params = []) => {
    if (/FROM users WHERE id = \$1/i.test(text)) {
      return { rows: [testUser(params[0])], rowCount: 1 };
    }
    if (/SELECT id FROM forum_posts/i.test(text)) {
      const row = posts.get(params[0]);
      const found = row && !row.is_deleted;
      return { rows: found ? [{ id: row.id }] : [], rowCount: found ? 1 : 0 };
    }
    if (/INSERT INTO forum_post_upvotes/i.test(text)) {
      const [post_id, user_id] = params;
      if (votes.some((v) => v.post_id === post_id && v.user_id === user_id)) {
        return { rows: [], rowCount: 0 };
      }
      votes.push({ post_id, user_id });
      return { rows: [{ post_id }], rowCount: 1 };
    }
    if (/UPDATE forum_posts SET upvotes/i.test(text)) {
      const row = posts.get(params[0]);
      row.upvotes += 1;
      return { rows: [{ id: row.id, upvotes: row.upvotes }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  return {
    _state: state,
    get isInMemory() { return false; },
    get store() { return {}; },
    query: run,
    async transaction(work) {
      state.transactions += 1;
      return work({ query: run });
    },
  };
}

function makeInMemoryStub() {
  const store = {
    forum_posts: [
      { id: 10, upvotes: 2, is_deleted: false },
      { id: 11, upvotes: 0, is_deleted: true },
    ],
    users: [1, 2, 3].map(testUser),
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
  app.use('/api/forum', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const upvote = (id, userId) => fetch(`${base}/api/forum/${id}/upvote`, {
    method: 'POST',
    headers: userId === null
      ? { 'Content-Type': 'application/json' }
      : { 'Content-Type': 'application/json', Cookie: sessionCookie(userId) },
  });
  try {
    await run(upvote, fake);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    restore();
  }
}

// ── PostgreSQL path ──────────────────────────────────────────────────────────

test('a first upvote is recorded and counted once', async () => {
  await withApi(makePostgresStub(), async (upvote, db) => {
    const res = await upvote(POST_ID, ALICE);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { id: POST_ID, upvotes: 1 });
    assert.equal(db._state.votes.length, 1);
    assert.equal(db._state.transactions, 1);
  });
});

test('the same user cannot upvote a post twice', async () => {
  await withApi(makePostgresStub(), async (upvote, db) => {
    assert.equal((await upvote(POST_ID, ALICE)).status, 200);
    const second = await upvote(POST_ID, ALICE);
    assert.equal(second.status, 409);
    assert.equal(db._state.votes.length, 1);
  });
});

test('repeated attempts by one user never inflate the count', async () => {
  await withApi(makePostgresStub(), async (upvote, db) => {
    for (let i = 0; i < 10; i += 1) await upvote(POST_ID, ALICE);
    assert.equal(db._state.posts.get(POST_ID).upvotes, 1);
    assert.equal(db._state.votes.length, 1);
  });
});

test('the count rises once for each distinct user', async () => {
  await withApi(makePostgresStub(), async (upvote, db) => {
    for (const id of [ALICE, BOB, CAROL]) {
      assert.equal((await upvote(POST_ID, id)).status, 200);
    }
    assert.equal(db._state.posts.get(POST_ID).upvotes, 3);
    assert.equal(db._state.votes.length, 3);
  });
});

test('an existing count is kept and new votes add to it', async () => {
  await withApi(makePostgresStub({ startingUpvotes: 7 }), async (upvote, db) => {
    const res = await upvote(POST_ID, ALICE);
    assert.equal((await res.json()).upvotes, 8);
    await upvote(POST_ID, ALICE);
    assert.equal(db._state.posts.get(POST_ID).upvotes, 8);
  });
});

test('an anonymous caller cannot upvote', async () => {
  await withApi(makePostgresStub(), async (upvote, db) => {
    const res = await upvote(POST_ID, null);
    assert.equal(res.status, 401);
    assert.equal(db._state.votes.length, 0);
    assert.equal(db._state.posts.get(POST_ID).upvotes, 0);
  });
});

test('a missing or deleted post cannot be upvoted', async () => {
  await withApi(makePostgresStub(), async (upvote, db) => {
    assert.equal((await upvote(MISSING_POST, ALICE)).status, 404);
    assert.equal((await upvote(DELETED_POST, ALICE)).status, 404);
    assert.equal(db._state.votes.length, 0);
    assert.equal(db._state.posts.get(DELETED_POST).upvotes, 5);
  });
});

test('an invalid post id is rejected before reaching the database', async () => {
  await withApi(makePostgresStub(), async (upvote, db) => {
    const res = await upvote('not-a-uuid', ALICE);
    assert.equal(res.status, 400);
    assert.equal(db._state.votes.length, 0);
  });
});

// ── In-memory path ───────────────────────────────────────────────────────────

test('the in-memory path allows one upvote per user', async () => {
  await withApi(makeInMemoryStub(), async (upvote, db) => {
    const first = await upvote(10, 1);
    assert.equal(first.status, 200);
    assert.equal((await first.json()).upvotes, 3);

    const again = await upvote(10, 1);
    assert.equal(again.status, 409);
    assert.equal(db._store.forum_posts[0].upvotes, 3);

    const other = await upvote(10, 2);
    assert.equal((await other.json()).upvotes, 4);
  });
});

test('the in-memory path rejects anonymous, missing and deleted posts', async () => {
  await withApi(makeInMemoryStub(), async (upvote, db) => {
    assert.equal((await upvote(10, null)).status, 401);
    assert.equal((await upvote(999, 1)).status, 404);
    assert.equal((await upvote(11, 1)).status, 404);
    assert.equal(db._store.forum_posts[0].upvotes, 2);
  });
});
