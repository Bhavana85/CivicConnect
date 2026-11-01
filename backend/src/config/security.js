/**
 * CivicConnect — security configuration
 *
 * There are no default or fallback secrets. A missing or weak value stops the
 * server at startup instead of letting it run with a guessable key.
 */

'use strict';

const MIN_SECRET_LENGTH = 32;
const WEAK_SECRET = /change|your[_-]|example|placeholder|redacted|secret_here|password/i;
const DEV_ORIGINS = [
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
];

function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH || WEAK_SECRET.test(secret)) {
    throw new Error(`JWT_SECRET must be set to a random value of at least ${MIN_SECRET_LENGTH} characters.`);
  }
  return secret;
}

function sessionDuration() {
  return process.env.JWT_EXPIRES_IN || '12h';
}

function allowedOrigins() {
  const configured = (process.env.FRONTEND_URL || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
  if (process.env.NODE_ENV === 'production') return configured;
  return [...new Set([...configured, ...DEV_ORIGINS])];
}

/** False unless TRUST_PROXY names the reverse proxy in front of this server. */
function trustProxySetting() {
  const value = (process.env.TRUST_PROXY || '').trim();
  if (!value) return false;
  return /^\d+$/.test(value) ? Number(value) : value;
}

/** Throws with a safe message when the environment is not fit to serve requests. */
function assertSecurityConfig() {
  if (process.env.NODE_ENV === 'test') {
    throw new Error('The server cannot run with NODE_ENV=test. In-memory data is for automated tests only.');
  }
  jwtSecret();
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be set.');
  }
  if (process.env.NODE_ENV === 'production') {
    const origins = allowedOrigins();
    if (origins.length === 0 || origins.some((origin) => !origin.startsWith('https://'))) {
      throw new Error('FRONTEND_URL must list the HTTPS frontend origin in production.');
    }
  }
}

module.exports = { jwtSecret, sessionDuration, allowedOrigins, trustProxySetting, assertSecurityConfig };
