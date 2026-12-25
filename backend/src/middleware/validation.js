/**
 * CivicConnect: input validation shared by the routes.
 */

'use strict';

const { TEXT_LIMITS, MAX_PAGE_SIZE } = require('../config/limits');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Real ids are UUIDs. The in-memory test store uses small integers, accepted only there. */
function isValidId(value) {
  if (typeof value !== 'string') return false;
  if (UUID_REGEX.test(value)) return true;
  // Looked up per call: tests swap the database module for a stub.
  return require('../models/db').isInMemory && /^\d{1,15}$/.test(value);
}

/** router.param handler: anything that is not a valid id gets a 400, never a database error. */
function idParam(label) {
  return (req, res, next, id) => {
    if (!isValidId(id)) return res.status(400).json({ error: `Invalid ${label} id.` });
    next();
  };
}

function codePoints(text) {
  return Array.from(text).length;
}

/**
 * Returns an error message, or null when the value is acceptable.
 * Absent values pass unless `required`; anything present must be text within `max` code points.
 */
function textError(value, label, max, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    return required ? `${label} is required.` : null;
  }
  if (typeof value !== 'string') return `${label} must be text.`;
  if (required && !value.trim()) return `${label} is required.`;
  if (codePoints(value) > max) return `${label} must be at most ${max} characters.`;
  return null;
}

function firstError(...messages) {
  return messages.find(Boolean) || null;
}

/** Whole number from a query value, or null when it is not one. */
function wholeNumber(value) {
  return typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : null;
}

/** page and limit from a query string: defaults when absent, null when invalid. A limit above the maximum is capped. */
function pagination(query) {
  const page = query.page === undefined ? 1 : wholeNumber(String(query.page));
  const limit = query.limit === undefined ? 20 : wholeNumber(String(query.limit));
  if (!page || page < 1 || !limit || limit < 1) return null;
  return { page, limit: Math.min(limit, MAX_PAGE_SIZE) };
}

/** Middleware for the staff routes that take a remark and a resolution note. */
function staffTextLimits(req, res, next) {
  const body = req.body ?? {};
  const message = firstError(
    textError(body.remark, 'remark', TEXT_LIMITS.remark),
    textError(body.resolution_description, 'resolution_description', TEXT_LIMITS.resolution),
  );
  if (message) return res.status(400).json({ error: message });
  next();
}

module.exports = {
  isValidId, idParam, textError, firstError, wholeNumber, pagination, staffTextLimits,
};
