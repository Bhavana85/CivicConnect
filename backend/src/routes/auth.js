const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const userStore = require('../models/userStore');
const otpDelivery = require('../services/otpDelivery');
const { validatePassword } = require('../services/passwordPolicy');
const { authMiddleware, resolveSession } = require('../middleware/authMiddleware');
const { SECTION_ROLES, permissionsFor } = require('../middleware/permissions');
const { setSessionCookie, clearSessionCookie, readSessionCookie } = require('../services/session');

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

// ── Validation ───────────────────────────────────────────────────────────────
function normalizePhone(phone) {
  return String(phone ?? '').replace(/\D/g, '');
}

function validatePhoneNumber(phone) {
  const normalized = normalizePhone(phone);
  return PHONE_PATTERN.test(normalized) ? null : 'Phone number must be exactly 10 digits.';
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
router.post('/register', registerLimiter, async (req, res) => {
  const { full_name, email, phone, password, ward_number, preferred_lang } = req.body ?? {};
  if (!full_name || !email || !phone || !password) {
    return res.status(400).json({ error: 'full_name, email, phone, and password are required.' });
  }

  const emailError = validateEmail(email);
  if (emailError) {
    return res.status(400).json({ error: emailError });
  }

  const normalizedPhone = normalizePhone(phone);
  const phoneError = validatePhoneNumber(normalizedPhone);
  if (phoneError) {
    return res.status(400).json({ error: phoneError });
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    return res.status(400).json({ error: passwordError });
  }

  try {
    const user = await userStore.createCitizen({
      full_name: String(full_name).trim(),
      email: normalizeEmail(email),
      phone: normalizedPhone,
      password_hash: await bcrypt.hash(password, BCRYPT_COST),
      ward_number: Number.isInteger(ward_number) ? ward_number : null,
      preferred_lang: preferred_lang === 'kn' ? 'kn' : 'en',
    });
    setSessionCookie(res, user);
    res.status(201).json({ user: userStore.toPublicUser(user), permissions: permissionsFor(user.role) });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Email or phone number already registered.' });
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
