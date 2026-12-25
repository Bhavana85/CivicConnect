const express = require('express');
const db = require('../models/db');
const { authMiddleware, requireVerifiedWhenOtpEnabled, requireEmailVerified } = require('../middleware/authMiddleware');
const { TEXT_LIMITS } = require('../config/limits');
const { forumLimiter, supportLimiter } = require('../middleware/rateLimits');
const { idParam, isValidId, textError, firstError, wholeNumber, pagination } = require('../middleware/validation');

const router = express.Router();

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.param('id', idParam('post'));

// ── GET /api/forum?ward=73 ────────────────────────────────────────────────────
router.get('/', async (req, res) => {
  const { ward } = req.query;
  const paging = pagination(req.query);
  if (!paging) return res.status(400).json({ error: 'page and limit must be whole numbers; a limit above 100 is capped at 100.' });
  if (ward !== undefined && wholeNumber(String(ward)) === null) return res.status(400).json({ error: 'ward must be a whole number.' });
  const { page, limit } = paging;
  const offset = (page - 1) * limit;
  try {
    if (db.isInMemory) {
      let posts = db.store.forum_posts.filter(p => !p.parent_id && !p.is_deleted);
      if (ward) posts = posts.filter(p => p.ward_number === parseInt(ward));
      posts.sort((a, b) => (b.is_pinned ? 1 : 0) - (a.is_pinned ? 1 : 0) || new Date(b.created_at) - new Date(a.created_at));
      return res.json({ posts: posts.slice(offset, offset + parseInt(limit)), total: posts.length });
    }
    const result = await db.query(
      `SELECT p.id, p.title, p.body, p.upvotes, p.is_pinned, p.created_at, p.ward_number,
         u.full_name AS author_name,
         (SELECT COUNT(*) FROM forum_posts r WHERE r.parent_id = p.id) AS reply_count
       FROM forum_posts p LEFT JOIN users u ON p.user_id = u.id
       WHERE p.parent_id IS NULL AND p.is_deleted = FALSE ${ward ? 'AND p.ward_number = $3' : ''}
       ORDER BY p.is_pinned DESC, p.created_at DESC LIMIT $1 OFFSET $2`,
      ward ? [parseInt(limit), offset, parseInt(ward)] : [parseInt(limit), offset]
    );
    const count = await db.query(
      `SELECT COUNT(*)::int AS total FROM forum_posts p
       WHERE p.parent_id IS NULL AND p.is_deleted = FALSE ${ward ? 'AND p.ward_number = $1' : ''}`,
      ward ? [parseInt(ward)] : []
    );
    res.json({ posts: result.rows, total: count.rows[0].total });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch forum posts.' });
  }
});

// ── GET /api/forum/:id/replies ────────────────────────────────────────────────
router.get('/:id/replies', async (req, res) => {
  try {
    if (db.isInMemory) {
      const replies = db.store.forum_posts.filter(p => p.parent_id == req.params.id && !p.is_deleted);
      return res.json({ replies });
    }
    const result = await db.query(
      `SELECT p.*, u.full_name AS author_name FROM forum_posts p
       LEFT JOIN users u ON p.user_id = u.id
       WHERE p.parent_id = $1 AND p.is_deleted = FALSE ORDER BY p.created_at ASC`, [req.params.id]
    );
    res.json({ replies: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch replies.' });
  }
});

// ── POST /api/forum ───────────────────────────────────────────────────────────
router.post('/', authMiddleware, requireEmailVerified, requireVerifiedWhenOtpEnabled, forumLimiter, async (req, res) => {
  const { title, body, ward_number, parent_id } = req.body ?? {};
  const isReply = parent_id !== undefined && parent_id !== null;
  if (isReply && !isValidId(String(parent_id))) return res.status(400).json({ error: 'Invalid parent post id.' });
  const fieldError = firstError(
    textError(body, 'Post body', isReply ? TEXT_LIMITS.forum_reply : TEXT_LIMITS.forum_post, { required: true }),
    textError(title, 'title', TEXT_LIMITS.forum_title),
    ward_number === undefined || ward_number === null || (Number.isInteger(ward_number) && ward_number > 0)
      ? null : 'ward_number must be a whole number.',
  );
  if (fieldError) return res.status(400).json({ error: fieldError });
  try {
    if (db.isInMemory) {
      const id = ++db.store.nextId;
      const user = db.store.users.find(u => u.id === req.user.id);
      const post = {
        id, user_id: req.user.id, title: title || null, body,
        ward_number: ward_number || null, parent_id: parent_id || null,
        upvotes: 0, is_pinned: false, is_deleted: false,
        author_name: user?.full_name || 'Citizen',
        reply_count: 0, created_at: new Date().toISOString(),
      };
      db.store.forum_posts.push(post);
      return res.status(201).json({ post: { id, title, body, ward_number, created_at: post.created_at } });
    }
    const result = await db.query(
      `INSERT INTO forum_posts (user_id, title, body, ward_number, parent_id) VALUES ($1, $2, $3, $4, $5)
       RETURNING id, title, body, ward_number, created_at`,
      [req.user.id, title || null, body, ward_number || null, parent_id || null]
    );
    res.status(201).json({ post: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create post.' });
  }
});

// ── POST /api/forum/:id/upvote ────────────────────────────────────────────────
// One upvote per user per post. A second attempt by the same user is refused
// with 409 and does not change the count.
router.post('/:id/upvote', authMiddleware, requireEmailVerified, supportLimiter, async (req, res) => {
  try {
    if (db.isInMemory) {
      const post = db.store.forum_posts.find(p => p.id == req.params.id && !p.is_deleted);
      if (!post) return res.status(404).json({ error: 'Post not found.' });
      if (!db.store.forum_upvotes) db.store.forum_upvotes = [];
      if (db.store.forum_upvotes.some(v => v.post_id == post.id && v.user_id === req.user.id)) {
        return res.status(409).json({ error: 'Already upvoted this post.' });
      }
      db.store.forum_upvotes.push({ post_id: post.id, user_id: req.user.id });
      post.upvotes = (post.upvotes || 0) + 1;
      return res.json({ id: post.id, upvotes: post.upvotes });
    }

    if (!UUID_PATTERN.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid post id.' });
    }
    const exists = await db.query(
      'SELECT id FROM forum_posts WHERE id = $1 AND is_deleted = FALSE', [req.params.id]
    );
    if (!exists.rows.length) return res.status(404).json({ error: 'Post not found.' });

    // The vote row and the counter change together, or not at all.
    const updated = await db.transaction(async (client) => {
      const vote = await client.query(
        `INSERT INTO forum_post_upvotes (post_id, user_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING RETURNING post_id`,
        [req.params.id, req.user.id]
      );
      if (vote.rowCount === 0) return null;
      const result = await client.query(
        'UPDATE forum_posts SET upvotes = COALESCE(upvotes, 0) + 1 WHERE id = $1 RETURNING id, upvotes',
        [req.params.id]
      );
      return result.rows[0];
    });
    if (!updated) return res.status(409).json({ error: 'Already upvoted this post.' });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: 'Failed to upvote.' });
  }
});

module.exports = router;
