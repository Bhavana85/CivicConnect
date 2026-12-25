/**
 * CivicConnect: Forgot password for citizen accounts
 *
 * Rules, all enforced here on the server:
 *  - Asking for a reset always gets the same answer (202) whatever the email is: unknown,
 *    citizen, officer, administrator, deactivated, or a sign-up that never verified its email.
 *    Only a verified or older, active citizen account is ever sent a code. Officers and
 *    administrators are deliberately left out (their password is not changed by anything that
 *    arrives by email); they get the same reply and no email.
 *  - Whether email is set up and whether today's caps are reached is checked BEFORE the
 *    account is looked up, so those errors are the same for every address too.
 *  - The work after that (look up, throttle, create the code, send) happens after the reply
 *    has been sent, so the reply takes the same time for every address, and a send failure
 *    is never shown. Failures are logged with an error code only: no address, no code.
 *  - A code is 6 digits, valid 10 minutes, usable once, 5 guesses. It has its own purpose
 *    ('password_reset') and its hash is bound to that purpose, so a verification code can
 *    never reset a password and a reset code can never verify an email.
 *  - Limits: the shared resend cooldown and hourly limit, at most 3 reset emails per account
 *    per day, EMAIL_RESET_DAILY_CAP reset emails per day for the whole site (default 10), and
 *    the overall EMAIL_DAILY_CAP.
 *  - A correct code sets the new password, ends every session of the account, cancels its
 *    other codes and marks the email verified (the person just proved they can read it).
 *    It does not sign anyone in. A "your password was changed" email is then sent; if that
 *    fails the reset has still happened.
 */

'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const emailSender = require('./emailSender');
const verification = require('./emailVerification');
const { passwordResetCodeMessage, passwordChangedMessage } = require('./emailMessages');
const codes = require('../models/emailCodeStore');
const userStore = require('../models/userStore');
const { EMAIL_CODE, EMAIL_RESET, emailDailyCap, emailResetDailyCap } = require('../config/limits');

const { VerificationError } = verification;
const BCRYPT_COST = 12;
const PURPOSE = 'password_reset';

const NOT_CONFIGURED_MESSAGE =
  'Password reset is not available right now because email sending is not set up. Please try again later.';

const genericFailure = () => new VerificationError(
  400, 'PASSWORD_RESET_FAILED',
  'That did not work. Check the email address and the code, or ask for a new code.',
);

/** Only these accounts can be reset by email. */
function canReset(user) {
  return Boolean(user)
    && user.role === 'citizen'
    && user.is_active !== false
    && user.signup_pending !== true;
}

// Work done after the reply, tracked so tests (and shutdown) can wait for it.
const inFlight = new Set();
function track(promise) {
  inFlight.add(promise);
  promise.finally(() => inFlight.delete(promise));
  return promise;
}
async function idle() {
  while (inFlight.size) await Promise.allSettled([...inFlight]);
}

/** Logs a failure without anything that identifies the person or the code. */
function logFailure(what, err) {
  const code = err instanceof emailSender.EmailSendError ? err.code : (err && (err.code || err.name)) || 'ERROR';
  console.error(`${what}: ${code}`);
}

/**
 * Throws unless a reset email could be sent at all right now. It does not look at the
 * account, so the answer is the same for every address.
 */
async function assertCanAccept(now = new Date()) {
  if (!verification.isAvailable()) throw new VerificationError(503, 'EMAIL_NOT_CONFIGURED', NOT_CONFIGURED_MESSAGE);
  const dayStart = verification.startOfUtcDay(now);
  if ((await codes.countSince(dayStart)) >= emailDailyCap()
      || (await codes.countSince(dayStart, PURPOSE)) >= emailResetDailyCap()) {
    throw new VerificationError(503, 'PASSWORD_RESET_DAILY_CAP',
      'We have reached today\'s limit for password reset emails. Please try again tomorrow.');
  }
}

/** Looks the account up and, if it can be reset and is not throttled, emails it a code. */
async function sendResetCode(email, now = new Date()) {
  const user = email ? await userStore.findByEmailWithHash(email) : null;
  if (!canReset(user)) return;
  if (await verification.isThrottled(user, now)) return;
  const sentToday = await codes.countForUserSince(user.id, verification.startOfUtcDay(now), PURPOSE);
  if (sentToday >= EMAIL_RESET.perAccountPerDay) return;
  await assertCanAccept(now); // the caps may have been reached since the reply

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const id = await codes.createCode(
    user.id,
    verification.hashCode(user.id, code, PURPOSE),
    new Date(now.getTime() + EMAIL_CODE.ttlMs),
    PURPOSE,
  );
  try {
    await emailSender.sendEmail({
      to: user.email,
      message: passwordResetCodeMessage({
        code, minutes: EMAIL_CODE.ttlMs / 60000, lang: user.preferred_lang === 'kn' ? 'kn' : 'en',
      }),
    });
  } catch (err) {
    // A send that certainly did not happen does not use up the caps; an uncertain one stays counted.
    if (err instanceof emailSender.EmailSendError && !err.maybeDelivered) await codes.removeCode(id);
    else await codes.retireCode(id);
    throw err;
  }
}

/**
 * Called by the route after the checks that are the same for everyone. Returns at once;
 * the rest happens in the background and never throws.
 */
function requestReset(email, now = new Date()) {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  track(sendResetCode(normalized, now).catch((err) => logFailure('Password reset email not sent', err)));
}

/** Best effort: tell the owner that the password changed. Never affects the reset. */
async function sendChangedNotice(user, now = new Date()) {
  try {
    await verification.assertCanSend(now);
  } catch (err) {
    return logFailure('Password changed email skipped', err);
  }
  let id;
  try {
    id = await codes.createCode(user.id, '', new Date(now.getTime() + EMAIL_CODE.ttlMs), 'notice');
    await emailSender.sendEmail({
      to: user.email,
      message: passwordChangedMessage({ lang: user.preferred_lang === 'kn' ? 'kn' : 'en' }),
    });
  } catch (err) {
    if (id && err instanceof emailSender.EmailSendError && !err.maybeDelivered) {
      await codes.removeCode(id).catch(() => {});
    }
    logFailure('Password changed email not sent', err);
  }
}

/**
 * Checks the code and sets the new password. The caller has already checked the password
 * against the policy, so a weak password never uses up a guess. Every failure (unknown
 * email, account that cannot be reset, wrong, used, expired or out-of-attempts code) gives
 * the same error.
 */
async function resetPassword({ email, code, password }) {
  if (!verification.codeSecret()) throw genericFailure();
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const found = normalized ? await userStore.findByEmailWithHash(normalized) : null;
  const eligible = canReset(found);
  const claimed = eligible ? await codes.claimAttempt(found.id, EMAIL_CODE.maxAttempts, PURPOSE) : null;

  const expected = claimed ? Buffer.from(claimed.code_hash, 'hex') : null;
  const actual = Buffer.from(verification.hashCode(eligible ? found.id : 'none', code, PURPOSE), 'hex');
  const codeOk = Boolean(expected) && expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!eligible || !codeOk) throw genericFailure();

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  if (!(await codes.useCode(claimed.id, found.id))) throw genericFailure();
  const updated = await userStore.resetCitizenPassword(found.id, passwordHash);
  if (!updated) throw genericFailure();
  await codes.retireAllForUser(found.id);

  track(sendChangedNotice(updated).catch((err) => logFailure('Password changed email failed', err)));
}

/**
 * After a signed-in password change: cancels unused emailed codes and, for a verified address,
 * sends the "password changed" email in the background. Never throws: the password has changed.
 */
async function afterPasswordChange(user) {
  try {
    await codes.retireAllForUser(user.id);
  } catch (err) {
    logFailure('Old codes not cancelled', err);
  }
  if (!user.email_verified_at) return;
  track(sendChangedNotice(user).catch((err) => logFailure('Password changed email failed', err)));
}

module.exports = { afterPasswordChange, assertCanAccept, requestReset, resetPassword, idle, canReset };
