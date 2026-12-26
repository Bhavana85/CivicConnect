/**
 * CivicConnect: per-user rate limits for actions that create content.
 *
 * Use after authMiddleware: the key is the signed-in user, so one person cannot spam
 * from several addresses and a shared address does not punish everyone behind it.
 */

'use strict';

const rateLimit = require('express-rate-limit');
const { RATE_LIMITS, rateLimitMax } = require('../config/limits');

function perUserLimiter(name) {
  const { windowMs, what } = RATE_LIMITS[name];
  return rateLimit({
    windowMs,
    max: rateLimitMax(name),
    standardHeaders: true,
    legacyHeaders: false,
    // Only actions that succeed count: a typo or a validation error stores nothing, so it
    // never uses up someone's allowance.
    skipFailedRequests: true,
    keyGenerator: (req) => `${name}:${req.user.id}`,
    message: {
      error: `You are sending ${what} too quickly. Please wait a few minutes and try again.`,
      code: 'RATE_LIMITED',
    },
  });
}

module.exports = {
  complaintLimiter: perUserLimiter('complaints'),
  commentLimiter: perUserLimiter('comments'),
  forumLimiter: perUserLimiter('forum'),
  supportLimiter: perUserLimiter('support'),
  feedbackLimiter: perUserLimiter('feedback'),
  duplicateCheckLimiter: perUserLimiter('duplicate_checks'),
  budgetImportLimiter: perUserLimiter('budget_imports'),
};
