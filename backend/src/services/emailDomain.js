/**
 * CivicConnect: which email addresses may be used.
 *
 * Sign-up takes Gmail addresses only. Signing in, forgot password and emailed codes also take
 * the demo accounts named in DEMO_LOGIN_ALLOWED: full addresses or domains, comma separated.
 * Both rules look only at the text of the address, never at whether an account has it.
 */

'use strict';

const EMAIL_DOMAIN_ERROR = Object.freeze({
  error: 'Please use an email address that ends with @gmail.com',
  code: 'EMAIL_DOMAIN',
});

const DEFAULT_DEMO = 'civicconnect.example';
const clean = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : '');

/** Read on every call, so a test or a restart with a new setting takes effect. */
function isDemo(email) {
  const address = clean(email);
  const parts = address.split('@');
  if (parts.length !== 2 || !parts[0]) return false;
  return (process.env.DEMO_LOGIN_ALLOWED ?? DEFAULT_DEMO)
    .split(',')
    .map(clean)
    .filter(Boolean)
    .some((entry) => (entry.includes('@') ? entry === address : entry === parts[1]));
}

const isGmail = (email) => /^[^\s@]+@gmail\.com$/.test(clean(email));

/** A demo address is never accepted at sign-up, whatever its domain. */
const canSignUp = (email) => isGmail(email) && !isDemo(email);
const canSignIn = (email) => isGmail(email) || isDemo(email);

module.exports = { EMAIL_DOMAIN_ERROR, canSignUp, canSignIn };
