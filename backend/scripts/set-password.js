/**
 * CivicConnect — reset an account password from the server
 *
 *   npm run set-password -- user@example.com
 *
 * It only works on the databases in ALLOWED_DATABASES. Any other target is
 * refused before a connection is opened, and the connected database is checked
 * again and displayed. The operator must then type its name to continue.
 *
 * The password is typed at a hidden prompt, so it never appears on screen, in
 * shell history or in logs. Every session the account holds ends immediately.
 *
 * Exits 0 after a successful reset and 1 on any failure.
 */

'use strict';

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
const bcrypt = require('bcryptjs');
const { Client } = require('pg');
const { validatePassword } = require('../src/services/passwordPolicy');
const { prompt } = require('./lib/prompt');

const BCRYPT_COST = 12;
const ALLOWED_DATABASES = ['civicconnect_test'];

function assertAllowedDatabase(name) {
  if (!ALLOWED_DATABASES.includes(name)) {
    throw new Error(`Refusing to run: "${name}" is not an approved database.`);
  }
}

function connectionString() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must be set.');
  assertAllowedDatabase(decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.slice(1)));
  return process.env.DATABASE_URL;
}

async function resetPassword(client, email) {
  const { rows } = await client.query('SELECT current_database() AS name');
  const database = rows[0].name;
  assertAllowedDatabase(database);

  console.log(`Database: ${database}`);
  console.log(`Account:  ${email}`);
  const confirmation = await prompt(`Type the database name to confirm: `, { hidden: false });
  if (confirmation !== database) {
    throw new Error('Confirmation did not match. Nothing was changed.');
  }

  const password = await prompt('New password: ', { hidden: true });
  const policyError = validatePassword(password);
  if (policyError) throw new Error(policyError);
  if (password !== (await prompt('Repeat password: ', { hidden: true }))) {
    throw new Error('The passwords do not match.');
  }

  const result = await client.query(
    `UPDATE users SET password_hash = $1, token_version = token_version + 1 WHERE LOWER(email) = $2`,
    [await bcrypt.hash(password, BCRYPT_COST), email],
  );
  if (result.rowCount === 0) throw new Error('No account found with that email.');
  console.log('Password updated. All existing sessions for this account have ended.');
}

async function main() {
  const email = (process.argv[2] || '').trim().toLowerCase();
  if (!email) throw new Error('Usage: npm run set-password -- user@example.com');

  // Refused here, before any connection is opened.
  const client = new Client({ connectionString: connectionString() });
  await client.connect();
  try {
    await resetPassword(client, email);
  } finally {
    await client.end();
  }
}

// Exiting explicitly stops open terminal input from keeping the process alive.
// The write callbacks let pending output reach the terminal first.
function finish(code) {
  process.stdout.write('', () => process.stderr.write('', () => process.exit(code)));
}

main().then(
  () => finish(0),
  (err) => {
    console.error(err.message);
    finish(1);
  },
);
