/**
 * CivicConnect: size and rate limits for what users can submit.
 *
 * The frontend keeps a copy of the text limits in frontend/lib/limits.ts so it can show
 * counters; a backend test compares the two files so they cannot drift apart.
 *
 * Text is counted in Unicode code points, not UTF-16 units, so emoji count as one.
 * Kannada conjuncts are several code points, which is why the limits are generous.
 * Every text limit is below the database column size (title 255, address 500).
 */

'use strict';

const TEXT_LIMITS = {
  complaint_title: 150,
  complaint_description: 2000,
  complaint_address: 300,
  comment: 1000,
  forum_title: 150,
  forum_post: 2000,
  forum_reply: 1000,
  remark: 500,
  resolution: 2000,
  feedback: 1000,
  alert_title: 150,
  alert_body: 1000,
  budget_name: 100,
  budget_description: 500,
  user_search: 100,
};

const MINUTES = 60 * 1000;

// Per signed-in user, not per IP. Each limit is several times what a person does by hand.
const RATE_LIMITS = {
  complaints: { windowMs: 60 * MINUTES, max: 10, what: 'complaints' },
  comments: { windowMs: 15 * MINUTES, max: 30, what: 'comments' },
  forum: { windowMs: 15 * MINUTES, max: 20, what: 'forum posts' },
  support: { windowMs: 15 * MINUTES, max: 60, what: 'support or upvote actions' },
  feedback: { windowMs: 60 * MINUTES, max: 10, what: 'feedback' },
  duplicate_checks: { windowMs: 15 * MINUTES, max: 30, what: 'duplicate checks' },
  budget_imports: { windowMs: 15 * MINUTES, max: 20, what: 'document imports' },
};

// The integration suite sends far more than a person does. Its limits are raised only under
// NODE_ENV=test-integration, where config/database.js accepts no database but civicconnect_test.
// NODE_ENV=test (the unit tests, which check the limits) keeps the real ones.
const INTEGRATION_RATE_MAX = 10000;

function rateLimitMax(name, env = process.env) {
  return env.NODE_ENV === 'test-integration' ? INTEGRATION_RATE_MAX : RATE_LIMITS[name].max;
}

// Request bodies are small JSON unless the route carries an image (a base64 data URL).
const JSON_LIMIT_DEFAULT = '32kb';
const JSON_LIMIT_IMAGE = '10mb';

const IMAGE_BODY_ROUTES = [
  { method: 'POST', pattern: /^\/api\/reports\/?$/ },
  { method: 'PATCH', pattern: /^\/api\/reports\/[^/]+\/(status|resolve)\/?$/ },
];

function usesImageBody(req) {
  return IMAGE_BODY_ROUTES.some((route) => route.method === req.method && route.pattern.test(req.path));
}

// Email verification codes. The daily cap protects the EmailJS monthly quota: the free plan
// allows 200 emails a month, and 6 a day is about 180 a month. Set EMAIL_DAILY_CAP in
// backend/.env to match your plan. The day is a UTC day.
const EMAIL_CODE = {
  ttlMs: 10 * MINUTES,
  maxAttempts: 5,
  cooldownMs: 60 * 1000,
  perUserPerHour: 5,
  defaultDailyCap: 6,
};

function emailDailyCap(env = process.env) {
  const value = Number(env.EMAIL_DAILY_CAP);
  return Number.isInteger(value) && value >= 0 ? value : EMAIL_CODE.defaultDailyCap;
}

// Forgot password. Its own daily cap (EMAIL_RESET_DAILY_CAP) keeps password-reset emails from
// using up the whole EMAIL_DAILY_CAP, and each account can be sent only a few a day. Reset
// emails still count towards EMAIL_DAILY_CAP, because that cap protects the EmailJS quota.
const EMAIL_RESET = {
  perAccountPerDay: 3,
  defaultDailyCap: 10,
};

function emailResetDailyCap(env = process.env) {
  const value = Number(env.EMAIL_RESET_DAILY_CAP);
  return Number.isInteger(value) && value >= 0 && String(env.EMAIL_RESET_DAILY_CAP).trim() !== ''
    ? value
    : EMAIL_RESET.defaultDailyCap;
}

// A citizen's own ward or sector, asked at sign-up. The official range of Bagalkot wards and
// sectors is not known here, so these are only technical limits, the same for both. To set the
// official range later, change it here and nowhere else (the server is the only judge and tells
// the sign-up form the limit in its error).
const AREA_TYPES = ['ward', 'sector'];
const AREA_NUMBER = { min: 1, max: 999 };

// "Possible duplicates" shown before a complaint is submitted: unresolved complaints in the
// same category within this distance and age. The two weights rank them by closeness and by
// shared words.
const DUPLICATES = {
  radiusMetres: 100,
  days: 30,
  maxResults: 3,
  maxCandidates: 50,
  distanceWeight: 0.6,
  textWeight: 0.4,
  statuses: ['SUBMITTED', 'UNDER_REVIEW', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS'],
};

const MAX_PAGE_SIZE = 100;
const MAX_NEARBY_RADIUS_M = 50000;

module.exports = {
  TEXT_LIMITS,
  RATE_LIMITS,
  rateLimitMax,
  DUPLICATES,
  JSON_LIMIT_DEFAULT,
  JSON_LIMIT_IMAGE,
  MAX_PAGE_SIZE,
  MAX_NEARBY_RADIUS_M,
  EMAIL_CODE,
  emailDailyCap,
  AREA_TYPES,
  AREA_NUMBER,
  EMAIL_RESET,
  emailResetDailyCap,
  usesImageBody,
};
