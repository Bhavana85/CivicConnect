/**
 * CivicConnect — session tokens
 *
 * A session is a signed JWT held in an HttpOnly cookie, so frontend JavaScript
 * never sees it. The token only identifies the user: role and account status
 * are read from the database on every request.
 *
 * `tv` is the user's token_version. Bumping that column ends every session the
 * user holds, which is how logout and deactivation take effect immediately.
 */

'use strict';

const jwt = require('jsonwebtoken');
const { jwtSecret, sessionDuration } = require('../config/security');

const COOKIE_NAME = 'cc_session';
const ALGORITHM = 'HS256';

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
  };
}

function signSession(user) {
  return jwt.sign({ uid: user.id, tv: user.token_version }, jwtSecret(), {
    algorithm: ALGORITHM,
    expiresIn: sessionDuration(),
  });
}

function verifySession(token) {
  return jwt.verify(token, jwtSecret(), { algorithms: [ALGORITHM] });
}

function setSessionCookie(res, user) {
  const token = signSession(user);
  const { exp } = jwt.decode(token);
  res.cookie(COOKIE_NAME, token, { ...cookieOptions(), maxAge: exp * 1000 - Date.now() });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, cookieOptions());
}

function readSessionCookie(req) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator !== -1 && part.slice(0, separator).trim() === COOKIE_NAME) {
      return part.slice(separator + 1).trim() || null;
    }
  }
  return null;
}

module.exports = {
  COOKIE_NAME,
  ALGORITHM,
  signSession,
  verifySession,
  setSessionCookie,
  clearSessionCookie,
  readSessionCookie,
};
