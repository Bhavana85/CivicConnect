/**
 * CivicConnect: rate limits are raised only for the integration suite.
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const { RATE_LIMITS, rateLimitMax } = require('../src/config/limits');

test('every environment but the integration one keeps the real limits', () => {
  for (const NODE_ENV of [undefined, '', 'test', 'development', 'production', 'TEST-INTEGRATION']) {
    for (const name of Object.keys(RATE_LIMITS)) {
      assert.equal(rateLimitMax(name, { NODE_ENV }), RATE_LIMITS[name].max, `${NODE_ENV} ${name}`);
    }
  }
});

test('the integration environment raises them', () => {
  for (const name of Object.keys(RATE_LIMITS)) {
    assert.ok(rateLimitMax(name, { NODE_ENV: 'test-integration' }) >= 1000, name);
  }
});
