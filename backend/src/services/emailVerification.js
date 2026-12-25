/**
 * CivicConnect: email verification for citizen accounts
 *
 * Rules, all enforced here on the server:
 *  - A code always goes to the email on the account, never to an address taken from a
 *    request that has not proved who it is, so this cannot be used to mail arbitrary people.
 *  - 6 digits, valid for 10 minutes, usable once, 5 guesses. A new code replaces the old one.
 *  - Only a keyed hash is stored, keyed with EMAIL_CODE_SECRET (not the JWT secret). The code
 *    is never returned to the browser or logged. Without the secret, email counts as not set up.
 *  - Verifying needs either a signed-in session or the account's password. Every way of
 *    failing gives the same answer, so the page cannot be used to find out which emails
 *    have accounts. Guesses are limited per code, per account and per address.
 *  - A resend cooldown, an hourly limit per user and a daily cap for the whole site protect
 *    the user and the EmailJS monthly quota.
 *  - If sending is not set up or fails the request fails with a clear error. There is no
 *    fallback that skips verification.
 */

'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const emailSender = require('./emailSender');
const { verificationCodeMessage, accountNoticeMessage } = require('./emailMessages');
const codes = require('../models/emailCodeStore');
const userStore = require('../models/userStore');
const { EMAIL_CODE, emailDailyCap } = require('../config/limits');

const BCRYPT_COST = 12;
const MIN_SECRET_LENGTH = 32;

class VerificationError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const NOT_CONFIGURED_MESSAGE =
  'Email verification is not available right now because email sending is not set up. Please try again later.';

const genericFailure = () => new VerificationError(
  400, 'EMAIL_VERIFY_FAILED',
  'That did not work. Check your details and the code, or ask for a new code.',
);

/** The secret used to hash codes. Missing or too short means email is treated as not configured. */
function codeSecret(env = process.env) {
  const value = typeof env.EMAIL_CODE_SECRET === 'string' ? env.EMAIL_CODE_SECRET.trim() : '';
  return value.length >= MIN_SECRET_LENGTH ? value : null;
}

const isAvailable = () => emailSender.isConfigured() && codeSecret() !== null;

// The hash is bound to the purpose as well as the user, so a code for one purpose can never
// match a code of another. Verification codes keep the original input, so codes already
// issued before the reset feature existed still work.
function hashCode(userId, code, purpose = 'verify_email') {
  const secret = codeSecret();
  if (!secret) throw new VerificationError(503, 'EMAIL_NOT_CONFIGURED', NOT_CONFIGURED_MESSAGE);
  const key = crypto.createHmac('sha256', secret).update('civicconnect-email-code-v1').digest();
  const input = purpose === 'verify_email' ? `${userId}:${code}` : `${purpose}:${userId}:${code}`;
  return crypto.createHmac('sha256', key).update(input).digest('hex');
}

function startOfUtcDay(now) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

let dummyHash = null;
function getDummyHash() {
  if (!dummyHash) dummyHash = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), BCRYPT_COST);
  return dummyHash;
}

/** Throws unless email can be sent right now at all (setup and the site-wide daily cap). */
async function assertCanSend(now = new Date()) {
  if (!isAvailable()) throw new VerificationError(503, 'EMAIL_NOT_CONFIGURED', NOT_CONFIGURED_MESSAGE);
  if ((await codes.countSince(startOfUtcDay(now))) >= emailDailyCap()) {
    throw new VerificationError(503, 'EMAIL_DAILY_CAP',
      'We have reached today\'s limit for verification emails. Please try again tomorrow.');
  }
}

/** Per-user cooldown and hourly limit. Returns the error that would be thrown, or null. */
async function throttleFor(user, now = new Date()) {
  const last = await codes.latestCreatedAt(user.id);
  if (last) {
    const wait = Math.ceil((last.getTime() + EMAIL_CODE.cooldownMs - now.getTime()) / 1000);
    if (wait > 0) {
      return new VerificationError(429, 'EMAIL_COOLDOWN', 'Please wait before asking for another code.',
        { retry_after_seconds: wait });
    }
  }
  const lastHour = await codes.countForUserSince(user.id, new Date(now.getTime() - 60 * 60 * 1000));
  if (lastHour >= EMAIL_CODE.perUserPerHour) {
    return new VerificationError(429, 'EMAIL_HOURLY_LIMIT', 'Too many emails requested. Please try again in an hour.',
      { retry_after_seconds: 3600 });
  }
  return null;
}

const isThrottled = async (user, now) => (await throttleFor(user, now)) !== null;

/** Sends a verification code ('code') or an "account already exists" notice ('notice'). */
async function deliver(user, kind, now = new Date()) {
  const blocked = await throttleFor(user, now);
  if (blocked) throw blocked;
  await assertCanSend(now);

  const isCode = kind === 'code';
  const lang = user.preferred_lang === 'kn' ? 'kn' : 'en';
  const code = isCode ? String(crypto.randomInt(0, 1000000)).padStart(6, '0') : null;
  const id = await codes.createCode(
    user.id,
    isCode ? hashCode(user.id, code) : '',
    new Date(now.getTime() + EMAIL_CODE.ttlMs),
    isCode ? 'verify_email' : 'notice',
  );
  const message = isCode
    ? verificationCodeMessage({ code, minutes: EMAIL_CODE.ttlMs / 60000, lang })
    : accountNoticeMessage({ lang });

  try {
    await emailSender.sendEmail({ to: user.email, message });
  } catch (err) {
    // A send that certainly did not happen must not use up the daily cap; an uncertain one stays counted.
    if (err instanceof emailSender.EmailSendError && !err.maybeDelivered) await codes.removeCode(id);
    else await codes.retireCode(id);
    if (!(err instanceof emailSender.EmailSendError)) console.error('Unexpected email error:', err.message);
    if (err instanceof emailSender.EmailSendError && err.code === 'NOT_CONFIGURED') {
      throw new VerificationError(503, 'EMAIL_NOT_CONFIGURED', NOT_CONFIGURED_MESSAGE);
    }
    throw new VerificationError(502, 'EMAIL_SEND_FAILED',
      'We could not send the email. Please try again in a few minutes.');
  }
  return { resend_after_seconds: EMAIL_CODE.cooldownMs / 1000, expires_in_minutes: EMAIL_CODE.ttlMs / 60000 };
}

function assertNeedsVerification(user) {
  if (user.role !== 'citizen') {
    throw new VerificationError(400, 'EMAIL_NOT_REQUIRED', 'Email verification is only for citizen accounts.');
  }
  if (user.email_verified_at) {
    throw new VerificationError(409, 'EMAIL_ALREADY_VERIFIED', 'Your email is already verified.');
  }
}

/** Sends a code to the signed-in citizen's own email. */
async function requestCode(user, now = new Date()) {
  assertNeedsVerification(user);
  await assertCanSend(now);
  return deliver(user, 'code', now);
}

const sendCodeTo = (user, now) => deliver(user, 'code', now);
const sendNotice = (user, now) => deliver(user, 'notice', now);

/**
 * Checks an email and password for the verification page when nobody is signed in.
 * Any problem (no such account, wrong password, not a citizen, already verified) gives the
 * same generic failure, and a password is always compared so the timing does not differ.
 */
async function authenticateForVerification(email, password) {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const user = normalized && typeof password === 'string' ? await userStore.findByEmailWithHash(normalized) : null;
  const eligible = user && user.role === 'citizen' && user.is_active !== false && !user.email_verified_at;
  const matches = await bcrypt.compare(typeof password === 'string' ? password : '', eligible ? user.password_hash : getDummyHash());
  if (!eligible || !matches) throw genericFailure();
  return user;
}

/** Counts a guess, then checks the code. Used by both ways of verifying. */
async function checkSubmittedCode(user, submitted) {
  if (!codeSecret()) throw genericFailure(); // no secret, so no code can exist
  const claimed = await codes.claimAttempt(user.id, EMAIL_CODE.maxAttempts);
  const expected = claimed ? Buffer.from(claimed.code_hash, 'hex') : null;
  const actual = Buffer.from(hashCode(user.id, submitted), 'hex');
  const matches = expected && expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!matches) throw genericFailure();
  await codes.markVerified(user.id, claimed.id);
}

/** Signed-in citizen enters the code. */
async function verifyCode(user, submitted) {
  assertNeedsVerification(user);
  await checkSubmittedCode(user, submitted);
}

/**
 * Nobody is signed in: the account's password is required together with the email and code.
 * The guess is counted before the password is compared, so a wrong password also uses an
 * attempt of the current code.
 */
async function verifyWithCredentials({ email, password, code }) {
  if (!codeSecret()) throw genericFailure();
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const found = normalized ? await userStore.findByEmailWithHash(normalized) : null;
  const eligible = found && found.role === 'citizen' && found.is_active !== false && !found.email_verified_at;
  const claimed = eligible ? await codes.claimAttempt(found.id, EMAIL_CODE.maxAttempts) : null;
  const passwordOk = await bcrypt.compare(
    typeof password === 'string' ? password : '', eligible ? found.password_hash : getDummyHash());
  const expected = claimed ? Buffer.from(claimed.code_hash, 'hex') : null;
  const actual = Buffer.from(eligible ? hashCode(found.id, code) : '00', 'hex');
  const codeOk = expected && expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!eligible || !passwordOk || !codeOk) throw genericFailure();
  await codes.markVerified(found.id, claimed.id);
  return userStore.findById(found.id);
}

module.exports = {
  VerificationError,
  codeSecret,
  isAvailable,
  assertCanSend,
  isThrottled,
  requestCode,
  sendCodeTo,
  sendNotice,
  authenticateForVerification,
  verifyCode,
  verifyWithCredentials,
  hashCode,
  startOfUtcDay,
  getDummyHash,
};
