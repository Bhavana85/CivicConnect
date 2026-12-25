const userStore = require('../models/userStore');
const otpDelivery = require('../services/otpDelivery');
const { readSessionCookie, verifySession, clearSessionCookie } = require('../services/session');
const { hasPermission } = require('./permissions');

/**
 * Resolves a session token to the current user. The role and account status
 * come from the database, never from the token.
 */
async function resolveSession(token) {
  let claims;
  try {
    claims = verifySession(token);
  } catch {
    return null;
  }
  const user = await userStore.findById(claims.uid);
  if (!user || !user.is_active || user.token_version !== claims.tv) return null;
  return user;
}

async function authMiddleware(req, res, next) {
  const token = readSessionCookie(req);
  if (!token) {
    return res.status(401).json({ error: 'No token provided' });
  }
  try {
    const user = await resolveSession(token);
    if (!user) {
      clearSessionCookie(res);
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  } catch (err) {
    console.error('Session lookup failed:', err.message);
    return res.status(503).json({ error: 'Service temporarily unavailable.' });
  }
}

/** Attaches the user when a valid session exists. Everyone else stays anonymous. */
async function optionalAuth(req, res, next) {
  const token = readSessionCookie(req);
  if (token) {
    try {
      req.user = (await resolveSession(token)) || undefined;
    } catch (err) {
      console.error('Session lookup failed:', err.message);
    }
  }
  next();
}

function requireVerified(req, res, next) {
  if (!req.user?.is_verified) {
    return res.status(403).json({
      error: 'Residency verification required to perform this action.',
    });
  }
  next();
}

/** Residency verification only becomes mandatory once real OTP delivery exists. */
function requireVerifiedWhenOtpEnabled(req, res, next) {
  if (!otpDelivery.isConfigured()) return next();
  return requireVerified(req, res, next);
}

/**
 * Citizens must prove they own their email before posting. Government and admin accounts
 * are created by the municipality, not through public sign-up, so they are not asked.
 */
function requireEmailVerified(req, res, next) {
  if (req.user?.role === 'citizen' && !req.user.email_verified_at) {
    return res.status(403).json({
      error: 'Please verify your email address before doing this.',
      code: 'EMAIL_NOT_VERIFIED',
    });
  }
  next();
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (!hasPermission(req.user, permission)) {
      return res.status(403).json({ error: 'You do not have permission to perform this action.' });
    }
    next();
  };
}

function requireRole(roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to perform this action.' });
    }
    next();
  };
}

module.exports = {
  authMiddleware,
  optionalAuth,
  resolveSession,
  requireVerified,
  requireVerifiedWhenOtpEnabled,
  requireEmailVerified,
  requirePermission,
  requireRole,
};
