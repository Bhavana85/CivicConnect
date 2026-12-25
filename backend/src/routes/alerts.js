/**
 * CivicConnect: alerts and advisories.
 *
 *   GET    /api/alerts?ward=   public: active, unexpired alerts, most severe first
 *   POST   /api/alerts         officers with alerts.manage, in English and Kannada
 *   DELETE /api/alerts/:id     officers with alerts.manage (the row is kept, marked inactive)
 */

'use strict';

const express = require('express');
const db = require('../models/db');
const { authMiddleware, requirePermission } = require('../middleware/authMiddleware');
const { TEXT_LIMITS, AREA_NUMBER } = require('../config/limits');
const { idParam, textError, firstError, wholeNumber } = require('../middleware/validation');

const router = express.Router();

router.param('id', idParam('alert'));

const TYPES = ['road_closure', 'weather', 'event', 'emergency'];
const SEVERITIES = ['info', 'warning', 'critical'];
const MAX_WARDS = 100;
const RANK = { critical: 3, warning: 2, info: 1 };

const isArea = (n) => Number.isInteger(n) && n >= AREA_NUMBER.min && n <= AREA_NUMBER.max;

/** The values to store, or { error }. */
function readAlert(body) {
  const { alert_type, title_en, title_kn, body_en, body_kn, severity = 'info', ward_numbers = null, expires_at = null } = body ?? {};
  if (!TYPES.includes(alert_type)) return { error: `alert_type must be one of: ${TYPES.join(', ')}.` };
  if (!SEVERITIES.includes(severity)) return { error: `severity must be one of: ${SEVERITIES.join(', ')}.` };
  const error = firstError(
    textError(title_en, 'English title', TEXT_LIMITS.alert_title, { required: true }),
    textError(title_kn, 'Kannada title', TEXT_LIMITS.alert_title, { required: true }),
    textError(body_en, 'English message', TEXT_LIMITS.alert_body, { required: true }),
    textError(body_kn, 'Kannada message', TEXT_LIMITS.alert_body, { required: true }),
  );
  if (error) return { error };

  let wards = null;
  if (ward_numbers !== null) {
    if (!Array.isArray(ward_numbers) || ward_numbers.length > MAX_WARDS || !ward_numbers.every(isArea)) {
      return { error: `ward_numbers must be a list of whole numbers from ${AREA_NUMBER.min} to ${AREA_NUMBER.max}.` };
    }
    wards = ward_numbers.length ? [...new Set(ward_numbers)].sort((a, b) => a - b) : null;
  }
  let expires = null;
  if (expires_at !== null) {
    const time = typeof expires_at === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(expires_at) ? Date.parse(expires_at) : NaN;
    if (!Number.isFinite(time) || time <= Date.now()) return { error: 'expires_at must be a future date and time.' };
    expires = new Date(time).toISOString();
  }
  return {
    alert_type, severity, ward_numbers: wards, expires_at: expires,
    title_en: title_en.trim(), title_kn: title_kn.trim(), body_en: body_en.trim(), body_kn: body_kn.trim(),
  };
}

router.get('/', async (req, res) => {
  let ward = null;
  if (req.query.ward !== undefined && req.query.ward !== '') {
    ward = wholeNumber(req.query.ward);
    if (ward === null) return res.status(400).json({ error: 'ward must be a whole number.' });
  }
  try {
    if (db.isInMemory) {
      const alerts = db.store.alerts
        .filter((a) => a.is_active && (!a.expires_at || new Date(a.expires_at) > new Date()))
        .filter((a) => ward === null || !a.ward_numbers || a.ward_numbers.includes(ward))
        .sort((a, b) => (RANK[b.severity] || 0) - (RANK[a.severity] || 0) || new Date(b.created_at) - new Date(a.created_at));
      return res.json({ alerts });
    }
    const result = await db.query(
      `SELECT * FROM alerts WHERE is_active = TRUE AND (expires_at IS NULL OR expires_at > NOW())
       ${ward === null ? '' : 'AND (ward_numbers IS NULL OR $1 = ANY(ward_numbers))'}
       ORDER BY CASE severity WHEN 'critical' THEN 3 WHEN 'warning' THEN 2 ELSE 1 END DESC, created_at DESC`,
      ward === null ? [] : [ward],
    );
    res.json({ alerts: result.rows });
  } catch (err) {
    console.error('[alerts list]', err.message);
    res.status(500).json({ error: 'Failed to fetch alerts.' });
  }
});

router.post('/', authMiddleware, requirePermission('alerts.manage'), async (req, res) => {
  const values = readAlert(req.body);
  if (values.error) return res.status(400).json({ error: values.error });
  try {
    if (db.isInMemory) {
      const alert = { id: ++db.store.nextId, ...values, is_active: true, created_at: new Date().toISOString() };
      db.store.alerts.push(alert);
      return res.status(201).json({ alert });
    }
    const result = await db.query(
      `INSERT INTO alerts (alert_type, title_en, title_kn, body_en, body_kn, severity, ward_numbers, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [values.alert_type, values.title_en, values.title_kn, values.body_en, values.body_kn,
        values.severity, values.ward_numbers, values.expires_at],
    );
    res.status(201).json({ alert: result.rows[0] });
  } catch (err) {
    console.error('[alerts create]', err.message);
    res.status(500).json({ error: 'Failed to create alert.' });
  }
});

router.delete('/:id', authMiddleware, requirePermission('alerts.manage'), async (req, res) => {
  try {
    let found;
    if (db.isInMemory) {
      const alert = db.store.alerts.find((a) => String(a.id) === req.params.id && a.is_active);
      if (alert) alert.is_active = false;
      found = Boolean(alert);
    } else {
      found = (await db.query('UPDATE alerts SET is_active = FALSE WHERE id = $1 AND is_active = TRUE', [req.params.id])).rowCount > 0;
    }
    if (!found) return res.status(404).json({ error: 'Alert not found.' });
    res.json({ message: 'Alert deleted.' });
  } catch (err) {
    console.error('[alerts delete]', err.message);
    res.status(500).json({ error: 'Failed to delete alert.' });
  }
});

module.exports = router;
