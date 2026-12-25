/**
 * CivicConnect: email verification code storage
 *
 * Only a keyed hash of each code is stored. The rows double as the send log used for the
 * resend cooldown and the daily sending cap, so a failed send that the provider may have
 * delivered stays in the table (see emailVerification.js).
 */

'use strict';

const db = require('./db');

function rows() {
  if (!db.store.email_codes) db.store.email_codes = [];
  return db.store.email_codes;
}

let nextRowId = 0;

/**
 * Replaces any earlier unused code for the user with a new one. Returns the new row id.
 * A 'notice' row is only a send-log entry: it is born used, and it leaves real codes alone.
 */
async function createCode(userId, codeHash, expiresAt, purpose = 'verify_email') {
  const isCode = purpose === 'verify_email' || purpose === 'password_reset';
  if (db.isInMemory) {
    const now = new Date();
    if (isCode) {
      for (const row of rows()) if (row.user_id === userId && row.purpose === purpose && !row.used_at) row.used_at = now;
    }
    const row = {
      id: `ec-${++nextRowId}`, user_id: userId, purpose, code_hash: codeHash,
      expires_at: expiresAt, attempts: 0, used_at: isCode ? null : now, created_at: now,
    };
    rows().push(row);
    return row.id;
  }
  const result = await db.query(
    `WITH retired AS (
       UPDATE email_codes SET used_at = NOW()
       WHERE $4 AND user_id = $1 AND purpose = $5 AND used_at IS NULL
     )
     INSERT INTO email_codes (user_id, code_hash, expires_at, purpose, used_at)
     VALUES ($1, $2, $3, $5, CASE WHEN $4 THEN NULL ELSE NOW() END)
     RETURNING id`,
    [userId, codeHash, expiresAt, isCode, purpose],
  );
  return result.rows[0].id;
}

/** Makes every unused code of the user unusable (used when an account is re-registered). */
async function retireAllForUser(userId) {
  if (db.isInMemory) {
    const now = new Date();
    for (const row of rows()) if (row.user_id === userId && !row.used_at) row.used_at = now;
    return;
  }
  await db.query('UPDATE email_codes SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [userId]);
}

/** Deletes a code that was certainly not sent, so it does not use up the daily cap. */
async function removeCode(id) {
  if (db.isInMemory) {
    const list = rows();
    const index = list.findIndex((row) => row.id === id);
    if (index >= 0) list.splice(index, 1);
    return;
  }
  await db.query('DELETE FROM email_codes WHERE id = $1', [id]);
}

/** Keeps the row (it still counts as a send) but makes the code unusable. */
async function retireCode(id) {
  if (db.isInMemory) {
    const row = rows().find((r) => r.id === id);
    if (row) row.used_at = new Date();
    return;
  }
  await db.query('UPDATE email_codes SET used_at = NOW() WHERE id = $1', [id]);
}

/** Rows created since a time, all purposes unless one is given. */
async function countSince(since, purpose = null) {
  if (db.isInMemory) {
    return rows().filter((r) => new Date(r.created_at) >= since && (!purpose || r.purpose === purpose)).length;
  }
  const result = await db.query(
    'SELECT COUNT(*)::int AS n FROM email_codes WHERE created_at >= $1 AND ($2::text IS NULL OR purpose = $2)',
    [since, purpose],
  );
  return result.rows[0].n;
}

async function countForUserSince(userId, since, purpose = null) {
  if (db.isInMemory) {
    return rows().filter((r) => r.user_id === userId && new Date(r.created_at) >= since
      && (!purpose || r.purpose === purpose)).length;
  }
  const result = await db.query(
    'SELECT COUNT(*)::int AS n FROM email_codes WHERE user_id = $1 AND created_at >= $2 AND ($3::text IS NULL OR purpose = $3)',
    [userId, since, purpose],
  );
  return result.rows[0].n;
}

async function latestCreatedAt(userId) {
  if (db.isInMemory) {
    const mine = rows().filter((r) => r.user_id === userId);
    return mine.length ? new Date(Math.max(...mine.map((r) => new Date(r.created_at)))) : null;
  }
  const result = await db.query('SELECT MAX(created_at) AS at FROM email_codes WHERE user_id = $1', [userId]);
  return result.rows[0].at ? new Date(result.rows[0].at) : null;
}

/**
 * Counts a guess before the code is compared, so parallel guesses cannot exceed the limit.
 * Returns { id, code_hash } of the current code, or null when none can be tried
 * (missing, used, expired or out of attempts).
 */
async function claimAttempt(userId, maxAttempts, purpose = 'verify_email') {
  if (db.isInMemory) {
    const row = rows()
      .filter((r) => r.user_id === userId && r.purpose === purpose && !r.used_at)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
    if (!row || new Date(row.expires_at) <= new Date() || row.attempts >= maxAttempts) return null;
    row.attempts += 1;
    return { id: row.id, code_hash: row.code_hash };
  }
  const result = await db.query(
    `UPDATE email_codes SET attempts = attempts + 1
     WHERE id = (
       SELECT id FROM email_codes
       WHERE user_id = $1 AND purpose = $3 AND used_at IS NULL
         AND expires_at > NOW() AND attempts < $2
       ORDER BY created_at DESC LIMIT 1
     )
     RETURNING id, code_hash`,
    [userId, maxAttempts, purpose],
  );
  return result.rows[0] || null;
}

/** Uses the code up and marks the account's email as verified. */
async function markVerified(userId, codeId) {
  if (db.isInMemory) {
    const row = rows().find((r) => r.id === codeId);
    if (row) row.used_at = new Date();
    const user = db.store.users.find((u) => u.id === userId);
    if (user) {
      if (!user.email_verified_at) user.email_verified_at = new Date().toISOString();
      user.signup_pending = false;
    }
    return;
  }
  await db.query(
    `WITH used AS (
       UPDATE email_codes SET used_at = NOW() WHERE id = $1 AND user_id = $2 AND used_at IS NULL RETURNING user_id
     )
     UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()), signup_pending = FALSE
     WHERE id = $2 AND EXISTS (SELECT 1 FROM used)`,
    [codeId, userId],
  );
}

/**
 * Uses a code up. True only for the one caller that actually used it, so a code cannot be
 * spent twice by two requests at the same moment.
 */
async function useCode(id, userId) {
  if (db.isInMemory) {
    const row = rows().find((r) => r.id === id && r.user_id === userId);
    if (!row || row.used_at) return false;
    row.used_at = new Date();
    return true;
  }
  const result = await db.query(
    'UPDATE email_codes SET used_at = NOW() WHERE id = $1 AND user_id = $2 AND used_at IS NULL RETURNING id',
    [id, userId],
  );
  return result.rowCount === 1;
}

module.exports = {
  useCode,
  createCode, retireAllForUser, removeCode, retireCode, countSince, countForUserSince, latestCreatedAt,
  claimAttempt, markVerified,
};
