/**
 * CivicConnect — password policy
 *
 * Applied when a password is set, not at sign-in, so accounts created under an
 * older policy can still log in.
 */

'use strict';

const MAX_PASSWORD_BYTES = 72; // bcrypt ignores anything longer

function validatePassword(password) {
  const value = typeof password === 'string' ? password : '';
  if (value.trim().length === 0) {
    return 'Password is required.';
  }
  if (value.length < 8 || Buffer.byteLength(value) > MAX_PASSWORD_BYTES) {
    return `Password must be between 8 and ${MAX_PASSWORD_BYTES} characters.`;
  }
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value) || !/[^A-Za-z0-9]/.test(value)) {
    return 'Password must contain letters, numbers, and special characters.';
  }
  return null;
}

module.exports = { validatePassword };
