/**
 * CivicConnect — CSRF protection
 *
 * The session cookie is SameSite=Strict. As a second layer, every state-changing
 * request must carry a custom header, which another site cannot send without
 * passing the CORS preflight, and any Origin it declares must be an allowed one.
 */

'use strict';

const { allowedOrigins } = require('../config/security');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CSRF_HEADER = 'x-cc-csrf';

function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  const origin = req.headers.origin;
  if (origin && !allowedOrigins().includes(origin)) {
    return res.status(403).json({ error: 'Request origin not allowed.' });
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    return res.status(403).json({ error: 'Cross-site request rejected.' });
  }
  if (req.headers[CSRF_HEADER] !== '1') {
    return res.status(403).json({ error: 'Missing CSRF header.' });
  }
  next();
}

module.exports = { csrfProtection, CSRF_HEADER };
