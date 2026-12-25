/**
 * CivicConnect: citizen feedback on resolved complaints (table from migration 007).
 *
 *   GET  /api/feedback                  officers with feedback.review; filter and page
 *   GET  /api/feedback/mine/:reportId   the citizen's own feedback on their complaint
 *   POST /api/feedback/:reportId        a citizen's one feedback on their resolved complaint
 */

'use strict';

const express = require('express');
const db = require('../models/db');
const { authMiddleware, requirePermission, requireEmailVerified } = require('../middleware/authMiddleware');
const { feedbackLimiter } = require('../middleware/rateLimits');
const { TEXT_LIMITS } = require('../config/limits');
const { idParam, textError, wholeNumber, pagination } = require('../middleware/validation');

const router = express.Router();

router.param('reportId', idParam('report'));

const CATEGORIES = ['pothole', 'streetlight', 'water', 'sewage', 'garbage', 'other'];
const COLUMNS = 'id, report_id, rating, comment, resolved_confirmation, created_at';

const memoryFeedback = () => (db.store.feedback ||= []);
const sameId = (a, b) => String(a) === String(b);

/** The complaint, only when this user reported it; anyone else gets the same "not found". */
async function ownReport(reportId, user) {
  const report = db.isInMemory
    ? db.store.reports.find((r) => sameId(r.id, reportId))
    : (await db.query('SELECT user_id, status FROM reports WHERE id = $1', [reportId])).rows[0];
  return report && sameId(report.user_id, user.id) ? report : null;
}

function citizenOnly(req, res, next) {
  if (req.user.role !== 'citizen') return res.status(403).json({ error: 'Only citizens can give feedback.' });
  next();
}

router.get('/', authMiddleware, requirePermission('feedback.review'), async (req, res) => {
  const { rating, resolved, category } = req.query;
  const paging = pagination(req.query);
  if (!paging) return res.status(400).json({ error: 'Invalid page or limit.' });
  const wantedRating = rating === undefined ? null : wholeNumber(rating);
  if (rating !== undefined && !(wantedRating >= 1 && wantedRating <= 5)) {
    return res.status(400).json({ error: 'rating must be 1 to 5.' });
  }
  if (resolved !== undefined && resolved !== 'true' && resolved !== 'false') {
    return res.status(400).json({ error: 'resolved must be true or false.' });
  }
  if (category !== undefined && !CATEGORIES.includes(category)) {
    return res.status(400).json({ error: 'Unknown category.' });
  }
  const offset = (paging.page - 1) * paging.limit;

  try {
    if (db.isInMemory) {
      const rows = memoryFeedback()
        .map((f) => {
          const report = db.store.reports.find((r) => sameId(r.id, f.report_id)) || {};
          const user = db.store.users.find((u) => sameId(u.id, f.user_id)) || {};
          return {
            id: f.id, report_id: f.report_id, rating: f.rating, comment: f.comment,
            resolved_confirmation: f.resolved_confirmation, created_at: f.created_at,
            report_title: report.title, category: report.category, citizen_name: user.full_name,
          };
        })
        .filter((f) => (wantedRating === null || f.rating === wantedRating)
          && (resolved === undefined || f.resolved_confirmation === (resolved === 'true'))
          && (category === undefined || f.category === category))
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      return res.json({ feedback: rows.slice(offset, offset + paging.limit), total: rows.length, ...paging });
    }

    const where = [];
    const values = [];
    const add = (sql, value) => { values.push(value); where.push(`${sql} $${values.length}`); };
    if (wantedRating !== null) add('f.rating =', wantedRating);
    if (resolved !== undefined) add('f.resolved_confirmation =', resolved === 'true');
    if (category !== undefined) add('r.category =', category);
    const from = `FROM feedback f JOIN reports r ON r.id = f.report_id JOIN users u ON u.id = f.user_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    const total = await db.query(`SELECT COUNT(*)::int AS total ${from}`, values);
    const result = await db.query(
      `SELECT f.id, f.report_id, f.rating, f.comment, f.resolved_confirmation, f.created_at,
              r.title AS report_title, r.category, u.full_name AS citizen_name
       ${from} ORDER BY f.created_at DESC, f.id LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, paging.limit, offset],
    );
    res.json({ feedback: result.rows, total: total.rows[0].total, ...paging });
  } catch (err) {
    console.error('[feedback list]', err.message);
    res.status(500).json({ error: 'Failed to fetch feedback.' });
  }
});

router.get('/mine/:reportId', authMiddleware, citizenOnly, async (req, res) => {
  const { reportId } = req.params;
  try {
    if (!(await ownReport(reportId, req.user))) return res.status(404).json({ error: 'Report not found.' });
    const found = db.isInMemory
      ? memoryFeedback().find((f) => sameId(f.report_id, reportId) && sameId(f.user_id, req.user.id))
      : (await db.query(`SELECT ${COLUMNS} FROM feedback WHERE report_id = $1 AND user_id = $2`,
        [reportId, req.user.id])).rows[0];
    res.json({ feedback: found || null });
  } catch (err) {
    console.error('[feedback mine]', err.message);
    res.status(500).json({ error: 'Failed to fetch feedback.' });
  }
});

router.post('/:reportId', authMiddleware, citizenOnly, requireEmailVerified, feedbackLimiter, async (req, res) => {
  const { reportId } = req.params;
  const { rating, comment, resolved_confirmation: resolved } = req.body ?? {};
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ error: 'rating must be a whole number from 1 to 5.' });
  }
  if (typeof resolved !== 'boolean') {
    return res.status(400).json({ error: 'resolved_confirmation must be true or false.' });
  }
  const commentError = textError(comment, 'comment', TEXT_LIMITS.feedback);
  if (commentError) return res.status(400).json({ error: commentError });
  const text = comment?.trim() || null;

  try {
    const report = await ownReport(reportId, req.user);
    if (!report) return res.status(404).json({ error: 'Report not found.' });
    if (String(report.status).toUpperCase() !== 'RESOLVED') {
      return res.status(409).json({ error: 'Feedback can be given once the complaint is resolved.', code: 'NOT_RESOLVED' });
    }
    const already = () => res.status(409).json({ error: 'You have already given feedback on this complaint.', code: 'ALREADY_SENT' });

    if (db.isInMemory) {
      if (memoryFeedback().some((f) => sameId(f.report_id, reportId) && sameId(f.user_id, req.user.id))) return already();
      const row = {
        id: db.store.nextId++, report_id: Number(reportId), user_id: req.user.id,
        rating, comment: text, resolved_confirmation: resolved, created_at: new Date().toISOString(),
      };
      memoryFeedback().push(row);
      const { user_id, ...feedback } = row;
      return res.status(201).json({ feedback });
    }
    // UNIQUE(report_id, user_id) decides, so two requests at once cannot both be stored.
    const result = await db.query(
      `INSERT INTO feedback (report_id, user_id, rating, comment, resolved_confirmation)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (report_id, user_id) DO NOTHING RETURNING ${COLUMNS}`,
      [reportId, req.user.id, rating, text, resolved],
    );
    if (!result.rows[0]) return already();
    res.status(201).json({ feedback: result.rows[0] });
  } catch (err) {
    console.error('[feedback send]', err.message);
    res.status(500).json({ error: 'Failed to save feedback.' });
  }
});

module.exports = router;
