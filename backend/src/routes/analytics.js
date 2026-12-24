/**
 * CivicConnect — Analytics Router
 *
 * Provides server-side aggregated analytics for the Government dashboard.
 * All routes require a valid session with the analytics.view permission.
 *
 * Supports dual-mode operation:
 *   • PostgreSQL  — uses GROUP BY / aggregate SQL queries (no full table scan on frontend)
 *   • In-memory   — computes aggregates directly from db.store arrays
 *
 * Endpoints
 * ─────────
 *   GET /api/analytics/summary          KPI block
 *   GET /api/analytics/by-category      counts grouped by category
 *   GET /api/analytics/by-status        counts grouped by status
 *   GET /api/analytics/by-priority      counts grouped by priority
 *   GET /api/analytics/by-department    counts grouped by assigned department
 *   GET /api/analytics/over-time        complaint counts over time (auto-granularity)
 *   GET /api/analytics/top-supported    most-upvoted complaints
 *   GET /api/analytics/feedback         avg rating, confirmation rate, distribution
 */

'use strict';

const express = require('express');
const db      = require('../models/db');
const { authMiddleware, requirePermission } = require('../middleware/authMiddleware');

const router = express.Router();

// ── Auth guard — analytics are for government users ────────────────────────
router.use(authMiddleware, requirePermission('analytics.view'));

// ── Constants ──────────────────────────────────────────────────────────────
const VALID_STATUSES    = ['SUBMITTED','UNDER_REVIEW','VERIFIED','ASSIGNED','IN_PROGRESS','RESOLVED','REJECTED'];
const VALID_CATEGORIES  = ['pothole','streetlight','water','sewage','garbage','other'];
const VALID_PRIORITIES  = ['CRITICAL','HIGH','MEDIUM','LOW'];
const VALID_GRANULARITIES = ['daily','weekly','monthly'];

// ── Shared helpers ─────────────────────────────────────────────────────────

function normalizeStatus(status) {
  if (!status) return 'SUBMITTED';
  const s = String(status).toUpperCase();
  return s === 'PENDING' ? 'SUBMITTED' : s;
}

/**
 * Auto-select time granularity from the data span.
 *   ≤ 14 days  → daily
 *   ≤ 90 days  → weekly
 *   > 90 days  → monthly
 */
function autoGranularity(reports) {
  if (!reports.length) return 'monthly';
  const times = reports
    .map(r => r.created_at ? new Date(r.created_at).getTime() : NaN)
    .filter(t => !Number.isNaN(t));
  if (!times.length) return 'monthly';
  const spanDays = (Math.max(...times) - Math.min(...times)) / 86_400_000;
  if (spanDays <= 14) return 'daily';
  if (spanDays <= 90) return 'weekly';
  return 'monthly';
}

/**
 * Format a date string into a bucket key for the chosen granularity.
 *   daily   → 'YYYY-MM-DD'
 *   weekly  → 'YYYY-MM-DD' (Monday of that week)
 *   monthly → 'YYYY-MM'
 */
function bucketDate(dateStr, granularity) {
  const d = new Date(dateStr);
  if (granularity === 'daily') {
    return d.toISOString().slice(0, 10);
  }
  if (granularity === 'weekly') {
    const day  = d.getUTCDay(); // 0=Sun … 6=Sat
    const diff = day === 0 ? -6 : 1 - day;  // shift to Monday
    const mon  = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diff));
    return mon.toISOString().slice(0, 10);
  }
  // monthly
  return d.toISOString().slice(0, 7);
}

// ── GET /api/analytics/summary ─────────────────────────────────────────────
/**
 * Returns the top-level KPI block needed by the admin dashboard header.
 *
 * Response shape:
 * {
 *   summary: {
 *     total:               number,   // all complaints
 *     active:              number,   // not RESOLVED and not REJECTED
 *     resolved:            number,
 *     rejected:            number,
 *     critical:            number,   // priority === 'CRITICAL'
 *     resolutionRate:      number,   // % resolved of total (0–100, 1 dp)
 *     avgResolutionHours:  number | null,  // null when no resolved complaints have resolved_at
 *     totalUpvotes:        number,
 *     supportedCount:      number,   // complaints with at least 1 upvote
 *     avgRating:           number | null,
 *     feedbackCount:       number,
 *   }
 * }
 */
router.get('/summary', async (req, res) => {
  try {

    // ── In-memory mode ──────────────────────────────────────────────────
    if (db.isInMemory) {
      const reports  = db.store.reports  || [];
      const feedback = db.store.feedback || [];

      const total    = reports.length;
      const resolved = reports.filter(r => normalizeStatus(r.status) === 'RESOLVED').length;
      const rejected = reports.filter(r => normalizeStatus(r.status) === 'REJECTED').length;
      const active   = total - resolved - rejected;
      const critical = reports.filter(r => (r.priority || 'MEDIUM').toUpperCase() === 'CRITICAL').length;
      const resolutionRate = total > 0
        ? parseFloat(((resolved / total) * 100).toFixed(1))
        : 0;

      // Average resolution time (hours) — only complaints with a resolved_at timestamp
      const withResTime = reports.filter(r =>
        normalizeStatus(r.status) === 'RESOLVED' && r.resolved_at && r.created_at
      );
      const avgResolutionHours = withResTime.length > 0
        ? parseFloat((
            withResTime.reduce((sum, r) => {
              return sum + (new Date(r.resolved_at) - new Date(r.created_at)) / 3_600_000;
            }, 0) / withResTime.length
          ).toFixed(1))
        : null;

      const totalUpvotes  = reports.reduce((s, r) => s + (r.upvotes || 0), 0);
      const supportedCount = reports.filter(r => (r.upvotes || 0) > 0).length;

      const feedbackCount = feedback.length;
      const avgRating     = feedbackCount > 0
        ? parseFloat((feedback.reduce((s, f) => s + (f.rating || 0), 0) / feedbackCount).toFixed(2))
        : null;

      return res.json({
        summary: {
          total, active, resolved, rejected, critical,
          resolutionRate, avgResolutionHours,
          totalUpvotes, supportedCount,
          avgRating, feedbackCount,
        }
      });
    }

    // ── PostgreSQL mode ─────────────────────────────────────────────────
    const [overallRes, resTimeRes, supportRes, feedbackRes] = await Promise.all([
      db.query(`
        SELECT
          COUNT(*)                                                          AS total,
          COUNT(*) FILTER (WHERE UPPER(status) = 'RESOLVED')               AS resolved,
          COUNT(*) FILTER (WHERE UPPER(status) = 'REJECTED')               AS rejected,
          COUNT(*) FILTER (
            WHERE UPPER(status) NOT IN ('RESOLVED','REJECTED')
          )                                                                 AS active,
          COUNT(*) FILTER (
            WHERE UPPER(COALESCE(priority,'MEDIUM')) = 'CRITICAL'
          )                                                                 AS critical
        FROM reports
      `),
      db.query(`
        SELECT
          AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 3600.0)
            FILTER (WHERE UPPER(status) = 'RESOLVED' AND resolved_at IS NOT NULL)
            AS avg_resolution_hours
        FROM reports
      `),
      db.query(`
        SELECT
          COALESCE(SUM(upvotes), 0)                       AS total_upvotes,
          COUNT(*) FILTER (WHERE upvotes > 0)             AS supported_count
        FROM reports
      `),
      db.query(`
        SELECT
          COUNT(*)          AS feedback_count,
          AVG(rating)       AS avg_rating
        FROM feedback
      `),
    ]);

    const row  = overallRes.rows[0]  || {};
    const rtRow = resTimeRes.rows[0] || {};
    const spRow = supportRes.rows[0] || {};
    const fbRow = feedbackRes.rows[0] || {};

    const total    = parseInt(row.total    || 0);
    const resolved = parseInt(row.resolved || 0);
    const rejected = parseInt(row.rejected || 0);
    const active   = parseInt(row.active   || 0);
    const critical = parseInt(row.critical || 0);
    const resolutionRate = total > 0
      ? parseFloat(((resolved / total) * 100).toFixed(1))
      : 0;
    const avgResolutionHours = rtRow.avg_resolution_hours != null
      ? parseFloat(parseFloat(rtRow.avg_resolution_hours).toFixed(1))
      : null;
    const totalUpvotes   = parseInt(spRow.total_upvotes  || 0);
    const supportedCount = parseInt(spRow.supported_count || 0);
    const feedbackCount  = parseInt(fbRow.feedback_count  || 0);
    const avgRating      = fbRow.avg_rating != null
      ? parseFloat(parseFloat(fbRow.avg_rating).toFixed(2))
      : null;

    res.json({
      summary: {
        total, active, resolved, rejected, critical,
        resolutionRate, avgResolutionHours,
        totalUpvotes, supportedCount,
        avgRating, feedbackCount,
      }
    });
  } catch (err) {
    console.error('[Analytics /summary]', err.message);
    res.status(500).json({ error: 'Failed to fetch analytics summary.' });
  }
});

// ── GET /api/analytics/by-category ─────────────────────────────────────────
/**
 * Response shape:
 * { byCategory: { pothole: N, streetlight: N, water: N, sewage: N, garbage: N, other: N } }
 */
router.get('/by-category', async (req, res) => {
  try {
    // Initialise all known categories to 0 so the response is predictable
    const byCategory = Object.fromEntries(VALID_CATEGORIES.map(c => [c, 0]));

    if (db.isInMemory) {
      for (const r of (db.store.reports || [])) {
        const cat = r.category || 'other';
        byCategory[cat] = (byCategory[cat] || 0) + 1;
      }
      return res.json({ byCategory });
    }

    const result = await db.query(`
      SELECT category, COUNT(*) AS count
      FROM reports
      GROUP BY category
    `);
    for (const row of result.rows) {
      byCategory[row.category] = parseInt(row.count);
    }
    res.json({ byCategory });
  } catch (err) {
    console.error('[Analytics /by-category]', err.message);
    res.status(500).json({ error: 'Failed to fetch category analytics.' });
  }
});

// ── GET /api/analytics/by-status ───────────────────────────────────────────
/**
 * Response shape:
 * {
 *   byStatus: {
 *     SUBMITTED: N, UNDER_REVIEW: N, VERIFIED: N, ASSIGNED: N,
 *     IN_PROGRESS: N, RESOLVED: N, REJECTED: N
 *   }
 * }
 */
router.get('/by-status', async (req, res) => {
  try {
    const byStatus = Object.fromEntries(VALID_STATUSES.map(s => [s, 0]));

    if (db.isInMemory) {
      for (const r of (db.store.reports || [])) {
        const s = normalizeStatus(r.status);
        if (s in byStatus) byStatus[s]++;
      }
      return res.json({ byStatus });
    }

    const result = await db.query(`
      SELECT UPPER(status) AS status, COUNT(*) AS count
      FROM reports
      GROUP BY UPPER(status)
    `);
    for (const row of result.rows) {
      const s = normalizeStatus(row.status);
      if (s in byStatus) byStatus[s] = parseInt(row.count);
    }
    res.json({ byStatus });
  } catch (err) {
    console.error('[Analytics /by-status]', err.message);
    res.status(500).json({ error: 'Failed to fetch status analytics.' });
  }
});

// ── GET /api/analytics/by-priority ─────────────────────────────────────────
/**
 * Response shape:
 * { byPriority: { CRITICAL: N, HIGH: N, MEDIUM: N, LOW: N } }
 */
router.get('/by-priority', async (req, res) => {
  try {
    const byPriority = Object.fromEntries(VALID_PRIORITIES.map(p => [p, 0]));

    if (db.isInMemory) {
      for (const r of (db.store.reports || [])) {
        const p = (r.priority || 'MEDIUM').toUpperCase();
        if (p in byPriority) byPriority[p]++;
      }
      return res.json({ byPriority });
    }

    const result = await db.query(`
      SELECT UPPER(COALESCE(priority, 'MEDIUM')) AS priority, COUNT(*) AS count
      FROM reports
      GROUP BY UPPER(COALESCE(priority, 'MEDIUM'))
    `);
    for (const row of result.rows) {
      const p = row.priority;
      if (p in byPriority) byPriority[p] = parseInt(row.count);
    }
    res.json({ byPriority });
  } catch (err) {
    console.error('[Analytics /by-priority]', err.message);
    res.status(500).json({ error: 'Failed to fetch priority analytics.' });
  }
});

// ── GET /api/analytics/by-department ───────────────────────────────────────
/**
 * Complaints with no department are grouped as 'Unassigned'.
 *
 * Response shape:
 * { byDepartment: [ { department: string, count: number }, ... ] }
 * Sorted descending by count.
 */
router.get('/by-department', async (req, res) => {
  try {
    if (db.isInMemory) {
      const map = {};
      for (const r of (db.store.reports || [])) {
        const dept = (r.department && r.department.trim()) ? r.department.trim() : 'Unassigned';
        map[dept] = (map[dept] || 0) + 1;
      }
      const byDepartment = Object.entries(map)
        .map(([department, count]) => ({ department, count }))
        .sort((a, b) => b.count - a.count);
      return res.json({ byDepartment });
    }

    const result = await db.query(`
      SELECT
        COALESCE(NULLIF(TRIM(department), ''), 'Unassigned') AS department,
        COUNT(*) AS count
      FROM reports
      GROUP BY COALESCE(NULLIF(TRIM(department), ''), 'Unassigned')
      ORDER BY count DESC
    `);
    const byDepartment = result.rows.map(r => ({
      department: r.department,
      count: parseInt(r.count),
    }));
    res.json({ byDepartment });
  } catch (err) {
    console.error('[Analytics /by-department]', err.message);
    res.status(500).json({ error: 'Failed to fetch department analytics.' });
  }
});

// ── GET /api/analytics/over-time ───────────────────────────────────────────
/**
 * Optional query param: ?granularity=daily|weekly|monthly
 * If omitted, auto-selected from the actual data span.
 *
 * Response shape:
 * {
 *   overTime: [ { date: 'YYYY-MM-DD' | 'YYYY-MM', count: number }, ... ],
 *   granularity: 'daily' | 'weekly' | 'monthly'
 * }
 */
router.get('/over-time', async (req, res) => {
  try {
    const requestedGran = req.query.granularity;

    if (db.isInMemory) {
      const reports = db.store.reports || [];
      const granularity = VALID_GRANULARITIES.includes(requestedGran)
        ? requestedGran
        : autoGranularity(reports);

      const map = {};
      for (const r of reports) {
        if (!r.created_at) continue;
        const key = bucketDate(r.created_at, granularity);
        map[key] = (map[key] || 0) + 1;
      }
      const overTime = Object.entries(map)
        .map(([date, count]) => ({ date, count }))
        .sort((a, b) => a.date.localeCompare(b.date));

      return res.json({ overTime, granularity });
    }

    // PostgreSQL — auto-detect span if granularity not specified
    let granularity = VALID_GRANULARITIES.includes(requestedGran) ? requestedGran : null;
    if (!granularity) {
      const spanRes = await db.query(`
        SELECT EXTRACT(EPOCH FROM (MAX(created_at) - MIN(created_at))) / 86400.0 AS span_days
        FROM reports
        WHERE created_at IS NOT NULL
      `);
      const spanDays = parseFloat(spanRes.rows[0]?.span_days || 0);
      if (spanDays <= 14)      granularity = 'daily';
      else if (spanDays <= 90) granularity = 'weekly';
      else                      granularity = 'monthly';
    }

    // Map granularity to the PostgreSQL DATE_TRUNC unit and display format
    const truncUnit   = granularity === 'daily'   ? 'day'
                      : granularity === 'weekly'  ? 'week'
                      :                            'month';
    const dateFmt     = granularity === 'monthly' ? 'YYYY-MM' : 'YYYY-MM-DD';

    const result = await db.query(`
      SELECT
        TO_CHAR(DATE_TRUNC($1, created_at), $2) AS date,
        COUNT(*) AS count
      FROM reports
      WHERE created_at IS NOT NULL
      GROUP BY DATE_TRUNC($1, created_at)
      ORDER BY DATE_TRUNC($1, created_at) ASC
    `, [truncUnit, dateFmt]);

    const overTime = result.rows.map(r => ({
      date:  r.date,
      count: parseInt(r.count),
    }));

    res.json({ overTime, granularity });
  } catch (err) {
    console.error('[Analytics /over-time]', err.message);
    res.status(500).json({ error: 'Failed to fetch time-series analytics.' });
  }
});

// ── GET /api/analytics/top-supported ───────────────────────────────────────
/**
 * Optional query param: ?limit=N  (default 10, max 50)
 *
 * Response shape:
 * {
 *   topSupported: [
 *     { id, title, category, status, priority, department, upvotes, ward_number, created_at },
 *     ...
 *   ]
 * }
 */
router.get('/top-supported', async (req, res) => {
  try {
    const rawLimit = parseInt(req.query.limit) || 10;
    const limit    = Math.min(Math.max(rawLimit, 1), 50);

    if (db.isInMemory) {
      const reports = db.store.reports || [];
      const topSupported = [...reports]
        .filter(r => (r.upvotes || 0) > 0)
        .sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0))
        .slice(0, limit)
        .map(r => ({
          id:          r.id,
          title:       r.title,
          category:    r.category,
          status:      normalizeStatus(r.status),
          priority:    (r.priority || 'MEDIUM').toUpperCase(),
          department:  r.department || null,
          upvotes:     r.upvotes || 0,
          ward_number: r.ward_number || null,
          created_at:  r.created_at,
        }));
      return res.json({ topSupported });
    }

    const result = await db.query(`
      SELECT id, title, category,
             UPPER(status)                           AS status,
             UPPER(COALESCE(priority, 'MEDIUM'))     AS priority,
             department,
             upvotes,
             ward_number,
             created_at
      FROM reports
      WHERE upvotes > 0
      ORDER BY upvotes DESC
      LIMIT $1
    `, [limit]);

    const topSupported = result.rows.map(r => ({
      ...r,
      status:  normalizeStatus(r.status),
      upvotes: parseInt(r.upvotes),
    }));
    res.json({ topSupported });
  } catch (err) {
    console.error('[Analytics /top-supported]', err.message);
    res.status(500).json({ error: 'Failed to fetch top-supported analytics.' });
  }
});

// ── GET /api/analytics/feedback ────────────────────────────────────────────
/**
 * Aggregated feedback statistics.
 *
 * Response shape:
 * {
 *   feedbackStats: {
 *     count:               number,
 *     avgRating:           number | null,    // null when count === 0
 *     confirmationRate:    number | null,    // % that confirmed resolution
 *     ratingDistribution:  { 1: N, 2: N, 3: N, 4: N, 5: N }
 *   }
 * }
 */
router.get('/feedback', async (req, res) => {
  const EMPTY = {
    feedbackStats: {
      count: 0,
      avgRating: null,
      confirmationRate: null,
      ratingDistribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    }
  };

  try {
    if (db.isInMemory) {
      const feedback = db.store.feedback || [];
      if (feedback.length === 0) return res.json(EMPTY);

      const count     = feedback.length;
      const avgRating = parseFloat(
        (feedback.reduce((s, f) => s + (f.rating || 0), 0) / count).toFixed(2)
      );
      const confirmed        = feedback.filter(f => f.resolved_confirmation === true).length;
      const confirmationRate = parseFloat(((confirmed / count) * 100).toFixed(1));

      const ratingDistribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
      for (const f of feedback) {
        const r = parseInt(f.rating);
        if (r >= 1 && r <= 5) ratingDistribution[r]++;
      }

      return res.json({ feedbackStats: { count, avgRating, confirmationRate, ratingDistribution } });
    }

    // PostgreSQL
    const [statsRes, distRes] = await Promise.all([
      db.query(`
        SELECT
          COUNT(*)                                                  AS count,
          AVG(rating)                                               AS avg_rating,
          COUNT(*) FILTER (WHERE resolved_confirmation = TRUE)     AS confirmed_count
        FROM feedback
      `),
      db.query(`
        SELECT rating, COUNT(*) AS count
        FROM feedback
        GROUP BY rating
        ORDER BY rating ASC
      `),
    ]);

    const row   = statsRes.rows[0] || {};
    const count = parseInt(row.count || 0);
    if (count === 0) return res.json(EMPTY);

    const avgRating = parseFloat(parseFloat(row.avg_rating).toFixed(2));
    const confirmedCount   = parseInt(row.confirmed_count || 0);
    const confirmationRate = parseFloat(((confirmedCount / count) * 100).toFixed(1));

    const ratingDistribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const distRow of distRes.rows) {
      const r = parseInt(distRow.rating);
      if (r >= 1 && r <= 5) ratingDistribution[r] = parseInt(distRow.count);
    }

    res.json({ feedbackStats: { count, avgRating, confirmationRate, ratingDistribution } });
  } catch (err) {
    console.error('[Analytics /feedback]', err.message);
    res.status(500).json({ error: 'Failed to fetch feedback analytics.' });
  }
});

// ── GET /api/analytics/all ──────────────────────────────────────────────────
/**
 * High-performance combined endpoint returning all analytics datasets in one call.
 *
 * Optional filter query params:
 *   ?granularity=daily|weekly|monthly
 *   ?category=pothole|streetlight|water|sewage|garbage|other
 *   ?department=Roads+%26+Infrastructure   (URL-encoded dept name, or "Unassigned")
 *   ?priority=CRITICAL|HIGH|MEDIUM|LOW
 *   ?status=SUBMITTED|UNDER_REVIEW|VERIFIED|ASSIGNED|IN_PROGRESS|RESOLVED|REJECTED
 *   ?start_date=YYYY-MM-DD
 *   ?end_date=YYYY-MM-DD
 *
 * Response: { summary, byCategory, byStatus, byPriority, byDepartment, overTime, granularity, filters }
 */
router.get('/all', async (req, res) => {
  try {
    const requestedGran = req.query.granularity;

    // ── Parse & validate filters ─────────────────────────────────────────────
    const filterCategory   = req.query.category   ? String(req.query.category)                 : null;
    const filterDepartment = req.query.department  ? String(req.query.department)               : null;
    const filterPriority   = req.query.priority    ? String(req.query.priority).toUpperCase()   : null;
    const filterStatus     = req.query.status      ? String(req.query.status).toUpperCase()     : null;
    const filterStartDate  = req.query.start_date  ? String(req.query.start_date)               : null;
    const filterEndDate    = req.query.end_date    ? String(req.query.end_date)                 : null;

    const validCategory   = filterCategory   && VALID_CATEGORIES.includes(filterCategory)   ? filterCategory   : null;
    const validPriority   = filterPriority   && VALID_PRIORITIES.includes(filterPriority)   ? filterPriority   : null;
    const validStatus     = filterStatus     && VALID_STATUSES.includes(filterStatus)       ? filterStatus     : null;
    const validDepartment = filterDepartment || null;
    const validStartDate  = filterStartDate  && /^\d{4}-\d{2}-\d{2}$/.test(filterStartDate) ? filterStartDate : null;
    const validEndDate    = filterEndDate    && /^\d{4}-\d{2}-\d{2}$/.test(filterEndDate)   ? filterEndDate   : null;

    const appliedFilters = {
      category:   validCategory,
      department: validDepartment,
      priority:   validPriority,
      status:     validStatus,
      start_date: validStartDate,
      end_date:   validEndDate,
    };

    // ── IN-MEMORY mode ───────────────────────────────────────────────────────
    if (db.isInMemory) {
      const allReports = db.store.reports  || [];
      const feedback   = db.store.feedback || [];

      // Apply all filters
      const reports = allReports.filter(r => {
        if (validCategory && (r.category || 'other') !== validCategory) return false;
        if (validPriority && (r.priority || 'MEDIUM').toUpperCase() !== validPriority) return false;
        if (validStatus   && normalizeStatus(r.status) !== validStatus) return false;
        if (validDepartment) {
          const dept = (r.department && r.department.trim()) ? r.department.trim() : 'Unassigned';
          if (dept !== validDepartment) return false;
        }
        if (validStartDate && r.created_at) {
          if (new Date(r.created_at) < new Date(validStartDate + 'T00:00:00.000Z')) return false;
        }
        if (validEndDate && r.created_at) {
          if (new Date(r.created_at) > new Date(validEndDate + 'T23:59:59.999Z')) return false;
        }
        return true;
      });

      const total    = reports.length;
      const resolved = reports.filter(r => normalizeStatus(r.status) === 'RESOLVED').length;
      const rejected = reports.filter(r => normalizeStatus(r.status) === 'REJECTED').length;
      const active   = total - resolved - rejected;
      const critical = reports.filter(r => (r.priority || 'MEDIUM').toUpperCase() === 'CRITICAL').length;
      const resolutionRate = total > 0 ? parseFloat(((resolved / total) * 100).toFixed(1)) : 0;

      const withResTime = reports.filter(r =>
        normalizeStatus(r.status) === 'RESOLVED' && r.resolved_at && r.created_at
      );
      const avgResolutionHours = withResTime.length > 0
        ? parseFloat((
            withResTime.reduce((sum, r) => sum + (new Date(r.resolved_at) - new Date(r.created_at)) / 3_600_000, 0) / withResTime.length
          ).toFixed(1))
        : null;

      const totalUpvotes   = reports.reduce((s, r) => s + (r.upvotes || 0), 0);
      const supportedCount = reports.filter(r => (r.upvotes || 0) > 0).length;
      const feedbackCount  = feedback.length;
      const avgRating      = feedbackCount > 0
        ? parseFloat((feedback.reduce((s, f) => s + (f.rating || 0), 0) / feedbackCount).toFixed(2))
        : null;

      const summary = {
        total, active, resolved, rejected, critical,
        resolutionRate, avgResolutionHours,
        totalUpvotes, supportedCount,
        avgRating, feedbackCount,
      };

      const byCategory = Object.fromEntries(VALID_CATEGORIES.map(c => [c, 0]));
      for (const r of reports) {
        const cat = r.category || 'other';
        byCategory[cat] = (byCategory[cat] || 0) + 1;
      }

      const byStatus = Object.fromEntries(VALID_STATUSES.map(s => [s, 0]));
      for (const r of reports) {
        const s = normalizeStatus(r.status);
        if (s in byStatus) byStatus[s]++;
      }

      const byPriority = Object.fromEntries(VALID_PRIORITIES.map(p => [p, 0]));
      for (const r of reports) {
        const p = (r.priority || 'MEDIUM').toUpperCase();
        if (p in byPriority) byPriority[p]++;
      }

      const deptMap = {};
      for (const r of reports) {
        const dept = (r.department && r.department.trim()) ? r.department.trim() : 'Unassigned';
        deptMap[dept] = (deptMap[dept] || 0) + 1;
      }
      const byDepartment = Object.entries(deptMap)
        .map(([department, count]) => ({ department, count }))
        .sort((a, b) => b.count - a.count);

      const granularity = VALID_GRANULARITIES.includes(requestedGran)
        ? requestedGran
        : autoGranularity(reports);

      const timeMap = {};
      for (const r of reports) {
        if (!r.created_at) continue;
        const key = bucketDate(r.created_at, granularity);
        timeMap[key] = (timeMap[key] || 0) + 1;
      }
      const overTime = Object.entries(timeMap)
        .map(([date, count]) => ({ date, count }))
        .sort((a, b) => a.date.localeCompare(b.date));

      return res.json({
        summary, byCategory, byStatus, byPriority, byDepartment, overTime, granularity,
        filters: appliedFilters,
      });
    }

    // ── PostgreSQL mode ──────────────────────────────────────────────────────
    const whereClauses = [];
    const whereParams  = [];
    let   paramIdx     = 1;

    if (validCategory) {
      whereClauses.push(`category = $${paramIdx++}`);
      whereParams.push(validCategory);
    }
    if (validPriority) {
      whereClauses.push(`UPPER(COALESCE(priority,'MEDIUM')) = $${paramIdx++}`);
      whereParams.push(validPriority);
    }
    if (validStatus) {
      whereClauses.push(`UPPER(status) = $${paramIdx++}`);
      whereParams.push(validStatus);
    }
    if (validDepartment) {
      if (validDepartment === 'Unassigned') {
        whereClauses.push(`(department IS NULL OR TRIM(department) = '')`);
      } else {
        whereClauses.push(`TRIM(department) = $${paramIdx++}`);
        whereParams.push(validDepartment);
      }
    }
    if (validStartDate) {
      whereClauses.push(`created_at >= $${paramIdx++}::date`);
      whereParams.push(validStartDate);
    }
    if (validEndDate) {
      whereClauses.push(`created_at < ($${paramIdx++}::date + INTERVAL '1 day')`);
      whereParams.push(validEndDate);
    }

    const whereSQL = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    const [overallRes, resTimeRes, supportRes, feedbackRes, notResRes, catRes, statusRes, priorityRes, deptRes] = await Promise.all([
      db.query(`
        SELECT
          COUNT(*)                                                          AS total,
          COUNT(*) FILTER (WHERE UPPER(status) = 'RESOLVED')               AS resolved,
          COUNT(*) FILTER (WHERE UPPER(status) = 'REJECTED')               AS rejected,
          COUNT(*) FILTER (WHERE UPPER(status) NOT IN ('RESOLVED','REJECTED')) AS active,
          COUNT(*) FILTER (WHERE UPPER(COALESCE(priority,'MEDIUM')) = 'CRITICAL') AS critical
        FROM reports ${whereSQL}
      `, whereParams),
      db.query(`
        SELECT AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 3600.0)
          FILTER (WHERE UPPER(status) = 'RESOLVED' AND resolved_at IS NOT NULL)
          AS avg_resolution_hours
        FROM reports ${whereSQL}
      `, whereParams),
      db.query(`
        SELECT COALESCE(SUM(upvotes), 0) AS total_upvotes,
               COUNT(*) FILTER (WHERE upvotes > 0) AS supported_count
        FROM reports ${whereSQL}
      `, whereParams),
      db.query(`SELECT COUNT(*) AS feedback_count, AVG(rating) AS avg_rating FROM feedback`),
      db.query(`SELECT COUNT(*) AS not_resolved_count FROM feedback WHERE resolved_confirmation = FALSE`),
      db.query(`SELECT category, COUNT(*) AS count FROM reports ${whereSQL} GROUP BY category`, whereParams),
      db.query(`SELECT UPPER(status) AS status, COUNT(*) AS count FROM reports ${whereSQL} GROUP BY UPPER(status)`, whereParams),
      db.query(`SELECT UPPER(COALESCE(priority, 'MEDIUM')) AS priority, COUNT(*) AS count FROM reports ${whereSQL} GROUP BY UPPER(COALESCE(priority, 'MEDIUM'))`, whereParams),
      db.query(`
        SELECT COALESCE(NULLIF(TRIM(department), ''), 'Unassigned') AS department, COUNT(*) AS count
        FROM reports ${whereSQL}
        GROUP BY COALESCE(NULLIF(TRIM(department), ''), 'Unassigned')
        ORDER BY count DESC
      `, whereParams),
    ]);

    const row       = overallRes.rows[0]  || {};
    const rtRow     = resTimeRes.rows[0]  || {};
    const spRow     = supportRes.rows[0]  || {};
    const fbRow     = feedbackRes.rows[0] || {};
    const notResRow = notResRes.rows[0]   || {};

    const total    = parseInt(row.total    || 0);
    const resolved = parseInt(row.resolved || 0);
    const rejected = parseInt(row.rejected || 0);
    const active   = parseInt(row.active   || 0);
    const critical = parseInt(row.critical || 0);
    const resolutionRate = total > 0 ? parseFloat(((resolved / total) * 100).toFixed(1)) : 0;
    const avgResolutionHours = rtRow.avg_resolution_hours != null
      ? parseFloat(parseFloat(rtRow.avg_resolution_hours).toFixed(1)) : null;
    const totalUpvotes   = parseInt(spRow.total_upvotes   || 0);
    const supportedCount = parseInt(spRow.supported_count || 0);
    const feedbackCount  = parseInt(fbRow.feedback_count  || 0);
    const avgRating      = fbRow.avg_rating != null ? parseFloat(parseFloat(fbRow.avg_rating).toFixed(2)) : null;
    const notResolvedCount = parseInt(notResRow.not_resolved_count || 0);

    const summary = {
      total, active, resolved, rejected, critical,
      resolutionRate, avgResolutionHours,
      totalUpvotes, supportedCount, avgRating, feedbackCount,
      notResolvedCount,
    };

    const byCategory = Object.fromEntries(VALID_CATEGORIES.map(c => [c, 0]));
    for (const r of catRes.rows) byCategory[r.category] = parseInt(r.count);

    const byStatus = Object.fromEntries(VALID_STATUSES.map(s => [s, 0]));
    for (const r of statusRes.rows) {
      const s = normalizeStatus(r.status);
      if (s in byStatus) byStatus[s] = parseInt(r.count);
    }

    const byPriority = Object.fromEntries(VALID_PRIORITIES.map(p => [p, 0]));
    for (const r of priorityRes.rows) {
      if (r.priority in byPriority) byPriority[r.priority] = parseInt(r.count);
    }

    const byDepartment = deptRes.rows.map(r => ({ department: r.department, count: parseInt(r.count) }));

    let granularity = VALID_GRANULARITIES.includes(requestedGran) ? requestedGran : null;
    if (!granularity) {
      const spanWhere = whereSQL ? `${whereSQL} AND created_at IS NOT NULL` : 'WHERE created_at IS NOT NULL';
      const spanRes = await db.query(
        `SELECT EXTRACT(EPOCH FROM (MAX(created_at) - MIN(created_at))) / 86400.0 AS span_days FROM reports ${spanWhere}`,
        whereParams
      );
      const spanDays = parseFloat(spanRes.rows[0]?.span_days || 0);
      if (spanDays <= 14) granularity = 'daily';
      else if (spanDays <= 90) granularity = 'weekly';
      else granularity = 'monthly';
    }

    const truncUnit = granularity === 'daily' ? 'day' : granularity === 'weekly' ? 'week' : 'month';
    const dateFmt   = granularity === 'monthly' ? 'YYYY-MM' : 'YYYY-MM-DD';
    const n = whereParams.length;
    const timeWhere = whereSQL ? `${whereSQL} AND created_at IS NOT NULL` : 'WHERE created_at IS NOT NULL';

    const timeRes = await db.query(`
      SELECT TO_CHAR(DATE_TRUNC($${n+1}, created_at), $${n+2}) AS date, COUNT(*) AS count
      FROM reports ${timeWhere}
      GROUP BY DATE_TRUNC($${n+1}, created_at)
      ORDER BY DATE_TRUNC($${n+1}, created_at) ASC
    `, [...whereParams, truncUnit, dateFmt]);

    const overTime = timeRes.rows.map(r => ({ date: r.date, count: parseInt(r.count) }));

    res.json({
      summary, byCategory, byStatus, byPriority, byDepartment, overTime, granularity,
      filters: appliedFilters,
    });
  } catch (err) {
    console.error('[Analytics /all]', err.message);
    res.status(500).json({ error: 'Failed to fetch combined analytics.' });
  }
});

module.exports = router;
