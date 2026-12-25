const express = require('express');
const db = require('../models/db');
const { authMiddleware, optionalAuth, requirePermission, requireEmailVerified } = require('../middleware/authMiddleware');
const { hasPermission } = require('../middleware/permissions');
const {
  PROVISIONAL_NOTE,
  CATEGORY_DEPARTMENTS,
  DEPARTMENTS,
  suggestDepartment,
  isValidDepartment,
} = require('../config/departments');
const { validateImage } = require('../services/imageValidation');
const { cleanStoredImage } = require('../services/imageSanitizer');
const { TEXT_LIMITS, MAX_NEARBY_RADIUS_M, DUPLICATES } = require('../config/limits');
const { rankDuplicates, metresBetween } = require('../services/duplicates');
const { complaintLimiter, commentLimiter, supportLimiter, duplicateCheckLimiter } = require('../middleware/rateLimits');
const { idParam, textError, firstError, wholeNumber, pagination, staffTextLimits } = require('../middleware/validation');

const router = express.Router();

const PUBLIC_COORDINATE_DECIMALS = 3;
const roundCoordinate = (value) => Number(Number(value).toFixed(PUBLIC_COORDINATE_DECIMALS));

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(value) {
  if (typeof value !== 'string') return false;
  return UUID_REGEX.test(value);
}

// Every :id must be a real id; anything else gets a 400 before it can reach the database.
router.param('id', idParam('report'));

// ── Complaint visibility ─────────────────────────────────────────────────────
// A complaint becomes public once it passes verification. Until then only its
// reporter and government users can see it. Identity details are never public.
const PUBLIC_STATUSES = ['VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED'];

function isStaff(user) {
  return hasPermission(user, 'complaints.manage');
}

function isOwner(report, user) {
  return Boolean(user) && String(report.user_id) === String(user.id);
}

function canViewReport(report, user) {
  return PUBLIC_STATUSES.includes(normalizeStatus(report.status)) || isStaff(user) || isOwner(report, user);
}

function toVisibleReport(report, user) {
  if (isStaff(user)) return report;
  const { user_id, reporter_name, assigned_to, resolved_by, ...publicFields } = report;
  return isOwner(report, user) ? { ...publicFields, assigned_to } : publicFields;
}

// Signed-out visitors see only an approximate place: coordinates rounded to 3 decimals
// (about 110 m), no address text, and not the raw `location` column that `SELECT r.*`
// would otherwise carry (it holds the exact point). Signed-in users keep exact values.
// None of the list filters (status, category, ward, priority, sort) take a place, so
// they cannot be used to narrow down a location.
function withApproximateLocation(report, user) {
  if (user) return report;
  const { address_text, location, ...rest } = report;
  const rounded = { ...rest, location_approximate: true };
  if (rest.lat !== undefined && rest.lat !== null) rounded.lat = roundCoordinate(rest.lat);
  if (rest.lng !== undefined && rest.lng !== null) rounded.lng = roundCoordinate(rest.lng);
  return rounded;
}

function toVisibleHistory(entry, report, user) {
  if (isStaff(user)) return entry;
  const { id, report_id, old_status, new_status, changed_at } = entry;
  const publicEntry = { id, report_id, old_status, new_status, changed_at };
  if (!isOwner(report, user)) return publicEntry;
  const changed_by_role = entry.changed_by_role === 'citizen' ? 'citizen' : 'government';
  return { ...publicEntry, remark: entry.remark || null, changed_by_role };
}

// Uploaded images can be megabytes of text, so lists say that a photo exists and
// leave the image itself to the detail route.
const LIST_IMAGE_COLUMNS = `
  CASE WHEN photo_url LIKE 'data:%' THEN NULL ELSE photo_url END AS photo_url,
  CASE WHEN after_photo_url LIKE 'data:%' THEN NULL ELSE after_photo_url END AS after_photo_url,
  photo_url IS NOT NULL AS has_photo,
  after_photo_url IS NOT NULL AS has_after_photo`;

function withoutInlineImages(report) {
  const inline = (value) => (String(value || '').startsWith('data:') ? null : value);
  return {
    ...report,
    photo_url: inline(report.photo_url),
    after_photo_url: inline(report.after_photo_url),
    has_photo: Boolean(report.photo_url),
    has_after_photo: Boolean(report.after_photo_url),
  };
}

// Photos stored before metadata stripping existed may still carry GPS data. Whatever the
// detail route returns is cleaned on the way out; a stored upload that is not a well-formed
// image is withheld. (Stored rows themselves are not changed here.)
function withCleanPhotos(report) {
  return {
    ...report,
    photo_url: cleanStoredImage(report.photo_url),
    after_photo_url: cleanStoredImage(report.after_photo_url),
  };
}

async function findReportForAccess(id) {
  if (db.isInMemory) {
    return db.store.reports.find(r => r.id == id) || null;
  }
  const result = await db.query('SELECT id, user_id, status FROM reports WHERE id = $1', [id]);
  return result.rows[0] || null;
}

// ── GET /api/reports ─────────────────────────────────────────────────────────
// Forum view: `include_mine=1` lists every complaint in a public status plus the signed-in
// user's own complaints at any status (government accounts get no extra reach here), and
// `mine=1` lists only the user's own. Other people's unreviewed or rejected complaints are
// never included. Each row says whether it is the caller's own (`is_mine`) and how many
// comments it has (`comment_count`).
const flagOn = (value) => value === '1' || value === 'true';

router.get('/', optionalAuth, async (req, res) => {
  const { status, category, ward, priority, sort } = req.query;
  const wantsMine = flagOn(req.query.mine);
  const includeMine = wantsMine || flagOn(req.query.include_mine);
  if (includeMine && !req.user) return res.status(401).json({ error: 'Sign in to see your own complaints.' });
  const paging = pagination(req.query);
  if (!paging) return res.status(400).json({ error: 'page and limit must be whole numbers; a limit above 100 is capped at 100.' });
  const { page, limit } = paging;
  if ([status, category, priority, sort].some((v) => v !== undefined && typeof v !== 'string')
    || (ward !== undefined && wholeNumber(String(ward)) === null)) {
    return res.status(400).json({ error: 'Invalid filter.' });
  }

  try {
    if (db.isInMemory) {
      let reports = [...db.store.reports];
      if (wantsMine) {
        reports = reports.filter(r => isOwner(r, req.user));
      } else if (includeMine) {
        reports = reports.filter(r => PUBLIC_STATUSES.includes(normalizeStatus(r.status)) || isOwner(r, req.user));
      } else if (!isStaff(req.user)) {
        reports = reports.filter(r => PUBLIC_STATUSES.includes(normalizeStatus(r.status)));
      }
      if (status) {
        const normStatus = normalizeStatus(status);
        reports = reports.filter(r => normalizeStatus(r.status) === normStatus);
      }
      if (category) reports = reports.filter(r => r.category === category);
      if (ward)     reports = reports.filter(r => r.ward_number === parseInt(ward));
      if (priority) {
        const pUpper = priority.toUpperCase();
        reports = reports.filter(r => (r.priority || 'MEDIUM').toUpperCase() === pUpper);
      }

      if (sort === 'priority') {
        reports.sort((a, b) => {
          const orderA = PRIORITY_ORDER[(a.priority || 'MEDIUM').toUpperCase()] || 3;
          const orderB = PRIORITY_ORDER[(b.priority || 'MEDIUM').toUpperCase()] || 3;
          if (orderA !== orderB) return orderA - orderB;
          return new Date(b.created_at) - new Date(a.created_at);
        });
      } else {
        reports.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
      }

      const offset = (parseInt(page) - 1) * parseInt(limit);
      const pageOfReports = reports.slice(offset, offset + parseInt(limit)).map(r => ({
        ...withoutInlineImages(withApproximateLocation(toVisibleReport(r, req.user), req.user)),
        is_mine: isOwner(r, req.user),
        comment_count: (db.store.report_comments || []).filter(c => c.report_id == r.id).length,
      }));
      return res.json({ reports: pageOfReports, total: reports.length, page: parseInt(page), limit: parseInt(limit) });
    }

    const offset = (parseInt(page) - 1) * parseInt(limit);
    const conditions = [];
    const values = [];
    let i = 1;
    if (wantsMine) {
      conditions.push(`user_id = $${i++}`);
      values.push(req.user.id);
    } else if (includeMine) {
      conditions.push(`(status = ANY($${i}::varchar[]) OR user_id = $${i + 1})`);
      values.push(PUBLIC_STATUSES, req.user.id);
      i += 2;
    } else if (!isStaff(req.user)) {
      conditions.push(`status = ANY($${i}::varchar[])`);
      values.push(PUBLIC_STATUSES);
      i++;
    }
    if (status)   {
      const normStatus = normalizeStatus(status);
      conditions.push(`(status = $${i} OR UPPER(status) = $${i})`);
      values.push(normStatus);
      i++;
    }
    if (category) { conditions.push(`category = $${i++}`);    values.push(category); }
    if (ward)     { conditions.push(`ward_number = $${i++}`); values.push(parseInt(ward)); }
    if (priority) {
      const pUpper = priority.toUpperCase();
      conditions.push(`(priority = $${i} OR UPPER(COALESCE(priority, 'MEDIUM')) = $${i})`);
      values.push(pUpper);
      i++;
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderBy = sort === 'priority'
      ? `CASE UPPER(COALESCE(priority, 'MEDIUM')) WHEN 'CRITICAL' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 WHEN 'LOW' THEN 4 ELSE 5 END ASC, created_at DESC`
      : `created_at DESC`;

    const result = await db.query(
      `SELECT id, user_id, category, title, description, address_text, status, priority, upvotes, ward_number, assigned_to, department,
         ${LIST_IMAGE_COLUMNS},
         (SELECT COUNT(*)::int FROM report_comments c WHERE c.report_id = reports.id) AS comment_count,
         ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, created_at, updated_at
       FROM reports ${where} ORDER BY ${orderBy} LIMIT $${i++} OFFSET $${i}`,
      [...values, parseInt(limit), offset]
    );
    const countResult = await db.query(`SELECT COUNT(*) FROM reports ${where}`, values);
    res.json({
      reports: result.rows.map(r => ({
        ...withApproximateLocation(toVisibleReport(r, req.user), req.user),
        is_mine: isOwner(r, req.user),
      })),
      total: parseInt(countResult.rows[0]?.count || 0),
      page: parseInt(page),
      limit: parseInt(limit),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch reports.' });
  }
});

// ── GET /api/reports/nearby ───────────────────────────────────────────────────
// Public. Signed-out visitors get coordinates rounded to 3 decimals (about 110 m) and no
// address text. The distance and the radius filter are measured to that rounded point, so
// repeated queries cannot be used to work out the exact location. Signed-in users see
// exact coordinates, as in the normal complaint list.
router.get('/nearby', optionalAuth, async (req, res) => {
  if (!req.query.lat || !req.query.lng) return res.status(400).json({ error: 'lat and lng are required.' });
  const latitude = Number(req.query.lat);
  const longitude = Number(req.query.lng);
  const radius = req.query.radius === undefined ? 2000 : Number(req.query.radius);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: 'lat must be between -90 and 90 and lng between -180 and 180.' });
  }
  if (!Number.isFinite(radius) || radius < 1 || radius > MAX_NEARBY_RADIUS_M) {
    return res.status(400).json({ error: `radius must be between 1 and ${MAX_NEARBY_RADIUS_M} metres.` });
  }

  try {
    if (db.isInMemory) {
      const reports = db.store.reports
        .filter(r => PUBLIC_STATUSES.includes(normalizeStatus(r.status)))
        .slice(0, 50)
        .map(r => toVisibleReport(r, undefined))
        .map((r) => {
          if (req.user) return r;
          const { address_text, ...rest } = r;
          return { ...rest, lat: roundCoordinate(r.lat), lng: roundCoordinate(r.lng) };
        });
      return res.json({ reports });
    }
    const queryPoint = `ST_GeogFromText('SRID=4326;POINT(' || $2 || ' ' || $1 || ')')`;
    if (req.user) {
      const result = await db.query(
        `SELECT id, category, title, status, upvotes, ward_number, address_text,
           ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
           ST_Distance(location, ${queryPoint}) AS distance_m, created_at
         FROM reports WHERE status = ANY($4::varchar[])
           AND ST_DWithin(location, ${queryPoint}, $3)
         ORDER BY distance_m ASC LIMIT 50`,
        [latitude, longitude, radius, PUBLIC_STATUSES]
      );
      return res.json({ reports: result.rows });
    }
    // Signed out: everything is computed from the rounded point and address_text is not selected.
    const result = await db.query(
      `SELECT id, category, title, status, upvotes, ward_number, lat, lng,
         ROUND(ST_Distance(rounded_point, ${queryPoint}))::int AS distance_m, created_at
       FROM (
         SELECT id, category, title, status, upvotes, ward_number, created_at,
           ROUND(ST_Y(location::geometry)::numeric, ${PUBLIC_COORDINATE_DECIMALS}) AS lat,
           ROUND(ST_X(location::geometry)::numeric, ${PUBLIC_COORDINATE_DECIMALS}) AS lng,
           ST_SetSRID(ST_MakePoint(
             ROUND(ST_X(location::geometry)::numeric, ${PUBLIC_COORDINATE_DECIMALS})::float8,
             ROUND(ST_Y(location::geometry)::numeric, ${PUBLIC_COORDINATE_DECIMALS})::float8), 4326)::geography AS rounded_point
         FROM reports WHERE status = ANY($4::varchar[])
       ) AS rounded
       WHERE ST_DWithin(rounded_point, ${queryPoint}, $3)
       ORDER BY distance_m ASC LIMIT 50`,
      [latitude, longitude, radius, PUBLIC_STATUSES]
    );
    res.json({ reports: result.rows.map((r) => ({ ...r, lat: Number(r.lat), lng: Number(r.lng) })) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch nearby reports.' });
  }
});

// ── Status Workflow Rules ───────────────────────────────────────────────────
const VALID_WORKFLOW_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'VERIFIED',
  'ASSIGNED',
  'IN_PROGRESS',
  'RESOLVED',
  'REJECTED',
];

const VALID_TRANSITIONS = {
  SUBMITTED: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['VERIFIED', 'REJECTED'],
  VERIFIED: ['ASSIGNED'],
  ASSIGNED: ['IN_PROGRESS'],
  IN_PROGRESS: ['RESOLVED'],
  RESOLVED: ['UNDER_REVIEW', 'IN_PROGRESS'], // Allow reopening if problem persists
  REJECTED: ['UNDER_REVIEW'], // Allow appeal or administrative correction
};

const VALID_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

const PRIORITY_ORDER = {
  CRITICAL: 1,
  HIGH: 2,
  MEDIUM: 3,
  LOW: 4,
};

function computeDefaultPriority(category, title = '', description = '') {
  const text = `${title} ${description}`.toLowerCase();

  // 1. Critical triggers: life-threatening, emergency, public safety hazard, live wire, open manhole
  if (
    text.includes('emergency') ||
    text.includes('life threatening') ||
    text.includes('public safety') ||
    text.includes('gas leak') ||
    text.includes('live wire') ||
    text.includes('open manhole') ||
    text.includes('collapse') ||
    text.includes('fatal')
  ) {
    return 'CRITICAL';
  }

  // 2. High triggers: major water leak/pipeline burst, severe road damage, contamination, flooding
  if (
    text.includes('major leak') ||
    text.includes('pipe burst') ||
    text.includes('pipeline burst') ||
    text.includes('dangerous') ||
    text.includes('accident') ||
    text.includes('deep pothole') ||
    text.includes('flooding') ||
    text.includes('cave-in') ||
    text.includes('severe') ||
    category === 'sewage'
  ) {
    return 'HIGH';
  }

  // 3. Low triggers: cosmetic, beautification, minor park maintenance, paint, gardening
  if (
    text.includes('minor') ||
    text.includes('beautification') ||
    text.includes('park bench') ||
    text.includes('paint') ||
    text.includes('gardening') ||
    text.includes('cosmetic')
  ) {
    return 'LOW';
  }

  // 4. Category-based sensible baseline
  if (category === 'water' && (text.includes('leak') || text.includes('no water'))) {
    return 'HIGH';
  }

  // Default baseline
  return 'MEDIUM';
}

function normalizeStatus(status) {
  if (!status) return 'SUBMITTED';
  const s = String(status).toUpperCase();
  if (s === 'PENDING') return 'SUBMITTED';
  return s;
}

// ── GET /api/reports/stats ──────────────────────────────────────────────────
// Staff only: the counts include complaints that have not been reviewed or were rejected.
router.get('/stats', authMiddleware, requirePermission('analytics.view'), async (req, res) => {
  try {
    if (db.isInMemory) {
      const reports = db.store.reports || [];
      const stats = {
        total: reports.length,
        status: {
          SUBMITTED: reports.filter(r => normalizeStatus(r.status) === 'SUBMITTED').length,
          UNDER_REVIEW: reports.filter(r => normalizeStatus(r.status) === 'UNDER_REVIEW').length,
          VERIFIED: reports.filter(r => normalizeStatus(r.status) === 'VERIFIED').length,
          ASSIGNED: reports.filter(r => normalizeStatus(r.status) === 'ASSIGNED').length,
          IN_PROGRESS: reports.filter(r => normalizeStatus(r.status) === 'IN_PROGRESS').length,
          RESOLVED: reports.filter(r => normalizeStatus(r.status) === 'RESOLVED').length,
          REJECTED: reports.filter(r => normalizeStatus(r.status) === 'REJECTED').length,
        },
        priority: {
          CRITICAL: reports.filter(r => (r.priority || 'MEDIUM').toUpperCase() === 'CRITICAL').length,
          HIGH: reports.filter(r => (r.priority || 'MEDIUM').toUpperCase() === 'HIGH').length,
          MEDIUM: reports.filter(r => (r.priority || 'MEDIUM').toUpperCase() === 'MEDIUM').length,
          LOW: reports.filter(r => (r.priority || 'MEDIUM').toUpperCase() === 'LOW').length,
        },
      };
      return res.json({ stats });
    }

    const statusCounts = await db.query(
      `SELECT UPPER(status) AS status, COUNT(*) AS count FROM reports GROUP BY UPPER(status)`
    );
    const priorityCounts = await db.query(
      `SELECT UPPER(COALESCE(priority, 'MEDIUM')) AS priority, COUNT(*) AS count FROM reports GROUP BY UPPER(COALESCE(priority, 'MEDIUM'))`
    );
    const totalResult = await db.query('SELECT COUNT(*) AS total FROM reports');

    const statusObj = {
      SUBMITTED: 0,
      UNDER_REVIEW: 0,
      VERIFIED: 0,
      ASSIGNED: 0,
      IN_PROGRESS: 0,
      RESOLVED: 0,
      REJECTED: 0,
    };
    for (const row of statusCounts.rows) {
      const s = normalizeStatus(row.status);
      if (statusObj[s] !== undefined) statusObj[s] = parseInt(row.count);
    }

    const priorityObj = {
      CRITICAL: 0,
      HIGH: 0,
      MEDIUM: 0,
      LOW: 0,
    };
    for (const row of priorityCounts.rows) {
      const p = String(row.priority).toUpperCase();
      if (priorityObj[p] !== undefined) priorityObj[p] = parseInt(row.count);
    }

    res.json({
      stats: {
        total: parseInt(totalResult.rows[0]?.total || 0),
        status: statusObj,
        priority: priorityObj,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch report statistics.' });
  }
});

// ── GET /api/reports/mine ─────────────────────────────────────────────────────
// The signed-in user's own complaints, at every status.
router.get('/mine', authMiddleware, async (req, res) => {
  try {
    if (db.isInMemory) {
      const reports = db.store.reports
        .filter(r => isOwner(r, req.user))
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .map((report) => ({
          ...withoutInlineImages(report),
          status_history: (db.store.report_status_history || [])
            .filter((entry) => String(entry.report_id) === String(report.id))
            .sort((a, b) => new Date(a.changed_at) - new Date(b.changed_at))
            .map((entry) => toVisibleHistory(entry, report, req.user)),
        }));
      return res.json({ reports });
    }
    const result = await db.query(
      `SELECT id, user_id, category, title, description, address_text, status, priority, upvotes, ward_number,
         assigned_to, department, ${LIST_IMAGE_COLUMNS}, resolved_at, resolution_description,
         ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng, r.created_at, r.updated_at,
         COALESCE(history.status_history, '[]'::json) AS status_history
       FROM reports r
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
           'id', h.id, 'report_id', h.report_id, 'old_status', h.old_status,
           'new_status', h.new_status, 'remark', h.remark, 'changed_by', h.changed_by,
           'changed_by_name', h.changed_by_name, 'changed_by_role', h.changed_by_role,
           'changed_at', h.changed_at
         ) ORDER BY h.changed_at ASC) AS status_history
         FROM report_status_history h WHERE h.report_id = r.id
       ) history ON TRUE
       WHERE r.user_id = $1 ORDER BY r.created_at DESC`,
      [req.user.id]
    );
    res.json({
      reports: result.rows.map((report) => ({
        ...report,
        status_history: report.status_history.map((entry) => toVisibleHistory(entry, report, req.user)),
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch your complaints.' });
  }
});

// ── GET /api/reports/departments ──────────────────────────────────────────────
// The provisional department list, for Government assignment screens.
router.get('/departments', authMiddleware, requirePermission('complaints.assign'), (req, res) => {
  res.json({
    departments: DEPARTMENTS,
    category_departments: CATEGORY_DEPARTMENTS,
    provisional: true,
    note: PROVISIONAL_NOTE,
  });
});

// ── GET /api/reports/:id ──────────────────────────────────────────────────────
router.get('/:id', optionalAuth, async (req, res) => {
  try {
    if (db.isInMemory) {
      const report = db.store.reports.find(r => r.id == req.params.id);
      if (!report || !canViewReport(report, req.user)) return res.status(404).json({ error: 'Report not found.' });
      const history = (db.store.report_status_history || [])
        .filter(h => h.report_id == req.params.id)
        .sort((a, b) => new Date(a.changed_at) - new Date(b.changed_at))
        .map(h => toVisibleHistory(h, report, req.user));
      return res.json({ report: { ...withCleanPhotos(withApproximateLocation(toVisibleReport(report, req.user), req.user)), status_history: history } });
    }
    const result = await db.query(
      `SELECT r.*, ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng, u.full_name AS reporter_name
       FROM reports r LEFT JOIN users u ON r.user_id = u.id WHERE r.id = $1`, [req.params.id]
    );
    if (!result.rows.length || !canViewReport(result.rows[0], req.user)) {
      return res.status(404).json({ error: 'Report not found.' });
    }

    const historyResult = await db.query(
      `SELECT id, old_status, new_status, remark, changed_by, changed_by_name, changed_by_role, changed_at
       FROM report_status_history WHERE report_id = $1 ORDER BY changed_at ASC`,
      [req.params.id]
    );

    const report = {
      ...withCleanPhotos(withApproximateLocation(toVisibleReport(result.rows[0], req.user), req.user)),
      status: normalizeStatus(result.rows[0].status),
      status_history: historyResult.rows.map(h => toVisibleHistory(h, result.rows[0], req.user)),
    };
    res.json({ report });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch report.' });
  }
});

// ── GET /api/reports/:id/history ──────────────────────────────────────────────
router.get('/:id/history', optionalAuth, async (req, res) => {
  try {
    const report = await findReportForAccess(req.params.id);
    if (!report || !canViewReport(report, req.user)) {
      return res.status(404).json({ error: 'Report not found.' });
    }

    if (db.isInMemory) {
      const history = (db.store.report_status_history || [])
        .filter(h => h.report_id == req.params.id)
        .sort((a, b) => new Date(a.changed_at) - new Date(b.changed_at))
        .map(h => ({
          id: h.id,
          report_id: h.report_id,
          old_status: h.old_status,
          new_status: h.new_status,
          remark: h.remark || null,
          changed_by: h.changed_by,
          changed_by_name: h.changed_by_name,
          changed_by_role: h.changed_by_role || 'government',
          changed_at: h.changed_at,
        }))
        .map(h => toVisibleHistory(h, report, req.user));
      return res.json({ history });
    }

    const result = await db.query(
      `SELECT id, report_id, old_status, new_status, remark, changed_by, changed_by_name, changed_by_role, changed_at
       FROM report_status_history WHERE report_id = $1 ORDER BY changed_at ASC`,
      [req.params.id]
    );
    res.json({ history: result.rows.map(h => toVisibleHistory(h, report, req.user)) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch status history.' });
  }
});

// ── POST /api/reports/duplicates ──────────────────────────────────────────────
// Asked just before submitting. A POST, so the place and the text stay out of URLs and logs.
// Visibility is the public's plus the caller's own, for every role.
router.post('/duplicates', authMiddleware, duplicateCheckLimiter, async (req, res) => {
  const { category, title, description, lat, lng } = req.body ?? {};
  const latitude = typeof lat === 'number' ? lat : NaN;
  const longitude = typeof lng === 'number' ? lng : NaN;
  const fieldError = firstError(
    typeof category === 'string' && category && category.length <= 50 ? null : 'category must be text.',
    Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? null : 'lat and lng must be numbers on the map.',
    textError(title, 'title', TEXT_LIMITS.complaint_title),
    textError(description, 'description', TEXT_LIMITS.complaint_description),
  );
  if (fieldError) return res.status(400).json({ error: fieldError });

  try {
    let candidates;
    if (db.isInMemory) {
      const oldest = Date.now() - DUPLICATES.days * 86400000;
      candidates = db.store.reports
        .filter((r) => r.category === category
          && DUPLICATES.statuses.includes(normalizeStatus(r.status))
          && new Date(r.created_at).getTime() >= oldest
          && (PUBLIC_STATUSES.includes(normalizeStatus(r.status)) || isOwner(r, req.user)))
        .map((r) => ({ ...r, distance_m: metresBetween(latitude, longitude, r.lat, r.lng) }))
        .filter((r) => r.distance_m <= DUPLICATES.radiusMetres);
    } else {
      const point = 'ST_SetSRID(ST_MakePoint($3, $2), 4326)::geography';
      const result = await db.query(
        `SELECT id, user_id, title, description, status, ST_Distance(location, ${point}) AS distance_m
         FROM reports
         WHERE category = $1
           AND ST_DWithin(location, ${point}, $4)
           AND created_at >= NOW() - make_interval(days => $5)
           AND status = ANY($6::varchar[])
           AND (status = ANY($7::varchar[]) OR user_id = $8)
         ORDER BY distance_m ASC LIMIT $9`,
        [category, latitude, longitude, DUPLICATES.radiusMetres, DUPLICATES.days,
          DUPLICATES.statuses, PUBLIC_STATUSES, req.user.id, DUPLICATES.maxCandidates]
      );
      candidates = result.rows;
    }

    res.json({
      duplicates: rankDuplicates(candidates, { title, description }).map((r) => {
        const status = normalizeStatus(r.status);
        const mine = isOwner(r, req.user);
        return {
          id: r.id,
          title: r.title,
          status,
          distance_m: Math.max(10, Math.round(r.distance_m / 10) * 10), // approximate on purpose
          can_support: !mine && SUPPORTABLE_STATUSES.includes(status),
          is_mine: mine,
        };
      }),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to check for possible duplicates.' });
  }
});

// ── POST /api/reports ─────────────────────────────────────────────────────────
router.post('/', authMiddleware, requireEmailVerified, complaintLimiter, async (req, res) => {
  const { category, title, description, lat, lng, address_text, ward_number, photo_url, priority: requestedPriority } = req.body ?? {};
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (
    !category ||
    !title ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return res.status(400).json({ error: 'category, title, lat, and lng are required.' });
  }
  const fieldError = firstError(
    typeof category === 'string' && category.length <= 50 ? null : 'category must be text.',
    textError(title, 'title', TEXT_LIMITS.complaint_title, { required: true }),
    textError(description, 'description', TEXT_LIMITS.complaint_description),
    textError(address_text, 'address_text', TEXT_LIMITS.complaint_address),
    ward_number === undefined || ward_number === null || (Number.isInteger(ward_number) && ward_number > 0)
      ? null : 'ward_number must be a whole number.',
  );
  if (fieldError) return res.status(400).json({ error: fieldError });
  // Complaint photos must be uploads: a web address cannot be cleaned of hidden data, and the
  // viewer's browser would fetch it from a third party.
  const photo = validateImage(photo_url, 'Photo', { allowUrl: false });
  if (photo.error) return res.status(400).json({ error: photo.error });

  // Citizens cannot arbitrarily set priority; compute rule-based baseline
  let assignedPriority = computeDefaultPriority(category, title, description);
  // Government users can optionally specify priority
  if (hasPermission(req.user, 'complaints.priority') && requestedPriority) {
    const reqUpper = String(requestedPriority).toUpperCase();
    if (VALID_PRIORITIES.includes(reqUpper)) {
      assignedPriority = reqUpper;
    }
  }

  // The department always comes from the category; callers cannot choose it here.
  const department = suggestDepartment(category);

  try {
    if (db.isInMemory) {
      const id = ++db.store.nextId;
      const user = db.store.users.find(u => u.id === req.user.id);
      const createdAt = new Date().toISOString();
      const report = {
        id, user_id: req.user.id, category, title, description: description || '',
        lat: parseFloat(lat), lng: parseFloat(lng),
        address_text: address_text || '', ward_number: ward_number || null,
        status: 'SUBMITTED', priority: assignedPriority, department, upvotes: 0, photo_url: photo.value, after_photo_url: null,
        reporter_name: user?.full_name || 'Citizen',
        created_at: createdAt, updated_at: createdAt,
      };
      db.store.reports.push(report);

      // Initialize status history
      if (!db.store.report_status_history) db.store.report_status_history = [];
      db.store.report_status_history.push({
        id: ++db.store.nextId,
        report_id: id,
        old_status: null,
        new_status: 'SUBMITTED',
        remark: 'Complaint submitted by citizen',
        changed_by: req.user.id,
        changed_by_name: user?.full_name || 'Citizen',
        changed_by_role: 'citizen',
        changed_at: createdAt,
      });

      return res.status(201).json({ report: { id, category, title, status: 'SUBMITTED', priority: assignedPriority, department, has_photo: Boolean(photo.value), created_at: report.created_at } });
    }

    const report = await db.transaction(async (client) => {
      const result = await client.query(
        `INSERT INTO reports (user_id, category, title, description, location, address_text, ward_number, status, priority, department, photo_url)
         VALUES ($1, $2, $3, $4, ST_SetSRID(ST_MakePoint($6, $5), 4326)::geography, $7, $8, 'SUBMITTED', $9, $10, $11)
         RETURNING id, category, title, status, priority, department, photo_url IS NOT NULL AS has_photo, created_at`,
        [req.user.id, category, title, description, latitude, longitude, address_text, ward_number || null, assignedPriority, department, photo.value]
      );
      const created = result.rows[0];
      await client.query(
        `INSERT INTO report_status_history (report_id, old_status, new_status, remark, changed_by, changed_by_name, changed_by_role, changed_at)
         VALUES ($1, NULL, 'SUBMITTED', 'Complaint submitted by citizen', $2, $3, 'citizen', NOW())`,
        [created.id, req.user.id, req.user.full_name || 'Citizen']
      );
      return created;
    });

    res.status(201).json({ report });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create report.' });
  }
});

// ── Free text sent with a change ─────────────────────────────────────────────
const MAX_TEXT_LENGTH = 2000;

function readText(value, label) {
  if (typeof value !== 'string') return { error: `${label} must be text.` };
  const text = value.trim();
  if (text.includes('\u0000')) return { error: `${label} contains invalid characters.` };
  if (text.length > MAX_TEXT_LENGTH) return { error: `${label} must be ${MAX_TEXT_LENGTH} characters or fewer.` };
  return { text };
}

function readRemark(value) {
  if (value === undefined || value === null) return { text: null };
  const { text, error } = readText(value, 'Remark');
  return error ? { error } : { text: text || null };
}

// A description is required to resolve a complaint and refused anywhere else, so
// one sent with another status is never quietly dropped.
function readResolution(targetStatus, value) {
  const supplied = value !== undefined && value !== null;
  if (targetStatus !== 'RESOLVED') {
    return supplied ? { error: 'A resolution description can only be sent when resolving a complaint.' } : { text: null };
  }
  const required = { error: 'A resolution description is required to resolve a complaint.' };
  if (!supplied) return required;
  const { text, error } = readText(value, 'Resolution description');
  if (error) return { error };
  return text ? { text } : required;
}

function historyRemark(remark, resolution) {
  if (!resolution) return remark;
  return `Resolution: ${resolution}${remark ? ` | Remark: ${remark}` : ''}`;
}

// ── PATCH /api/reports/:id/priority ──────────────────────────────────────────
router.patch('/:id/priority', authMiddleware, requirePermission('complaints.priority'), staffTextLimits, async (req, res) => {
  const { priority, remark } = req.body;
  if (!priority) {
    return res.status(400).json({ error: 'Priority is required.' });
  }
  const targetPriority = String(priority).toUpperCase();
  if (!VALID_PRIORITIES.includes(targetPriority)) {
    return res.status(400).json({
      error: `Invalid priority '${priority}'. Priority must be one of: ${VALID_PRIORITIES.join(', ')}`,
    });
  }

  try {
    // 1. In-memory mode
    if (db.isInMemory) {
      const report = db.store.reports.find(r => r.id == req.params.id);
      if (!report) return res.status(404).json({ error: 'Report not found.' });

      const oldPriority = report.priority || 'MEDIUM';
      report.priority = targetPriority;
      report.updated_at = new Date().toISOString();

      const user = db.store.users.find(u => u.id === req.user.id);
      const auditRemark = `Priority changed from ${oldPriority} to ${targetPriority}${remark ? ': ' + remark : ''}`;
      const historyEntry = {
        id: ++db.store.nextId,
        report_id: report.id,
        old_status: normalizeStatus(report.status),
        new_status: normalizeStatus(report.status),
        remark: auditRemark,
        changed_by: req.user.id,
        changed_by_name: user?.full_name || 'Official',
        changed_by_role: req.user.role,
        changed_at: new Date().toISOString(),
      };
      if (!db.store.report_status_history) db.store.report_status_history = [];
      db.store.report_status_history.push(historyEntry);

      return res.json({
        report: {
          id: report.id,
          priority: targetPriority,
          status: report.status,
          updated_at: report.updated_at,
        },
        history_entry: historyEntry,
      });
    }

    // 2. PostgreSQL mode
    const currentRes = await db.query('SELECT status, priority FROM reports WHERE id = $1', [req.params.id]);
    if (!currentRes.rows.length) return res.status(404).json({ error: 'Report not found.' });

    const currentStatus = normalizeStatus(currentRes.rows[0].status);
    const oldPriority = currentRes.rows[0].priority || 'MEDIUM';

    const updateRes = await db.query(
      `UPDATE reports SET priority = $1, updated_at = NOW() WHERE id = $2 RETURNING id, status, priority, updated_at`,
      [targetPriority, req.params.id]
    );

    const userRes = await db.query('SELECT full_name FROM users WHERE id = $1', [req.user.id]);
    const changerName = userRes.rows[0]?.full_name || 'Official';
    const auditRemark = `Priority changed from ${oldPriority} to ${targetPriority}${remark ? ': ' + remark : ''}`;

    const historyRes = await db.query(
      `INSERT INTO report_status_history (report_id, old_status, new_status, remark, changed_by, changed_by_name, changed_by_role, changed_at)
       VALUES ($1, $2, $2, $3, $4, $5, $6, NOW())
       RETURNING id, old_status, new_status, remark, changed_by_role, changed_at`,
      [req.params.id, currentStatus, auditRemark, req.user.id, changerName, req.user.role]
    );

    res.json({
      report: updateRes.rows[0],
      history_entry: historyRes.rows[0],
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update priority.' });
  }
});

// ── PATCH /api/reports/:id/department ─────────────────────────────────────────
// Changes who handles a complaint. The workflow status is not touched.
router.patch('/:id/department', authMiddleware, requirePermission('complaints.assign'), staffTextLimits, async (req, res) => {
  const { department, remark } = req.body || {};
  if (!department) {
    return res.status(400).json({ error: 'Department is required.' });
  }
  if (!isValidDepartment(department)) {
    return res.status(400).json({ error: `Invalid department. Department must be one of: ${DEPARTMENTS.join(', ')}` });
  }
  const note = readRemark(remark);
  if (note.error) return res.status(400).json({ error: note.error });
  const reason = note.text;

  try {
    // 1. In-memory mode
    if (db.isInMemory) {
      const report = db.store.reports.find(r => r.id == req.params.id);
      if (!report) return res.status(404).json({ error: 'Report not found.' });

      const summary = () => ({ id: report.id, status: report.status, department: report.department, updated_at: report.updated_at });
      const oldDepartment = report.department || null;
      if (oldDepartment === department) return res.json({ report: summary(), history_entry: null });

      report.department = department;
      report.updated_at = new Date().toISOString();

      const user = db.store.users.find(u => u.id === req.user.id);
      const historyEntry = {
        id: ++db.store.nextId,
        report_id: report.id,
        old_status: normalizeStatus(report.status),
        new_status: normalizeStatus(report.status),
        remark: `Department changed from ${oldDepartment || 'Not set'} to ${department}${reason ? ': ' + reason : ''}`,
        changed_by: req.user.id,
        changed_by_name: user?.full_name || 'Official',
        changed_by_role: req.user.role,
        changed_at: new Date().toISOString(),
      };
      if (!db.store.report_status_history) db.store.report_status_history = [];
      db.store.report_status_history.push(historyEntry);

      return res.json({ report: summary(), history_entry: historyEntry });
    }

    // 2. PostgreSQL mode
    // One statement, so the change and its history entry succeed or fail together.
    // The row lock gives concurrent changes the correct old value, and clock_timestamp()
    // is read after that lock, so history keeps their real order.
    const result = await db.query(
      `WITH current_report AS (
         SELECT id, status, department, updated_at FROM reports WHERE id = $1 FOR UPDATE
       ),
       updated AS (
         UPDATE reports r SET department = $2::varchar, updated_at = NOW()
         FROM current_report c
         WHERE r.id = c.id AND c.department IS DISTINCT FROM $2::varchar
         RETURNING r.id, r.department, r.updated_at
       ),
       entry AS (
         INSERT INTO report_status_history (report_id, old_status, new_status, remark, changed_by, changed_by_name, changed_by_role, changed_at)
         SELECT c.id, COALESCE(c.status, 'SUBMITTED'), COALESCE(c.status, 'SUBMITTED'),
           'Department changed from ' || COALESCE(NULLIF(TRIM(c.department), ''), 'Not set') || ' to ' || $2::varchar || COALESCE(': ' || $3::text, ''),
           $4::uuid, COALESCE((SELECT full_name FROM users WHERE id = $4::uuid), 'Official'), $5::varchar, clock_timestamp()
         FROM current_report c JOIN updated u ON u.id = c.id
         RETURNING id, report_id, old_status, new_status, remark, changed_by, changed_by_name, changed_by_role, changed_at
       )
       SELECT c.id, c.status, COALESCE(u.department, c.department) AS department,
         COALESCE(u.updated_at, c.updated_at) AS updated_at, to_jsonb(e) AS history_entry
       FROM current_report c
       LEFT JOIN updated u ON u.id = c.id
       LEFT JOIN entry e ON e.report_id = c.id`,
      [req.params.id, department, reason, req.user.id, req.user.role]
    );
    if (!result.rows.length) return res.status(404).json({ error: 'Report not found.' });

    const { history_entry, ...report } = result.rows[0];
    res.json({ report, history_entry });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update department.' });
  }
});

// Tells the reporter about a status change. The message is the new status code, which the
// web app shows in the reader's language. Nothing is sent by email.
function memoryNotification(report, status) {
  if (!report.user_id) return;
  (db.store.notifications ||= []).push({
    id: ++db.store.nextId,
    user_id: report.user_id,
    report_id: report.id,
    notification_type: 'STATUS_CHANGED',
    title: report.title,
    message: status,
    is_read: false,
    read_at: null,
    created_at: new Date().toISOString(),
  });
}

// Changes a complaint's status, writes its history entry and notifies its reporter in one
// transaction.
// The row lock makes simultaneous requests take turns, so each is checked against
// the status the previous one left. clock_timestamp() is read after that lock, so
// history keeps the real order. Refusals are returned, and commit nothing.
function applyStatusChange(reportId, targetStatus, user, { remark, resolution, assignedTo, afterPhotoUrl }) {
  return db.transaction(async (client) => {
    const currentRes = await client.query('SELECT status, user_id, title FROM reports WHERE id = $1 FOR UPDATE', [reportId]);
    if (!currentRes.rows.length) return { httpStatus: 404, error: 'Report not found.' };

    const currentStatus = normalizeStatus(currentRes.rows[0].status);
    const allowedTransitions = VALID_TRANSITIONS[currentStatus] || [];
    if (!allowedTransitions.includes(targetStatus)) {
      return {
        httpStatus: 400,
        error: `Invalid status transition from ${currentStatus} to ${targetStatus}. Allowed transitions: ${allowedTransitions.join(', ') || 'None'}`,
      };
    }

    const updateRes = await client.query(
      `UPDATE reports SET
         status = $1::text,
         assigned_to = COALESCE($2, assigned_to),
         after_photo_url = COALESCE($3, after_photo_url),
         resolved_at = CASE WHEN $1::text = 'RESOLVED' THEN NOW() ELSE resolved_at END,
         resolved_by = CASE WHEN $1::text = 'RESOLVED' THEN $4 ELSE resolved_by END,
         resolution_description = CASE WHEN $1::text = 'RESOLVED' THEN $5::text ELSE resolution_description END,
         updated_at = NOW()
       WHERE id = $6
       RETURNING id, status, assigned_to, department, after_photo_url, resolved_by, resolved_at, resolution_description`,
      [targetStatus, assignedTo || null, afterPhotoUrl || null, user.id, resolution, reportId]
    );

    const historyRes = await client.query(
      `INSERT INTO report_status_history (report_id, old_status, new_status, remark, changed_by, changed_by_name, changed_by_role, changed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())
       RETURNING id, report_id, old_status, new_status, remark, changed_by, changed_by_name, changed_by_role, changed_at`,
      [reportId, currentStatus, targetStatus, historyRemark(remark, resolution), user.id, user.full_name, user.role]
    );

    const { user_id: reporterId, title } = currentRes.rows[0];
    if (reporterId) {
      await client.query(
        `INSERT INTO notifications (user_id, report_id, notification_type, title, message)
         VALUES ($1, $2, 'STATUS_CHANGED', LEFT($3, 255), $4)`,
        [reporterId, reportId, title, targetStatus]
      );
    }

    return { report: updateRes.rows[0], history_entry: historyRes.rows[0] };
  });
}

function sendStatusChange(res, outcome) {
  if (outcome.error) return res.status(outcome.httpStatus).json({ error: outcome.error });
  res.json(outcome);
}

// ── PATCH /api/reports/:id/status ─────────────────────────────────────────────
router.patch('/:id/status', authMiddleware, requirePermission('complaints.manage'), staffTextLimits, async (req, res) => {
  const { status, remark, assigned_to, after_photo_url, resolution_description } = req.body || {};
  if (!status) {
    return res.status(400).json({ error: 'Status is required.' });
  }
  const targetStatus = normalizeStatus(status);
  if (!VALID_WORKFLOW_STATUSES.includes(targetStatus)) {
    return res.status(400).json({
      error: `Invalid status '${status}'. Status must be one of: ${VALID_WORKFLOW_STATUSES.join(', ')}`,
    });
  }
  const note = readRemark(remark);
  if (note.error) return res.status(400).json({ error: note.error });
  const resolution = readResolution(targetStatus, resolution_description);
  if (resolution.error) return res.status(400).json({ error: resolution.error });
  const afterPhoto = validateImage(after_photo_url, 'Resolution photo', { allowUrl: false });
  if (afterPhoto.error) return res.status(400).json({ error: afterPhoto.error });
  const auditRemark = historyRemark(note.text, resolution.text);

  try {
    // 1. In-memory mode
    if (db.isInMemory) {
      const report = db.store.reports.find(r => r.id == req.params.id);
      if (!report) return res.status(404).json({ error: 'Report not found.' });

      const currentStatus = normalizeStatus(report.status);
      const allowedTransitions = VALID_TRANSITIONS[currentStatus] || [];
      if (!allowedTransitions.includes(targetStatus)) {
        return res.status(400).json({
          error: `Invalid status transition from ${currentStatus} to ${targetStatus}. Allowed transitions: ${allowedTransitions.join(', ') || 'None'}`,
        });
      }

      report.status = targetStatus;
      if (assigned_to !== undefined) report.assigned_to = assigned_to;
      if (afterPhoto.value) report.after_photo_url = afterPhoto.value;
      if (targetStatus === 'RESOLVED') {
        report.resolved_at = new Date().toISOString();
        report.resolved_by = req.user.id;
        report.resolution_description = resolution.text;
      }
      report.updated_at = new Date().toISOString();

      const user = db.store.users.find(u => u.id === req.user.id);
      const historyEntry = {
        id: ++db.store.nextId,
        report_id: report.id,
        old_status: currentStatus,
        new_status: targetStatus,
        remark: auditRemark,
        changed_by: req.user.id,
        changed_by_name: user?.full_name || 'Official',
        changed_by_role: req.user.role,
        changed_at: new Date().toISOString(),
      };
      if (!db.store.report_status_history) db.store.report_status_history = [];
      db.store.report_status_history.push(historyEntry);
      memoryNotification(report, targetStatus);

      return res.json({
        report: {
          id: report.id,
          status: targetStatus,
          assigned_to: report.assigned_to,
          after_photo_url: report.after_photo_url,
          resolved_at: report.resolved_at,
          resolution_description: report.resolution_description,
        },
        history_entry: {
          old_status: currentStatus,
          new_status: targetStatus,
          remark: auditRemark,
          changed_by_role: req.user.role,
          changed_at: historyEntry.changed_at,
        },
      });
    }

    // 2. PostgreSQL mode
    const outcome = await applyStatusChange(req.params.id, targetStatus, req.user, {
      remark: note.text,
      resolution: resolution.text,
      assignedTo: assigned_to,
      afterPhotoUrl: afterPhoto.value,
    });
    sendStatusChange(res, outcome);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update status.' });
  }
});

// ── PATCH /api/reports/:id/resolve ────────────────────────────────────────────
router.patch('/:id/resolve', authMiddleware, requirePermission('complaints.manage'), staffTextLimits, async (req, res) => {
  const { after_photo_url, remark, resolution_description } = req.body || {};
  if (!after_photo_url) return res.status(400).json({ error: 'after_photo_url is required.' });
  const afterPhoto = validateImage(after_photo_url, 'Resolution photo', { allowUrl: false });
  if (afterPhoto.error) return res.status(400).json({ error: afterPhoto.error });
  const note = readRemark(remark);
  if (note.error) return res.status(400).json({ error: note.error });
  const resolution = readResolution('RESOLVED', resolution_description);
  if (resolution.error) return res.status(400).json({ error: resolution.error });

  try {
    if (db.isInMemory) {
      const report = db.store.reports.find(r => r.id == req.params.id);
      if (!report) return res.status(404).json({ error: 'Report not found.' });
      const currentStatus = normalizeStatus(report.status);
      if (!(VALID_TRANSITIONS[currentStatus] || []).includes('RESOLVED')) {
        return res.status(400).json({ error: `Invalid status transition from ${currentStatus} to RESOLVED.` });
      }
      report.status = 'RESOLVED';
      report.after_photo_url = afterPhoto.value;
      report.resolved_by = req.user.id;
      report.resolved_at = new Date().toISOString();
      report.resolution_description = resolution.text;
      report.updated_at = new Date().toISOString();

      memoryNotification(report, 'RESOLVED');

      if (!db.store.report_status_history) db.store.report_status_history = [];
      db.store.report_status_history.push({
        id: ++db.store.nextId,
        report_id: report.id,
        old_status: currentStatus,
        new_status: 'RESOLVED',
        remark: historyRemark(note.text, resolution.text),
        changed_by: req.user.id,
        changed_by_name: 'Official',
        changed_by_role: req.user.role,
        changed_at: new Date().toISOString(),
      });

      return res.json({ report });
    }

    const outcome = await applyStatusChange(req.params.id, 'RESOLVED', req.user, {
      remark: note.text,
      resolution: resolution.text,
      afterPhotoUrl: afterPhoto.value,
    });
    sendStatusChange(res, outcome);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to resolve report.' });
  }
});

// ── GET /api/reports/:id/comments ─────────────────────────────────────────────
router.get('/:id/comments', optionalAuth, async (req, res) => {
  try {
    const report = await findReportForAccess(req.params.id);
    if (!report || !canViewReport(report, req.user)) {
      return res.status(404).json({ error: 'Report not found.' });
    }

    if (db.isInMemory) {
      const comments = db.store.report_comments
        .filter(c => c.report_id == req.params.id)
        .map(({ user_id, ...comment }) => comment);
      return res.json({ comments });
    }
    const result = await db.query(
      `SELECT c.id, c.report_id, c.body, c.created_at, u.full_name AS author_name FROM report_comments c
       LEFT JOIN users u ON c.user_id = u.id WHERE c.report_id = $1 ORDER BY c.created_at ASC`,
      [req.params.id]
    );
    res.json({ comments: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch comments.' });
  }
});

// ── POST /api/reports/:id/comments ────────────────────────────────────────────
router.post('/:id/comments', authMiddleware, requireEmailVerified, commentLimiter, async (req, res) => {
  const { body } = req.body ?? {};
  const bodyError = textError(body, 'body', TEXT_LIMITS.comment, { required: true });
  if (bodyError) return res.status(400).json({ error: bodyError });
  try {
    const report = await findReportForAccess(req.params.id);
    if (!report || !canViewReport(report, req.user)) {
      return res.status(404).json({ error: 'Report not found.' });
    }

    if (db.isInMemory) {
      const id = ++db.store.nextId;
      const user = db.store.users.find(u => u.id === req.user.id);
      const comment = { id, report_id: req.params.id, user_id: req.user.id, body, author_name: user?.full_name || 'Citizen', created_at: new Date().toISOString() };
      db.store.report_comments.push(comment);
      return res.status(201).json({ comment });
    }
    const result = await db.query(
      `INSERT INTO report_comments (report_id, user_id, body) VALUES ($1, $2, $3) RETURNING *`,
      [req.params.id, req.user.id, body]
    );
    res.status(201).json({ comment: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: 'Failed to add comment.' });
  }
});

// Supportable statuses - only these statuses can receive support
const SUPPORTABLE_STATUSES = ['IN_PROGRESS', 'RESOLVED'];

// ── POST /api/reports/:id/support ───────────────────────────────────────────────
// Add a support (upvote) for a complaint
router.post('/:id/support', authMiddleware, requireEmailVerified, supportLimiter, async (req, res) => {
  const reportId = req.params.id;

  try {
    if (db.isInMemory) {
      const report = db.store.reports.find(r => r.id == reportId);
      if (!report) return res.status(404).json({ error: 'Report not found.' });

      const currentStatus = normalizeStatus(report.status);
      if (!SUPPORTABLE_STATUSES.includes(currentStatus)) {
        return res.status(400).json({ error: 'This complaint is not yet supportable.' });
      }

      if (!db.store.report_likes) db.store.report_likes = [];
      const existing = db.store.report_likes.find(
        l => l.report_id == reportId && l.user_id === req.user.id
      );
      if (existing) {
        return res.status(409).json({ error: 'Already supported this complaint.' });
      }

      db.store.report_likes.push({ report_id: reportId, user_id: req.user.id });
      if (typeof report.upvotes === 'number') {
        report.upvotes = report.upvotes + 1;
      }
      const supportCount = db.store.report_likes.filter(l => l.report_id == reportId).length;
      return res.status(201).json({ support_count: supportCount, user_supported: true });
    }

    // PostgreSQL
    if (!isValidUuid(reportId)) {
      return res.status(400).json({ error: 'Invalid report id.' });
    }

    const reportRes = await db.query('SELECT id, status FROM reports WHERE id = $1', [reportId]);
    if (!reportRes.rows.length) return res.status(404).json({ error: 'Report not found.' });

    const currentStatus = normalizeStatus(reportRes.rows[0].status);
    if (!SUPPORTABLE_STATUSES.includes(currentStatus)) {
      return res.status(400).json({ error: 'This complaint is not yet supportable.' });
    }

    const likeRes = await db.query(
      'INSERT INTO report_likes (report_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING report_id',
      [reportId, req.user.id]
    );

    if (likeRes.rowCount === 0) {
      return res.status(409).json({ error: 'Already supported this complaint.' });
    }

    await db.query('UPDATE reports SET upvotes = upvotes + 1 WHERE id = $1', [reportId]);

    const countRes = await db.query('SELECT COUNT(*) FROM report_likes WHERE report_id = $1', [reportId]);
    return res.status(201).json({ support_count: parseInt(countRes.rows[0].count), user_supported: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to add support.' });
  }
});

// ── DELETE /api/reports/:id/support ─────────────────────────────────────────────
// Remove a support (upvote) for a complaint
router.delete('/:id/support', authMiddleware, requireEmailVerified, supportLimiter, async (req, res) => {
  const reportId = req.params.id;

  try {
    if (db.isInMemory) {
      const report = db.store.reports.find(r => r.id == reportId);
      if (!report) return res.status(404).json({ error: 'Report not found.' });

      if (!db.store.report_likes) db.store.report_likes = [];
      const likeIndex = db.store.report_likes.findIndex(
        l => l.report_id == reportId && l.user_id === req.user.id
      );
      if (likeIndex === -1) {
        return res.status(404).json({ error: 'Support not found.' });
      }

      db.store.report_likes.splice(likeIndex, 1);
      if (typeof report.upvotes === 'number') {
        report.upvotes = Math.max(0, report.upvotes - 1);
      }
      const supportCount = db.store.report_likes.filter(l => l.report_id == reportId).length;
      return res.json({ support_count: supportCount, user_supported: false });
    }
    // PostgreSQL
    if (!isValidUuid(reportId)) {
      return res.status(400).json({ error: 'Invalid report id.' });
    }
    const reportRes = await db.query('SELECT id, status FROM reports WHERE id = $1', [reportId]);
    if (!reportRes.rows.length) return res.status(404).json({ error: 'Report not found.' });

    const likeRes = await db.query(
      'DELETE FROM report_likes WHERE report_id = $1 AND user_id = $2 RETURNING report_id',
      [reportId, req.user.id]
    );

    if (likeRes.rowCount === 0) {
      return res.status(404).json({ error: 'Support not found.' });
    }

    await db.query('UPDATE reports SET upvotes = GREATEST(0, upvotes - 1) WHERE id = $1', [reportId]);

    const countRes = await db.query('SELECT COUNT(*) FROM report_likes WHERE report_id = $1', [reportId]);
    return res.json({ support_count: parseInt(countRes.rows[0].count), user_supported: false });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to remove support.' });
  }
});

// ── GET /api/reports/:id/support ────────────────────────────────────────────────
    // Get support count and whether current user has supported
router.get('/:id/support', authMiddleware, async (req, res) => {
  const reportId = req.params.id;

  try {
    if (db.isInMemory) {
      const report = db.store.reports.find(r => r.id == reportId);
      if (!report) return res.status(404).json({ error: 'Report not found.' });

      const supported = db.store.report_likes?.some(
        l => l.report_id == reportId && l.user_id === req.user.id
      ) || false;

      let supportCount = 0;
      if (db.store.report_likes) {
        supportCount = db.store.report_likes.filter(l => l.report_id == reportId).length;
      } else if (typeof report.upvotes === 'number') {
        supportCount = report.upvotes;
      }
      return res.json({ support_count: supportCount, user_supported: supported });
    }

    // PostgreSQL
    if (!isValidUuid(reportId)) {
      return res.status(400).json({ error: 'Invalid report id.' });
    }
    const reportRes = await db.query('SELECT id, status FROM reports WHERE id = $1', [reportId]);
    if (!reportRes.rows.length) return res.status(404).json({ error: 'Report not found.' });

    const [countRes, likeRes] = await Promise.all([
      db.query('SELECT COUNT(*) FROM report_likes WHERE report_id = $1', [reportId]),
      db.query('SELECT 1 FROM report_likes WHERE report_id = $1 AND user_id = $2', [reportId, req.user.id]),
    ]);

    const supportCount = parseInt(countRes.rows[0].count);
    const userSupported = likeRes.rowCount > 0;

    return res.json({ support_count: supportCount, user_supported: userSupported });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch support info.' });
  }
});

module.exports = router;
