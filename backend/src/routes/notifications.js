const express = require('express');
const db = require('../models/db');
const { authMiddleware } = require('../middleware/authMiddleware');

const { idParam, pagination } = require('../middleware/validation');

const router = express.Router();

router.param('id', idParam('notification'));

// `notifications.user_id` is a UUID column. Prototype-mode sessions authenticate with a
// base64 token whose `id` is a plain number, which Postgres cannot compare against a uuid
// (22P02 / "operator does not exist: uuid = integer"). Validate the principal before it
// reaches SQL so a malformed id yields an empty result instead of a 500. Authorization is
// unchanged: an unresolvable principal simply matches no rows.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The in-memory test store uses numbers for user ids.
function dbUserId(req) {
  const id = req.user && req.user.id;
  if (db.isInMemory) return id ?? null;
  return typeof id === 'string' && UUID_RE.test(id) ? id : null;
}

// ── GET /api/notifications ────────────────────────────────────────────────────
// Get paginated notifications for the authenticated user
router.get('/', authMiddleware, async (req, res) => {
  const paging = pagination(req.query);
  if (!paging) return res.status(400).json({ error: 'page and limit must be positive whole numbers.' });
  const { page, limit } = paging;
  const { unread_only = 'false' } = req.query;
  const offset = (page - 1) * limit;
  const userId = dbUserId(req);

  try {
    if (db.isInMemory) {
      let notifications = (db.store.notifications || []).filter(n => n.user_id === userId);
      
      if (unread_only === 'true') {
        notifications = notifications.filter(n => !n.is_read);
      }
      
      notifications.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      
      const total = notifications.length;
      const paginated = notifications.slice(offset, offset + limit);
      
      return res.json({
        notifications: paginated,
        total,
        page,
        limit,
        total_pages: Math.ceil(total / limit),
      });
    }

    const unreadFilter = unread_only === 'true' ? 'AND is_read = FALSE' : '';

    // Non-UUID principal (prototype token) — no rows it is authorized to see.
    if (!userId) {
      return res.json({
        notifications: [], total: 0,
        page, limit, total_pages: 0,
      });
    }

    const result = await db.query(
      `SELECT id, user_id, report_id, notification_type, title, message, is_read, created_at, read_at
       FROM notifications
       WHERE user_id = $1 ${unreadFilter}
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    );

    const countResult = await db.query(
      `SELECT COUNT(*) FROM notifications WHERE user_id = $1 ${unreadFilter}`,
      [userId]
    );

    res.json({
      notifications: result.rows,
      total: parseInt(countResult.rows[0]?.count || 0),
      page,
      limit,
      total_pages: Math.ceil(parseInt(countResult.rows[0]?.count || 0) / limit),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch notifications.' });
  }
});

// ── GET /api/notifications/unread-count ───────────────────────────────────────
// Get unread notification count for the authenticated user
router.get('/unread-count', authMiddleware, async (req, res) => {
  const userId = dbUserId(req);

  try {
    let count = 0;

    if (db.isInMemory) {
      count = (db.store.notifications || []).filter(
        n => n.user_id === userId && !n.is_read
      ).length;
    } else if (userId) {
      const result = await db.query(
        'SELECT COUNT(*) FROM notifications WHERE user_id = $1 AND is_read = FALSE',
        [userId]
      );
      count = parseInt(result.rows[0]?.count || 0);
    }
    
    res.json({ count });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch unread count.' });
  }
});

module.exports = router;

// ── PATCH /api/notifications/:id/read ───────────────────────────────────────────
// Mark a single notification as read
router.patch('/:id/read', authMiddleware, async (req, res) => {
  const notificationId = req.params.id;
  const userId = dbUserId(req);
  if (!userId) return res.status(404).json({ error: 'Notification not found.' });

  try {
    if (db.isInMemory) {
      const notifications = db.store.notifications || [];
      const notification = notifications.find(n => n.id == notificationId);
      // Another person's notification looks the same as a missing one, as with PostgreSQL.
      if (!notification || notification.user_id !== userId) return res.status(404).json({ error: 'Notification not found.' });
      if (notification.is_read) return res.json({ notification }); // Already read
      notification.is_read = true;
      notification.read_at = new Date().toISOString();
      return res.json({ notification });
    }

    const result = await db.query(
      `UPDATE notifications SET is_read = TRUE, read_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING id, user_id, report_id, notification_type, title, message, is_read, created_at, read_at`,
      [notificationId, userId]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Notification not found.' });
    res.json({ notification: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to mark notification as read.' });
  }
});

// ── PATCH /api/notifications/read-all ───────────────────────────────────────────
// Mark all notifications as read for the authenticated user
router.patch('/read-all', authMiddleware, async (req, res) => {
  const userId = dbUserId(req);

  try {
    if (db.isInMemory || !userId) {
      const notifications = db.store.notifications || [];
      let updated = 0;
      notifications.forEach(n => {
        if (n.user_id === userId && !n.is_read) {
          n.is_read = true;
          n.read_at = new Date().toISOString();
          updated++;
        }
      });
      return res.json({ message: 'All notifications marked as read', updated });
    }

    const result = await db.query(
      `UPDATE notifications SET is_read = TRUE, read_at = NOW() WHERE user_id = $1 AND is_read = FALSE RETURNING id`,
      [userId]
    );
    res.json({ message: 'All notifications marked as read', updated: result.rows.length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to mark all notifications as read.' });
  }
});

module.exports = router;