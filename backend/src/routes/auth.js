const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const userStore = require('../models/userStore');
const otpDelivery = require('../services/otpDelivery');
const emailVerification = require('../services/emailVerification');
const signup = require('../services/signup');
const passwordReset = require('../services/passwordReset');
const { validatePassword } = require('../services/passwordPolicy');
const { EMAIL_DOMAIN_ERROR, canSignUp, canSignIn } = require('../services/emailDomain');
const { authMiddleware, optionalAuth, resolveSession } = require('../middleware/authMiddleware');
const { SECTION_ROLES, permissionsFor } = require('../middleware/permissions');
const { setSessionCookie, clearSessionCookie, readSessionCookie } = require('../services/session');
const { AREA_TYPES, AREA_NUMBER } = require('../config/limits');

const router = express.Router();

const BCRYPT_COST = 12;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const FIFTEEN_MINUTES = 15 * 60 * 1000;

const PHONE_PATTERN = /^\d{10}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_PATTERN = /^\d{6}$/;

// ── Rate limits ──────────────────────────────────────────────────────────────
const tooManyLogins = { error: 'Too many failed sign-in attempts. Please try again in 15 minutes.' };

const loginIpLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 30,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: tooManyLogins,
});

const loginAccountLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 5,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `login:${normalizeEmail(req.body?.identifier)}`,
  message: tooManyLogins,
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many registration attempts. Please try again later.' },
});

const otpRequestLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `otp-request:${req.user.id}`,
  message: { error: 'Too many OTP requests. Please wait 15 minutes.' },
});

const otpVerifyLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `otp-verify:${req.user.id}`,
  message: { error: 'Too many verification attempts. Please wait 15 minutes.' },
});

// Verifying an email without a session is open to anyone who knows an address, so failures
// are counted per address and per client. Signed-in users skip these (the code has its own
// attempt limit).
const tooManyVerifications = { error: 'Too many attempts. Please try again in 15 minutes.', code: 'EMAIL_VERIFY_LIMITED' };
const verifyIpLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES, max: 30, skipSuccessfulRequests: true,
  standardHeaders: true, legacyHeaders: false, message: tooManyVerifications,
});
const verifyAccountLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES, max: 8, skipSuccessfulRequests: true,
  standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `email-verify:${normalizeEmail(req.body?.email)}`,
  message: tooManyVerifications,
});
// Forgot password is also open to anyone who knows an address. The forgot limiters count every
// request (not only failures), so they cannot be used to mail someone over and over. The
// reset limiters count only failures, like verification.
const tooManyResets = { error: 'Too many attempts. Please try again in 15 minutes.', code: 'PASSWORD_RESET_LIMITED' };
const forgotIpLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES, max: 10,
  standardHeaders: true, legacyHeaders: false, message: tooManyResets,
});
const forgotEmailLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES, max: 3,
  standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `password-forgot:${normalizeEmail(req.body?.email)}`,
  message: tooManyResets,
});
const resetIpLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES, max: 30, skipSuccessfulRequests: true,
  standardHeaders: true, legacyHeaders: false, message: tooManyResets,
});
const resetEmailLimiter = rateLimit({
  windowMs: FIFTEEN_MINUTES, max: 8, skipSuccessfulRequests: true,
  standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `password-reset:${normalizeEmail(req.body?.email)}`,
  message: tooManyResets,
});
const unlessSignedIn = (limiter) => (req, res, next) => (req.user ? next() : limiter(req, res, next));

// Changing your own password, keyed by account: a stolen session cannot guess the current
// password quickly, and repeated changes cannot use up the daily email quota.
const passwordChangeLimit = (max, windowMs, options) => rateLimit({
  windowMs, max, ...options,
  standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `password-change:${req.user.id}`,
  message: { error: 'Too many password change attempts. Please try again later.', code: 'PASSWORD_CHANGE_LIMITED' },
});
const passwordGuessLimiter = passwordChangeLimit(5, FIFTEEN_MINUTES, { skipSuccessfulRequests: true });
const passwordChangesPerDayLimiter = passwordChangeLimit(3, 24 * 60 * 60 * 1000, { skipFailedRequests: true });

// ── Validation ───────────────────────────────────────────────────────────────
function normalizePhone(phone) {
  return String(phone ?? '').replace(/\D/g, '');
}

function validatePhoneNumber(phone) {
  const normalized = normalizePhone(phone);
  return PHONE_PATTERN.test(normalized) ? null : 'Phone number must be exactly 10 digits.';
}

/** The same rule at sign-up and on the profile page. Returns the error body, or null. */
function areaError(area_type, ward_number) {
  if (!AREA_TYPES.includes(area_type)) {
    return { error: 'Choose Ward or Sector.', code: 'AREA_TYPE_REQUIRED' };
  }
  if (!Number.isInteger(ward_number) || ward_number < AREA_NUMBER.min || ward_number > AREA_NUMBER.max) {
    return {
      error: `Enter your ward or sector number as a whole number from ${AREA_NUMBER.min} to ${AREA_NUMBER.max}.`,
      code: 'AREA_NUMBER_INVALID', min: AREA_NUMBER.min, max: AREA_NUMBER.max,
    };
  }
  return null;
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function validateEmail(email) {
  const normalized = normalizeEmail(email);
  return normalized.length <= 254 && EMAIL_PATTERN.test(normalized)
    ? null
    : 'Please enter a valid email address.';
}

// Compared when an account does not exist, so response time does not reveal which emails are registered.
let dummyHash = null;
function getDummyHash() {
  if (!dummyHash) dummyHash = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), BCRYPT_COST);
  return dummyHash;
}

// ── POST /api/auth/register ───────────────────────────────────────────────────
// Never signs the user in and never reveals whether the email already has an account. The
// citizen enters the emailed code, with their password, on the verification page (see
// services/signup.js for what happens to new, unverified and existing emails).
const SIGNUP_ANSWER = 'If this email address can be used, we have sent a message to it. '
  + 'Enter the 6-digit code from that message on the next page to finish creating your account.';

router.post('/register', registerLimiter, async (req, res) => {
  const { full_name, email, phone, password, area_type, ward_number, preferred_lang } = req.body ?? {};
  if (!full_name || !email || !phone || !password) {
    return res.status(400).json({ error: 'full_name, email, phone, and password are required.' });
  }

  const emailError = validateEmail(email);
  if (emailError) {
    return res.status(400).json({ error: emailError });
  }
  if (!canSignUp(email)) return res.status(400).json(EMAIL_DOMAIN_ERROR);

  const normalizedPhone = normalizePhone(phone);
  const phoneError = validatePhoneNumber(normalizedPhone);
  if (phoneError) {
    return res.status(400).json({ error: phoneError });
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    return res.status(400).json({ error: passwordError });
  }

  // Checked before the email is looked up, so the answer never depends on whether it has an account.
  const badArea = areaError(area_type, ward_number);
  if (badArea) return res.status(400).json(badArea);

  try {
    await signup.signUp({
      full_name: String(full_name).trim(),
      email: normalizeEmail(email),
      phone: normalizedPhone,
      password_hash: await bcrypt.hash(password, BCRYPT_COST),
      area_type,
      ward_number,
      preferred_lang: preferred_lang === 'kn' ? 'kn' : 'en',
    });
    res.status(202).json({ message: SIGNUP_ANSWER });
  } catch (err) {
    if (err instanceof emailVerification.VerificationError) {
      return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    }
    console.error('Registration failed:', err.message);
    res.status(500).json({ error: 'Registration failed.' });
  }
});

// ── POST /api/auth/login ──────────────────────────────────────────────────────
// Citizens use the Citizen section. Officers and Senior Administrators both use
// the Government section; the account's stored role decides what each may do.
router.post('/login', loginIpLimiter, loginAccountLimiter, async (req, res) => {
  const { identifier, password, roleType = 'citizen' } = req.body ?? {};

  if (typeof identifier !== 'string' || typeof password !== 'string' || !identifier || !password) {
    return res.status(400).json({ error: 'Identifier and password are required.' });
  }

  const allowedRoles = Object.hasOwn(SECTION_ROLES, roleType) ? SECTION_ROLES[roleType] : null;
  if (!allowedRoles) {
    return res.status(400).json({ error: 'Invalid role type.' });
  }
  // Decided from the text alone, before any account is looked up.
  if (!canSignIn(identifier)) return res.status(400).json(EMAIL_DOMAIN_ERROR);

  try {
    const user = await userStore.findByEmailWithHash(normalizeEmail(identifier));
    const candidate = user && allowedRoles.includes(user.role) ? user : null;
    const matches = await bcrypt.compare(password, candidate?.password_hash ?? getDummyHash());

    if (!candidate || !matches) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    if (!candidate.is_active) {
      return res.status(403).json({ error: 'This account has been deactivated.' });
    }

    setSessionCookie(res, candidate);
    res.json({ user: userStore.toPublicUser(candidate), permissions: permissionsFor(candidate.role) });
  } catch (err) {
    console.error('Login failed:', err.message);
    res.status(500).json({ error: 'Login failed.' });
  }
});

// ── POST /api/auth/logout ─────────────────────────────────────────────────────
router.post('/logout', async (req, res) => {
  try {
    const token = readSessionCookie(req);
    const user = token ? await resolveSession(token) : null;
    if (user) await userStore.bumpTokenVersion(user.id);
    clearSessionCookie(res);
    res.json({ message: 'Signed out.' });
  } catch (err) {
    console.error('Logout failed:', err.message);
    clearSessionCookie(res);
    res.status(503).json({ error: 'Could not end the session on the server.' });
  }
});

// ── GET /api/auth/me ──────────────────────────────────────────────────────────
router.get('/me', authMiddleware, (req, res) => {
  res.json({ user: userStore.toPublicUser(req.user), permissions: permissionsFor(req.user.role) });
});

// ── PATCH /api/auth/profile/area ──────────────────────────────────────────────
// A citizen's own ward or sector. The account comes from the session, never from the request.
router.patch('/profile/area', authMiddleware, async (req, res) => {
  if (req.user.role !== 'citizen') {
    return res.status(403).json({ error: 'Only citizen accounts have a ward or sector.', code: 'CITIZENS_ONLY' });
  }
  const { area_type, ward_number } = req.body ?? {};
  const badArea = areaError(area_type, ward_number);
  if (badArea) return res.status(400).json(badArea);
  try {
    const updated = await userStore.updateCitizenArea(req.user.id, area_type, ward_number);
    if (!updated) return res.status(404).json({ error: 'Account not found.' });
    res.json({ user: userStore.toPublicUser(updated) });
  } catch (err) {
    console.error('Profile update failed:', err.message);
    res.status(500).json({ error: 'Could not save your ward or sector.' });
  }
});

// ── POST /api/auth/password/change ────────────────────────────────────────────
// For any signed-in account. It ends every other session and renews this one. A wrong current
// password is a 400, so the interface does not mistake it for an ended session.
router.post('/password/change', authMiddleware, passwordGuessLimiter, passwordChangesPerDayLimiter, async (req, res) => {
  const { current_password, new_password } = req.body ?? {};
  if (typeof current_password !== 'string' || !current_password || typeof new_password !== 'string' || !new_password) {
    return res.status(400).json({ error: 'Enter your current password and a new one.', code: 'PASSWORD_FIELDS_REQUIRED' });
  }
  const passwordError = validatePassword(new_password);
  if (passwordError) return res.status(400).json({ error: passwordError, code: 'PASSWORD_WEAK' });

  try {
    const oldHash = await userStore.findPasswordHash(req.user.id);
    if (!oldHash || !(await bcrypt.compare(current_password, oldHash))) {
      return res.status(400).json({ error: 'Your current password is not correct.', code: 'CURRENT_PASSWORD_WRONG' });
    }
    if (await bcrypt.compare(new_password, oldHash)) {
      return res.status(400).json({ error: 'The new password must be different.', code: 'PASSWORD_SAME' });
    }
    const updated = await userStore.changePassword(req.user.id, oldHash, await bcrypt.hash(new_password, BCRYPT_COST));
    if (!updated) {
      return res.status(409).json({ error: 'Your password was changed elsewhere. Sign in again.', code: 'PASSWORD_CHANGE_CONFLICT' });
    }
    setSessionCookie(res, updated);
    await passwordReset.afterPasswordChange(updated);
    res.json({ message: 'Your password has been changed.' });
  } catch (err) {
    console.error('Password change failed:', err.message);
    res.status(500).json({ error: 'Could not change your password.' });
  }
});

// ── Email verification ────────────────────────────────────────────────────────
// The code is sent to the email on the account and is never returned in a response.
function sendVerificationError(res, err) {
  if (err instanceof emailVerification.VerificationError) {
    return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
  }
  console.error('Email verification failed:', err.message);
  return res.status(500).json({ error: 'Email verification failed.' });
}

router.post('/email/send-code', optionalAuth, unlessSignedIn(verifyIpLimiter), unlessSignedIn(verifyAccountLimiter), async (req, res) => {
  try {
    const { email, password } = req.body ?? {};
    const address = req.user ? req.user.email : email;
    if (address && !canSignIn(address)) return res.status(400).json(EMAIL_DOMAIN_ERROR);
    const user = req.user ?? await emailVerification.authenticateForVerification(email, password);
    const result = await emailVerification.requestCode(user);
    res.json({ message: 'We sent a verification code to your email address.', ...result });
  } catch (err) {
    sendVerificationError(res, err);
  }
});

router.post('/email/verify', optionalAuth, unlessSignedIn(verifyIpLimiter), unlessSignedIn(verifyAccountLimiter), async (req, res) => {
  const { code, email, password } = req.body ?? {};
  if (typeof code !== 'string' || !OTP_PATTERN.test(code)) {
    return res.status(400).json({ error: 'A 6-digit code is required.', code: 'EMAIL_CODE_FORMAT' });
  }
  const address = req.user ? req.user.email : email;
  if (address && !canSignIn(address)) return res.status(400).json(EMAIL_DOMAIN_ERROR);
  try {
    if (req.user) {
      await emailVerification.verifyCode(req.user, code);
      const fresh = await userStore.findById(req.user.id);
      return res.json({ message: 'Your email address is verified.', user: userStore.toPublicUser(fresh) });
    }
    // Nobody is signed in: the account's password proves who is entering the code. On success
    // they are signed in, since they have just shown both the password and the email.
    const verified = await emailVerification.verifyWithCredentials({ email, password, code });
    setSessionCookie(res, verified);
    res.json({
      message: 'Your email address is verified.',
      user: userStore.toPublicUser(verified),
      permissions: permissionsFor(verified.role),
    });
  } catch (err) {
    sendVerificationError(res, err);
  }
});

// ── Forgot password ───────────────────────────────────────────────────────────
// See services/passwordReset.js. The answer to /password/forgot never depends on the email.
const FORGOT_ANSWER = 'If this email address belongs to an account that can be reset this way, we have sent a '
  + 'code to it. Enter the code and a new password on the next page.';

function sendResetError(res, err) {
  if (err instanceof emailVerification.VerificationError) {
    return res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
  }
  console.error('Password reset failed:', err.code || err.name);
  return res.status(500).json({ error: 'Password reset failed.' });
}

router.post('/password/forgot', forgotIpLimiter, forgotEmailLimiter, async (req, res) => {
  const { email } = req.body ?? {};
  if (typeof email !== 'string' || validateEmail(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (!canSignIn(email)) return res.status(400).json(EMAIL_DOMAIN_ERROR);
  try {
    await passwordReset.assertCanAccept();
    res.status(202).json({ message: FORGOT_ANSWER });
    passwordReset.requestReset(email); // after the reply: look up, send, log failures; never throws
  } catch (err) {
    sendResetError(res, err);
  }
});

router.post('/password/reset', resetIpLimiter, resetEmailLimiter, async (req, res) => {
  const { email, code, password } = req.body ?? {};
  if (typeof code !== 'string' || !OTP_PATTERN.test(code)) {
    return res.status(400).json({ error: 'A 6-digit code is required.', code: 'EMAIL_CODE_FORMAT' });
  }
  // The password policy is checked first, so a weak password does not use up a guess.
  const passwordError = validatePassword(password);
  if (passwordError) return res.status(400).json({ error: passwordError, code: 'PASSWORD_POLICY' });
  if (email && !canSignIn(email)) return res.status(400).json(EMAIL_DOMAIN_ERROR);
  try {
    await passwordReset.resetPassword({ email, code, password });
    clearSessionCookie(res);
    res.json({ message: 'Your password has been changed. Sign in with your new password.' });
  } catch (err) {
    sendResetError(res, err);
  }
});

// ── POST /api/auth/request-otp ────────────────────────────────────────────────
// Bound to the signed-in user: the code always goes to the phone on the account.
router.post('/request-otp', authMiddleware, otpRequestLimiter, async (req, res) => {
  if (req.user.is_verified) {
    return res.status(409).json({ error: 'This account is already verified.' });
  }
  if (!otpDelivery.isConfigured()) {
    return res.status(503).json({ error: 'Residency verification is not available yet.' });
  }

  try {
    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = await bcrypt.hash(otp, 10);
    await userStore.saveOtp(req.user.id, otpHash, new Date(Date.now() + OTP_TTL_MS));
    try {
      await otpDelivery.deliverOtp(req.user.phone, otp);
    } catch (err) {
      await userStore.clearOtp(req.user.id);
      console.error('OTP delivery failed:', err.message);
      return res.status(502).json({ error: 'Could not send the verification code.' });
    }
    res.json({ message: 'Verification code sent to your mobile number.' });
  } catch (err) {
    console.error('OTP request failed:', err.message);
    res.status(500).json({ error: 'Failed to send OTP.' });
  }
});

// ── POST /api/auth/verify-otp ─────────────────────────────────────────────────
router.post('/verify-otp', authMiddleware, otpVerifyLimiter, async (req, res) => {
  const { otp } = req.body ?? {};
  if (typeof otp !== 'string' || !OTP_PATTERN.test(otp)) {
    return res.status(400).json({ error: 'A 6-digit code is required.' });
  }

  try {
    const otpHash = await userStore.claimOtpAttempt(req.user.id, OTP_MAX_ATTEMPTS);
    if (!otpHash || !(await bcrypt.compare(otp, otpHash))) {
      return res.status(400).json({ error: 'Invalid or expired code.' });
    }
    await userStore.markResidencyVerified(req.user.id);
    res.json({ message: 'Residency verified successfully!' });
  } catch (err) {
    console.error('OTP verification failed:', err.message);
    res.status(500).json({ error: 'Verification failed.' });
  }
});

module.exports = router;
