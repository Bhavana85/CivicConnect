const { getDatabaseConfig } = require('../config/database');

// In-memory data exists only for automated tests. Outside tests a missing or
// failing database is an error: the server never falls back to other data.
const isTestRuntime = process.env.NODE_ENV === 'test';

let pool = null;
const databaseConfig = isTestRuntime ? null : getDatabaseConfig();

if (!isTestRuntime) {
  const { Pool } = require('pg');
  pool = new Pool({
    connectionString: databaseConfig.connectionString,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 3000,
  });

  pool.on('error', () => {
    console.error('Database pool connection error.');
  });
}

// ── Unified query interface ─────────────────────────────────────────────────
const db = {
  async query(text, params) {
    if (isTestRuntime) return { rows: [], rowCount: 0 };
    return pool.query(text, params);
  },
  /**
   * Runs work(client) as one transaction on one connection. It commits when work
   * returns and rolls everything back if anything fails.
   */
  async transaction(work) {
    const client = await pool.connect();
    // The pool stops listening to a connection while it is checked out, and an
    // unhandled 'error' event would stop the server.
    let connectionLost = false;
    const onLost = (err) => {
      connectionLost = true;
      console.error('DB connection lost in a transaction:', err.message);
    };
    client.on('error', onLost);
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      // PostgreSQL has already rolled back a transaction whose connection is gone.
      if (!connectionLost) await client.query('ROLLBACK').catch(() => { connectionLost = true; });
      throw err;
    } finally {
      client.removeListener('error', onLost);
      client.release(connectionLost);
    }
  },
  /** Called at startup so the server refuses to run without its database. */
  async verifyConnection() {
    if (isTestRuntime) return;
    const result = await pool.query('SELECT current_database() AS database_name, current_user AS database_user');
    const { database_name, database_user } = result.rows[0] || {};
    if (
      database_name !== databaseConfig.databaseName ||
      (databaseConfig.databaseUser && database_user !== databaseConfig.databaseUser)
    ) {
      throw new Error('Connected database identity does not match the configured demo target.');
    }
  },
  get isInMemory() { return isTestRuntime; },
  get store() {
    if (!isTestRuntime) throw new Error('The in-memory store is only available to automated tests.');
    return require('../../test/fixtures/memStore').store;
  },
};

module.exports = db;
