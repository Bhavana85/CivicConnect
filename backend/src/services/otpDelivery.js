/**
 * CivicConnect — OTP delivery
 *
 * No SMS or email provider is connected yet. Until one is configured, codes are
 * neither generated nor stored, and they are never written to logs, so there is
 * no fake delivery and no way to complete verification without a real code.
 */

'use strict';

let provider = null;

/** @param {(phone: string, code: string) => Promise<void>} deliver */
function configureProvider(deliver) {
  provider = deliver;
}

function isConfigured() {
  return typeof provider === 'function';
}

async function deliverOtp(phone, code) {
  if (!isConfigured()) throw new Error('OTP delivery is not configured.');
  await provider(phone, code);
}

module.exports = { configureProvider, isConfigured, deliverOtp };
