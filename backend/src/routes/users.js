/**
 * CivicConnect: user management, for users.manage (senior officers).
 *
 *   GET  /api/users                  list and search accounts
 *   POST /api/users/:id/deactivate   sign the account out everywhere and block sign-in
 *   POST /api/users/:id/reactivate   allow sign-in again
 *
 * Nobody can change their own account or an administrator's here, so the last
 * administrator cannot be locked out. Each change is recorded in user_status_changes
 * (migration 015) in the same transaction.
 */

'use strict';

const express = require('express');
const db = require('../models/db');
const { authMiddleware, requirePermission } = require('../middleware/authMiddleware');
const { idParam, textError, pagination } = require('../middleware/validation');
const { TEXT_LIMITS } = require('../config/limits');

const router = express.Router();

router.param('id', idParam('user'));
router.use(authMiddleware, requirePermission('users.manage'));

const ROLES = ['citizen', 'government', 'admin'];
const STATUSES = ['active', 'inactive'];

router.get('/', async (req, res) => {
  const { search = '', role, status } = req.query;
  const paging = pagination(req.query);
  if (!paging) return res.status(400).json({ error: 'Invalid page or limit.' });
  if (typeof search !== 'string' || textError(search, 'search', TEXT_LIMITS.user_search)) {
    return res.status(400).json({ error: 'Invalid search.' });
  }
  if (role !== undefined && !ROLES.includes(role)) return res.status(400).json({ error: 'Unknown role.' });
  if (status !== undefined && !STATUSES.includes(status)) return res.status(400).json({ error: 'Unknown status.' });
  const term = search.trim().toLowerCase();
  const offset = (paging.page - 1) * paging.limit;

  try {
    if (db.isInMemory) {
      const users = db.store.users
        .filter((u) => (!term || `${u.full_name} ${u.email || ''}`.toLowerCase().includes(term))
          && (role === undefined || u.role === role)
          && (status === undefined || (u.is_active !== false) === (status === 'active')))
        .map((u) => ({
          id: u.id, full_name: u.full_name, email: u.email, role: u.role, is_active: u.is_active !== false,
          created_at: u.created_at, deactivated_at: u.deactivated_at || null,
          deactivated_by_name: db.store.users.find((a) => String(a.id) === String(u.deactivated_by))?.full_name ?? null,
        }));
      return res.json({ users: users.slice(offset, offset + paging.limit), total: users.length, ...paging });
    }
    const where = [];
    const values = [];
    const param = (value) => `$${values.push(value)}`;
    if (term) {
      // The user's own % and _ are matched literally.
      const like = param(`%${term.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(LOWER(u.full_name) LIKE ${like} OR LOWER(COALESCE(u.email, '')) LIKE ${like})`);
    }
    if (role !== undefined) where.push(`u.role = ${param(role)}`);
    if (status !== undefined) where.push(`u.is_active = ${param(status === 'active')}`);
    const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await db.query(`SELECT COUNT(*)::int AS total FROM users u ${filter}`, values);
    const result = await db.query(
      `SELECT u.id, u.full_name, u.email, u.role, u.is_active, u.created_at, u.deactivated_at,
              a.full_name AS deactivated_by_name
         FROM users u LEFT JOIN users a ON a.id = u.deactivated_by ${filter}
        ORDER BY u.created_at DESC, u.id LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, paging.limit, offset],
    );
    res.json({ users: result.rows, total: total.rows[0].total, ...paging });
  } catch (err) {
    console.error('[users list]', err.message);
    res.status(500).json({ error: 'Failed to fetch users.' });
  }
});

/** Why this account cannot be changed, or null. */
function refusal(target, actor, activate) {
  if (!target) return { status: 404, error: 'User not found.' };
  if (String(target.id) === String(actor.id)) return { status: 403, error: 'You cannot change your own account.' };
  if (target.role === 'admin') return { status: 403, error: 'Administrator accounts cannot be changed here.' };
  if ((target.is_active !== false) === activate) {
    return { status: 409, error: activate ? 'The account is already active.' : 'The account is already deactivated.' };
  }
  return null;
}

function setActive(activate) {
  const action = activate ? 'reactivate' : 'deactivate';
  return async (req, res) => {
    const { id } = req.params;
    try {
      let refused;
      if (db.isInMemory) {
        const target = db.store.users.find((u) => String(u.id) === id);
        refused = refusal(target, req.user, activate);
        if (!refused) {
          target.is_active = activate;
          target.deactivated_at = activate ? null : new Date().toISOString();
          target.deactivated_by = activate ? null : req.user.id;
          if (!activate) target.token_version = (target.token_version || 0) + 1;
          (db.store.user_status_changes ||= []).push({ user_id: target.id, changed_by: req.user.id, action });
        }
      } else {
        refused = await db.transaction(async (client) => {
          const found = await client.query('SELECT id, role, is_active FROM users WHERE id = $1 FOR UPDATE', [id]);
          const no = refusal(found.rows[0], req.user, activate);
          if (no) return no;
          // Deactivating raises token_version, so old sessions stay dead after a reactivation.
          await client.query(
            activate
              ? 'UPDATE users SET is_active = TRUE, deactivated_at = NULL, deactivated_by = NULL, updated_at = NOW() WHERE id = $1'
              : `UPDATE users SET is_active = FALSE, deactivated_at = NOW(), deactivated_by = $2,
                        token_version = token_version + 1, updated_at = NOW() WHERE id = $1`,
            activate ? [id] : [id, req.user.id],
          );
          await client.query('INSERT INTO user_status_changes (user_id, changed_by, action) VALUES ($1, $2, $3)',
            [id, req.user.id, action]);
          return null;
        });
      }
      if (refused) return res.status(refused.status).json({ error: refused.error });
      res.json({ message: activate ? 'Account reactivated.' : 'Account deactivated.' });
    } catch (err) {
      console.error(`[users ${action}]`, err.message);
      res.status(500).json({ error: `Failed to ${action} the account.` });
    }
  };
}

router.post('/:id/deactivate', setActive(false));
router.post('/:id/reactivate', setActive(true));

module.exports = router;
