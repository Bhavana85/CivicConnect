const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

// In-memory data exists only for automated tests. Outside tests a missing or
// failing database is an error: the server never falls back to other data.
const isTestRuntime = process.env.NODE_ENV === 'test';

let pool = null;

if (!isTestRuntime) {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL must be set.');
  }
  const { Pool } = require('pg');
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 3000,
  });

  pool.on('error', (err) => {
    console.error('DB pool error:', err.message);
  });
}

// ── Unified query interface ─────────────────────────────────────────────────
const db = {
  async query(text, params) {
    if (isTestRuntime) return { rows: [], rowCount: 0 };
    return pool.query(text, params);
  },
  /** Called at startup so the server refuses to run without its database. */
  async verifyConnection() {
    if (!isTestRuntime) await pool.query('SELECT 1');
  },
  get isInMemory() { return isTestRuntime; },
  get store() {
    if (!isTestRuntime) throw new Error('The in-memory store is only available to automated tests.');
    return require('../../test/fixtures/memStore').store;
  },
};

module.exports = db;
