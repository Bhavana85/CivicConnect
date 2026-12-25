/**
 * CivicConnect: set a new password for an officer or administrator.
 *
 *   npm run reset-staff-password -- officer@example.com
 *
 * Works only on civicconnect_demo, through DEMO_DATABASE_URL in backend/.env (the same
 * connection the server uses). The database is checked again once connected, and you must
 * type its name to continue. The password is typed twice at a hidden prompt: it is never
 * printed, logged or kept in shell history. Every session the account holds ends.
 *
 * Citizen accounts are refused (citizens use "Forgot password"). A deactivated account
 * stays deactivated.
 *
 * Exits 0 after a successful reset and 1 on any failure.
 */

'use strict';

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
const bcrypt = require('bcryptjs');
const { Client } = require('pg');
const { validatePassword } = require('../src/services/passwordPolicy');
const { getDatabaseConfig } = require('../src/config/database');
const { prompt } = require('./lib/prompt');

const BCRYPT_COST = 12;
const DATABASE = 'civicconnect_demo';
const STAFF_ROLES = ['government', 'admin'];

/** The demo connection string, whatever NODE_ENV says. Refused before connecting otherwise. */
function connectionString() {
  const nodeEnv = process.env.NODE_ENV;
  delete process.env.NODE_ENV;
  try {
    const config = getDatabaseConfig();
    if (new URL(config.connectionString).search) throw new Error('DEMO_DATABASE_URL must not have query parameters.');
    return config.connectionString;
  } finally {
    if (nodeEnv !== undefined) process.env.NODE_ENV = nodeEnv;
  }
}

async function resetStaffPassword({ client, email, ask, log = console.log }) {
  const { rows: [{ name: database }] } = await client.query('SELECT current_database() AS name');
  if (database !== DATABASE) throw new Error(`Refusing to run: "${database}" is not ${DATABASE}.`);

  // Looked up before anything is typed, so a wrong address or a citizen is refused at once.
  const { rows: [account] } = await client.query(
    'SELECT id, role, is_active FROM users WHERE LOWER(email) = $1', [email],
  );
  if (!account || !STAFF_ROLES.includes(account.role)) {
    throw new Error('No officer or administrator account has that email. Nothing was changed.');
  }

  log(`Database: ${database}`);
  log(`Account:  ${email} (${account.role === 'admin' ? 'administrator' : 'officer'})`);
  if (!account.is_active) log('This account is deactivated. It will stay deactivated.');
  if (await ask('Type the database name to confirm: ', { hidden: false }) !== database) {
    throw new Error('Confirmation did not match. Nothing was changed.');
  }

  const password = await ask('New password: ', { hidden: true });
  // Arrow keys and the like would otherwise become invisible parts of the password.
  if (/[\u0000-\u001f\u007f]/.test(password)) throw new Error('The password contains a control key. Nothing was changed.');
  const policyError = validatePassword(password);
  if (policyError) throw new Error(policyError);
  if (password !== await ask('Repeat password: ', { hidden: true })) {
    throw new Error('The passwords do not match. Nothing was changed.');
  }

  // The role is checked again in the statement itself.
  const result = await client.query(
    `UPDATE users SET password_hash = $1, token_version = token_version + 1, updated_at = NOW()
      WHERE id = $2 AND role = ANY($3)`,
    [await bcrypt.hash(password, BCRYPT_COST), account.id, STAFF_ROLES],
  );
  if (result.rowCount !== 1) throw new Error('The account changed while you were typing. Nothing was changed.');
  log('Password updated. All existing sessions for this account have ended.');
}

async function main() {
  const email = (process.argv[2] || '').trim().toLowerCase();
  if (!email || process.argv.length > 3) {
    throw new Error('Usage: npm run reset-staff-password -- officer@example.com   (never put the password on the command line)');
  }
  const client = new Client({ connectionString: connectionString() });
  await client.connect();
  try {
    await resetStaffPassword({ client, email, ask: prompt });
  } finally {
    await client.end();
  }
}

// The write callbacks let pending output reach the terminal before exiting.
function finish(code) {
  process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
}

if (require.main === module) {
  main().then(() => finish(0), (err) => { console.error(err.message); finish(1); });
}

module.exports = { resetStaffPassword, connectionString };
