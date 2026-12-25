/**
 * CivicConnect — user data access
 *
 * The single place that reads and writes accounts and OTP state, so the auth
 * routes and middleware always see the current role and account status.
 */

'use strict';

const db = require('./db');

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER_COLUMNS = `id, full_name, email, phone, ward_number, area_type, preferred_lang,
  is_verified, role, is_active, token_version, email_verified_at, signup_pending, created_at`;

// Used only for the signed-in person's own record. ward_number and area_type are never shown to others.
function toPublicUser(user) {
  const {
    id, full_name, email, phone, ward_number, area_type, preferred_lang, is_verified, role, created_at,
    email_verified_at,
  } = user;
  return {
    id, full_name, email, phone, ward_number, area_type: area_type || null, preferred_lang, is_verified, role, created_at,
    email_verified: Boolean(email_verified_at),
  };
}

async function findById(id) {
  if (db.isInMemory) {
    return db.store.users.find((u) => u.id === id) || null;
  }
  if (typeof id !== 'string' || !UUID_REGEX.test(id)) return null;
  const result = await db.query(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  return result.rows[0] || null;
}

/** Includes password_hash: for credential checks only, never return it to a client. */
async function findByEmailWithHash(email) {
  if (db.isInMemory) {
    return db.store.users.find((u) => u.email.toLowerCase() === email) || null;
  }
  const result = await db.query(
    `SELECT ${USER_COLUMNS}, password_hash FROM users WHERE LOWER(email) = $1`,
    [email],
  );
  return result.rows[0] || null;
}

/**
 * Creates a citizen account for the sign-up flow. It is marked signup_pending until the
 * email is verified, which is the only state in which a later sign-up may replace it.
 */
async function createPendingCitizen({ full_name, email, phone, password_hash, ward_number, area_type, preferred_lang }) {
  if (db.isInMemory) {
    const store = db.store;
    if (store.users.some((u) => u.email.toLowerCase() === email || u.phone === phone)) {
      const duplicate = new Error('Duplicate account');
      duplicate.code = '23505';
      throw duplicate;
    }
    const user = {
      id: ++store.nextId, full_name, email, phone, password_hash, ward_number, area_type, preferred_lang,
      is_verified: false, role: 'citizen', is_active: true, token_version: 0, email_verified_at: null,
      signup_pending: true,
      created_at: new Date().toISOString(),
    };
    store.users.push(user);
    return user;
  }
  // The role is fixed here so a request body can never choose it.
  const result = await db.query(
    `INSERT INTO users (full_name, email, phone, password_hash, ward_number, preferred_lang, area_type, role, signup_pending)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'citizen', TRUE)
     RETURNING ${USER_COLUMNS}`,
    [full_name, email, phone, password_hash, ward_number, preferred_lang, area_type],
  );
  return result.rows[0];
}

/** True only for an active citizen account made by the sign-up flow that never verified its email. */
function isReplaceableSignup(user) {
  return Boolean(user)
    && user.role === 'citizen'
    && user.signup_pending === true
    && !user.email_verified_at
    && user.is_active !== false;
}

/**
 * Replaces the details of a never-verified sign-up (a second sign-up with the same email) and
 * ends every session it holds by raising token_version. The conditions are repeated in the
 * statement itself, so an existing, verified, government or admin account can never match,
 * even if the caller checked a moment too early. Returns the updated row, or null.
 */
async function replaceSignup(id, { full_name, phone, password_hash, ward_number, area_type, preferred_lang }) {
  if (db.isInMemory) {
    const user = db.store.users.find((u) => u.id === id);
    if (!isReplaceableSignup(user)) return null;
    if (db.store.users.some((u) => u.id !== id && u.phone === phone)) {
      const duplicate = new Error('Duplicate account');
      duplicate.code = '23505';
      throw duplicate;
    }
    Object.assign(user, { full_name, phone, password_hash, ward_number, area_type, preferred_lang });
    user.token_version += 1;
    return user;
  }
  const result = await db.query(
    `UPDATE users
     SET full_name = $2, phone = $3, password_hash = $4, ward_number = $5, preferred_lang = $6,
         area_type = $7, token_version = token_version + 1
     WHERE id = $1 AND role = 'citizen' AND signup_pending = TRUE
       AND email_verified_at IS NULL AND is_active = TRUE
     RETURNING ${USER_COLUMNS}`,
    [id, full_name, phone, password_hash, ward_number, preferred_lang, area_type],
  );
  return result.rows[0] || null;
}

/** Ends every session the user holds. */
async function bumpTokenVersion(id) {
  if (db.isInMemory) {
    const user = db.store.users.find((u) => u.id === id);
    if (user) user.token_version += 1;
    return;
  }
  await db.query('UPDATE users SET token_version = token_version + 1 WHERE id = $1', [id]);
}

/**
 * Sets a new password after a successful email-code reset. It ends every session (token_version),
 * and marks the email as verified, since the person has just proved they can read it. The
 * conditions are in the statement itself, so a government or admin account, a deactivated one
 * or a never-verified sign-up can never be changed here. Returns the updated row, or null.
 */
async function resetCitizenPassword(id, passwordHash) {
  if (db.isInMemory) {
    const user = db.store.users.find((u) => u.id === id);
    if (!user || user.role !== 'citizen' || user.is_active === false || user.signup_pending === true) return null;
    user.password_hash = passwordHash;
    user.token_version += 1;
    if (!user.email_verified_at) user.email_verified_at = new Date().toISOString();
    return user;
  }
  const result = await db.query(
    `UPDATE users
     SET password_hash = $2, token_version = token_version + 1,
         email_verified_at = COALESCE(email_verified_at, NOW())
     WHERE id = $1 AND role = 'citizen' AND is_active = TRUE AND signup_pending = FALSE
     RETURNING ${USER_COLUMNS}`,
    [id, passwordHash],
  );
  return result.rows[0] || null;
}

// ── Profile page ─────────────────────────────────────────────────────────────

/** For checking the current password only: never return it to a client. */
async function findPasswordHash(id) {
  if (db.isInMemory) return db.store.users.find((u) => u.id === id)?.password_hash || null;
  const result = await db.query('SELECT password_hash FROM users WHERE id = $1', [id]);
  return result.rows[0]?.password_hash || null;
}

/**
 * Sets a new password and ends every session (token_version). It only applies while the old hash
 * is still the stored one, so two changes at once cannot both succeed. Returns the row, or null.
 */
async function changePassword(id, oldHash, newHash) {
  if (db.isInMemory) {
    const user = db.store.users.find((u) => u.id === id);
    if (!user || user.password_hash !== oldHash || user.is_active === false) return null;
    user.password_hash = newHash;
    user.token_version += 1;
    return user;
  }
  const result = await db.query(
    `UPDATE users SET password_hash = $3, token_version = token_version + 1
     WHERE id = $1 AND password_hash = $2 AND is_active = TRUE
     RETURNING ${USER_COLUMNS}`,
    [id, oldHash, newHash],
  );
  return result.rows[0] || null;
}

/** A citizen's own ward or sector. Government and admin rows can never match. */
async function updateCitizenArea(id, area_type, ward_number) {
  if (db.isInMemory) {
    const user = db.store.users.find((u) => u.id === id);
    if (!user || user.role !== 'citizen' || user.is_active === false) return null;
    Object.assign(user, { area_type, ward_number });
    return user;
  }
  const result = await db.query(
    `UPDATE users SET area_type = $2, ward_number = $3
     WHERE id = $1 AND role = 'citizen' AND is_active = TRUE
     RETURNING ${USER_COLUMNS}`,
    [id, area_type, ward_number],
  );
  return result.rows[0] || null;
}

// ── Residency OTP ────────────────────────────────────────────────────────────

async function saveOtp(userId, otpHash, expiresAt) {
  if (db.isInMemory) {
    const rows = db.store.residency_verifications;
    const existing = rows.find((r) => r.user_id === userId);
    const fields = {
      otp_hash: otpHash, otp_expires_at: expiresAt, otp_attempts: 0, status: 'pending',
    };
    if (existing) Object.assign(existing, fields);
    else rows.push({ user_id: userId, method: 'otp_phone', ...fields });
    return;
  }
  await db.query(
    `INSERT INTO residency_verifications (user_id, method, otp_hash, otp_expires_at, otp_attempts, status)
     VALUES ($1, 'otp_phone', $2, $3, 0, 'pending')
     ON CONFLICT (user_id) DO UPDATE
       SET otp_hash = EXCLUDED.otp_hash, otp_expires_at = EXCLUDED.otp_expires_at,
           otp_attempts = 0, status = 'pending', reviewed_at = NULL`,
    [userId, otpHash, expiresAt],
  );
}

async function clearOtp(userId) {
  if (db.isInMemory) {
    const row = db.store.residency_verifications.find((r) => r.user_id === userId);
    if (row) Object.assign(row, { otp_hash: null, otp_expires_at: null });
    return;
  }
  await db.query(
    'UPDATE residency_verifications SET otp_hash = NULL, otp_expires_at = NULL WHERE user_id = $1',
    [userId],
  );
}

/**
 * Counts an attempt before the code is compared, so parallel guesses cannot
 * exceed the limit. Returns the stored hash, or null when no attempt is allowed
 * because the code is missing, expired or out of attempts.
 */
async function claimOtpAttempt(userId, maxAttempts) {
  if (db.isInMemory) {
    const row = db.store.residency_verifications.find((r) => r.user_id === userId);
    if (!row || row.status !== 'pending' || !row.otp_hash) return null;
    if (new Date(row.otp_expires_at) <= new Date() || row.otp_attempts >= maxAttempts) return null;
    row.otp_attempts += 1;
    return row.otp_hash;
  }
  const result = await db.query(
    `UPDATE residency_verifications SET otp_attempts = otp_attempts + 1
     WHERE user_id = $1 AND status = 'pending' AND otp_hash IS NOT NULL
       AND otp_expires_at > NOW() AND otp_attempts < $2
     RETURNING otp_hash`,
    [userId, maxAttempts],
  );
  return result.rows[0]?.otp_hash || null;
}

async function markResidencyVerified(userId) {
  if (db.isInMemory) {
    const row = db.store.residency_verifications.find((r) => r.user_id === userId);
    if (row) Object.assign(row, { status: 'approved', otp_hash: null, otp_expires_at: null });
    const user = db.store.users.find((u) => u.id === userId);
    if (user) user.is_verified = true;
    return;
  }
  await db.query(
    `WITH approved AS (
       UPDATE residency_verifications
       SET status = 'approved', otp_hash = NULL, otp_expires_at = NULL, reviewed_at = NOW()
       WHERE user_id = $1 RETURNING user_id
     )
     UPDATE users SET is_verified = TRUE WHERE id IN (SELECT user_id FROM approved)`,
    [userId],
  );
}

module.exports = {
  toPublicUser,
  findById,
  findByEmailWithHash,
  createPendingCitizen,
  isReplaceableSignup,
  replaceSignup,
  bumpTokenVersion,
  resetCitizenPassword,
  findPasswordHash,
  changePassword,
  updateCitizenArea,
  saveOtp,
  clearOtp,
  claimOtpAttempt,
  markResidencyVerified,
};
