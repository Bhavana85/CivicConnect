/**
 * CivicConnect — database migration runner
 *
 *   npm run migrate                       Show the state of every migration (read-only)
 *   npm run migrate -- verify-baseline    Check earlier migrations against the database (read-only)
 *   npm run migrate -- baseline           Verify them, then record them as already applied
 *   npm run migrate -- apply 006 009      Run the named migrations, in order
 *
 * The runner never applies "everything pending": each migration must be named,
 * must be on the allowlist, and is recorded only after its schema effects are
 * confirmed in the database. Checksums are stored and never rewritten, so a
 * migration file that changes later is reported rather than trusted.
 *
 * It only works on the database named in REQUIRED_DATABASE. Any other target is
 * refused before a connection is opened. `baseline` and `apply` also display the
 * connected database and require its exact name to be typed.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env'), quiet: true });
const { Client } = require('pg');

const MIGRATIONS_DIR = path.resolve(__dirname, '../../database/migrations');
const REQUIRED_DATABASE = 'civicconnect_test';

// Applied by hand before this runner existed. They are verified, never replayed:
// some of these files cannot safely run twice.
const BASELINE_IDS = ['001', '002', '004', '005', '007', '008'];

// The only migrations `apply` may execute.
const ALLOWED_IDS = ['006', '009', '010'];

// Stays pending. It can neither be executed nor recorded until it is authorized.
const DEFERRED_IDS = ['003'];

// Commands that can write to the database.
const CONFIRMED_COMMANDS = ['baseline', 'apply'];

const CREATE_TRACKING_TABLE = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    filename    VARCHAR(255) PRIMARY KEY,
    checksum    CHAR(64)     NOT NULL,
    method      VARCHAR(20)  NOT NULL CHECK (method IN ('baseline', 'executed')),
    verified_at TIMESTAMPTZ  NOT NULL,
    applied_by  TEXT         NOT NULL DEFAULT current_user,
    applied_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
  )`;

const WORKFLOW_STATUSES = ['SUBMITTED', 'UNDER_REVIEW', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'REJECTED'];
const NOTIFICATION_TYPES = [
  'COMPLAINT_SUBMITTED', 'COMPLAINT_VERIFIED', 'COMPLAINT_REJECTED', 'DEPARTMENT_ASSIGNED', 'PRIORITY_CHANGED',
  'STATUS_CHANGED', 'IN_PROGRESS', 'COMPLAINT_RESOLVED', 'FEEDBACK_SUBMITTED', 'ADMIN_REMARK',
];

// ── Files and checksums ──────────────────────────────────────────────────────

function migrationFiles() {
  return fs.readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql')).sort();
}

function fileForId(id) {
  return migrationFiles().find((name) => name.startsWith(`${id}_`));
}

function idOf(filename) {
  return filename.slice(0, 3);
}

function readMigration(filename) {
  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, filename), 'utf8');
  // Line endings are normalized so a Git checkout cannot change the checksum.
  const checksum = crypto.createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
  return { sql, checksum };
}

// ── Target database guard ────────────────────────────────────────────────────

function connectionString() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must be set.');
  const name = decodeURIComponent(new URL(process.env.DATABASE_URL).pathname.slice(1));
  if (name !== REQUIRED_DATABASE) {
    throw new Error(`Refusing to run: migrations are limited to ${REQUIRED_DATABASE}, but the target is "${name}".`);
  }
  return process.env.DATABASE_URL;
}

async function assertConnectedDatabase(client) {
  const { rows } = await client.query('SELECT current_database() AS name');
  if (rows[0].name !== REQUIRED_DATABASE) {
    throw new Error(`Refusing to run: connected to "${rows[0].name}".`);
  }
  return rows[0].name;
}

// ── Typed confirmation ───────────────────────────────────────────────────────

function promptLine(label) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('Run this command in an interactive terminal.'));
      return;
    }
    process.stdout.write(label);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    let value = '';
    const stop = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener('data', onData);
      process.stdin.removeListener('end', onEnd);
      process.stdout.write('\n');
    };
    const onEnd = () => {
      stop();
      reject(new Error('Input ended before the prompt was answered. Nothing was changed.'));
    };
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') {
          stop();
          reject(new Error('Cancelled. Nothing was changed.'));
          return;
        }
        if (char === '\r' || char === '\n') {
          stop();
          resolve(value);
          return;
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
        } else {
          value += char;
          process.stdout.write(char);
        }
      }
    };
    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
  });
}

async function confirmTarget(client) {
  const database = await assertConnectedDatabase(client);
  console.log(`Target database: ${database}`);
  const answer = await promptLine('Type the database name to confirm: ');
  if (answer === '') throw new Error('Confirmation is required. Nothing was changed.');
  if (answer !== database) throw new Error('Confirmation did not match. Nothing was changed.');
}

// ── Schema inspection ────────────────────────────────────────────────────────

async function columnInfo(client, table, column) {
  const { rows } = await client.query(
    `SELECT udt_name, character_maximum_length, is_nullable, column_default
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
    [table, column],
  );
  return rows[0] || null;
}

async function constraintDefinition(client, name) {
  const { rows } = await client.query(
    `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
     WHERE connamespace = 'public'::regnamespace AND conname = $1`,
    [name],
  );
  return rows[0]?.definition || '';
}

async function indexDefinition(client, name) {
  const { rows } = await client.query(
    "SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = $1",
    [name],
  );
  return rows[0]?.indexdef || '';
}

async function tableExists(client, name) {
  const { rows } = await client.query('SELECT to_regclass($1) AS found', [`public.${name}`]);
  return rows[0].found !== null;
}

async function countRows(client, sql) {
  const { rows } = await client.query(sql);
  return Number(rows[0].n);
}

const includesAll = (text, values) => values.every((value) => text.includes(`'${value}'`));

async function columnsExist(client, table, columns) {
  for (const column of columns) {
    if (!(await columnInfo(client, table, column))) return false;
  }
  return true;
}

// ── Expected schema effects ──────────────────────────────────────────────────
// Each entry returns [description, passed] pairs describing what the migration
// must have done. Nothing is recorded unless every pair passes.

const SCHEMA_EFFECTS = {
  '001': async (client) => {
    const status = await columnInfo(client, 'reports', 'status');
    const reportId = await columnInfo(client, 'report_status_history', 'report_id');
    const newStatus = await columnInfo(client, 'report_status_history', 'new_status');
    return [
      ['reports_status_check allows all 7 workflow statuses', includesAll(await constraintDefinition(client, 'reports_status_check'), WORKFLOW_STATUSES)],
      ['reports.status defaults to SUBMITTED', (status?.column_default || '').includes("'SUBMITTED'")],
      ['report_status_history has all columns', await columnsExist(client, 'report_status_history', ['id', 'report_id', 'old_status', 'new_status', 'remark', 'changed_by', 'changed_by_name', 'changed_by_role', 'changed_at'])],
      ['report_status_history.new_status is required', newStatus?.is_nullable === 'NO'],
      ['report_status_history.report_id is required', reportId?.is_nullable === 'NO'],
      ['idx_status_history_report exists', Boolean(await indexDefinition(client, 'idx_status_history_report'))],
      ['idx_status_history_changed_at exists', Boolean(await indexDefinition(client, 'idx_status_history_changed_at'))],
      ['no legacy lowercase statuses remain', (await countRows(client, "SELECT count(*) AS n FROM reports WHERE status <> upper(status)")) === 0],
      ['every report has status history', (await countRows(client, 'SELECT count(*) AS n FROM reports r WHERE NOT EXISTS (SELECT 1 FROM report_status_history h WHERE h.report_id = r.id)')) === 0],
    ];
  },
  '002': async (client) => {
    const priority = await columnInfo(client, 'reports', 'priority');
    return [
      ['reports.priority exists with default MEDIUM', (priority?.column_default || '').includes("'MEDIUM'")],
      ['priority check allows all 4 levels', includesAll(await constraintDefinition(client, 'reports_priority_check'), ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])],
      ['idx_reports_priority exists', Boolean(await indexDefinition(client, 'idx_reports_priority'))],
      ['no report has a NULL priority', (await countRows(client, 'SELECT count(*) AS n FROM reports WHERE priority IS NULL')) === 0],
    ];
  },
  '004': async (client) => {
    const department = await columnInfo(client, 'reports', 'department');
    const mismatched = await countRows(client, `
      SELECT count(*) AS n FROM reports WHERE department IS DISTINCT FROM CASE
        WHEN category = 'pothole' THEN 'Roads & Infrastructure'
        WHEN category = 'streetlight' THEN 'Electricity'
        WHEN category = 'water' THEN 'Water Supply'
        WHEN category = 'sewage' THEN 'Drainage & Sewage'
        WHEN category = 'garbage' THEN 'Waste Management'
        ELSE 'Other' END`);
    return [
      ['reports.department is VARCHAR(100)', department?.udt_name === 'varchar' && department?.character_maximum_length === 100],
      ['reports.department is optional', department?.is_nullable === 'YES'],
      ['every report has its mapped department', mismatched === 0],
    ];
  },
  '005': async (client) => [
    ['notifications has all columns', await columnsExist(client, 'notifications', ['id', 'user_id', 'report_id', 'notification_type', 'title', 'message', 'is_read', 'created_at', 'read_at'])],
    ['user foreign key cascades', (await constraintDefinition(client, 'notifications_user_id_fkey')).includes('ON DELETE CASCADE')],
    ['report foreign key sets NULL', (await constraintDefinition(client, 'notifications_report_id_fkey')).includes('ON DELETE SET NULL')],
    ['idx_notifications_user exists', Boolean(await indexDefinition(client, 'idx_notifications_user'))],
    ['idx_notifications_report exists', Boolean(await indexDefinition(client, 'idx_notifications_report'))],
    ['idx_notifications_user_read exists', Boolean(await indexDefinition(client, 'idx_notifications_user_read'))],
  ],
  '006': async (client) => {
    const column = await columnInfo(client, 'reports', 'resolution_description');
    return [
      ['reports.resolution_description is TEXT', column?.udt_name === 'text'],
      ['reports.resolution_description is optional', column?.is_nullable === 'YES'],
    ];
  },
  '007': async (client) => [
    ['feedback has all columns', await columnsExist(client, 'feedback', ['id', 'report_id', 'user_id', 'rating', 'comment', 'resolved_confirmation', 'created_at', 'updated_at'])],
    ['rating must be 1 to 5', /rating >= 1.*rating <= 5/.test(await constraintDefinition(client, 'feedback_rating_check'))],
    ['one feedback per citizen per report', (await constraintDefinition(client, 'feedback_report_id_user_id_key')).startsWith('UNIQUE (report_id, user_id)')],
    ['report foreign key cascades', (await constraintDefinition(client, 'feedback_report_id_fkey')).includes('ON DELETE CASCADE')],
    ['user foreign key cascades', (await constraintDefinition(client, 'feedback_user_id_fkey')).includes('ON DELETE CASCADE')],
    ['idx_feedback_report exists', Boolean(await indexDefinition(client, 'idx_feedback_report'))],
    ['idx_feedback_user exists', Boolean(await indexDefinition(client, 'idx_feedback_user'))],
    ['idx_feedback_created_at exists', Boolean(await indexDefinition(client, 'idx_feedback_created_at'))],
  ],
  '008': async (client) => [
    ['notification type check allows all 10 types', includesAll(await constraintDefinition(client, 'notifications_notification_type_check'), NOTIFICATION_TYPES)],
  ],
  '009': async (client) => {
    const isActive = await columnInfo(client, 'users', 'is_active');
    const deactivatedAt = await columnInfo(client, 'users', 'deactivated_at');
    const deactivatedBy = await columnInfo(client, 'users', 'deactivated_by');
    const tokenVersion = await columnInfo(client, 'users', 'token_version');
    return [
      ['users.is_active is required and defaults to true', isActive?.is_nullable === 'NO' && isActive?.column_default === 'true'],
      ['users.deactivated_at is an optional timestamp', deactivatedAt?.udt_name === 'timestamptz' && deactivatedAt?.is_nullable === 'YES'],
      ['users.deactivated_by is an optional UUID', deactivatedBy?.udt_name === 'uuid' && deactivatedBy?.is_nullable === 'YES'],
      ['users.deactivated_by keeps the account if the admin is removed', (await constraintDefinition(client, 'users_deactivated_by_fkey')).includes('ON DELETE SET NULL')],
      ['users.token_version is required and defaults to 0', tokenVersion?.is_nullable === 'NO' && tokenVersion?.column_default === '0'],
      ['users_email_lower_key is a unique index on lower(email)', /UNIQUE INDEX.*lower\(/i.test(await indexDefinition(client, 'users_email_lower_key'))],
      ['every existing user stayed active', (await countRows(client, 'SELECT count(*) AS n FROM users WHERE NOT is_active')) === 0],
    ];
  },
  '010': async (client) => {
    const attempts = await columnInfo(client, 'residency_verifications', 'otp_attempts');
    return [
      ['otp_attempts is required and defaults to 0', attempts?.is_nullable === 'NO' && attempts?.column_default === '0'],
      ['one OTP record per user', (await constraintDefinition(client, 'residency_verifications_user_id_key')) === 'UNIQUE (user_id)'],
    ];
  },
};

// What must exist before a migration runs.
const PREREQUISITES = {
  '006': async (client) => [['reports table exists', await tableExists(client, 'reports')]],
  '009': async (client) => [
    ['users table exists', await tableExists(client, 'users')],
    ['no emails collide when lowercased', (await countRows(client, 'SELECT count(*) AS n FROM (SELECT lower(email) FROM users GROUP BY 1 HAVING count(*) > 1) t')) === 0],
  ],
  '010': async (client) => [
    ['residency_verifications table exists', await tableExists(client, 'residency_verifications')],
    ['no user has more than one OTP record', (await countRows(client, 'SELECT count(*) AS n FROM (SELECT user_id FROM residency_verifications GROUP BY 1 HAVING count(*) > 1) t')) === 0],
  ],
};

async function runChecks(check, client) {
  const results = await check(client);
  const failed = results.filter(([, passed]) => !passed).map(([description]) => description);
  return { results, failed };
}

function printResults(results) {
  for (const [description, passed] of results) {
    console.log(`  ${passed ? 'ok    ' : 'FAILED'} ${description}`);
  }
}

// ── Tracking ─────────────────────────────────────────────────────────────────

async function recordedMigrations(client) {
  if (!(await tableExists(client, 'schema_migrations'))) return null;
  const { rows } = await client.query('SELECT filename, checksum, method FROM schema_migrations');
  return new Map(rows.map((row) => [row.filename, row]));
}

function assertChecksumsUnchanged(recorded) {
  for (const [filename, row] of recorded) {
    if (readMigration(filename).checksum !== row.checksum) {
      throw new Error(`${filename} has changed since it was recorded.`);
    }
  }
}

async function record(client, filename, checksum, method) {
  await client.query(
    'INSERT INTO schema_migrations (filename, checksum, method, verified_at) VALUES ($1, $2, $3, NOW())',
    [filename, checksum, method],
  );
}

// ── Commands ─────────────────────────────────────────────────────────────────

async function showStatus(client) {
  const recorded = await recordedMigrations(client);
  if (!recorded) console.log('Migration tracking has not been set up yet.\n');
  for (const filename of migrationFiles()) {
    const { checksum } = readMigration(filename);
    const row = recorded?.get(filename);
    const state = row
      ? `${row.method}${row.checksum === checksum ? '' : ' (FILE CHANGED)'}`
      : DEFERRED_IDS.includes(idOf(filename)) ? 'pending (deferred)' : 'pending';
    console.log(`${state.padEnd(20)} ${checksum.slice(0, 12)}  ${filename}`);
  }
}

async function verifyBaselineMigrations(client) {
  const failures = [];
  for (const id of BASELINE_IDS) {
    const filename = fileForId(id);
    const { checksum } = readMigration(filename);
    console.log(`${filename}\n  sha256 ${checksum}`);
    const { results, failed } = await runChecks(SCHEMA_EFFECTS[id], client);
    printResults(results);
    failures.push(...failed.map((description) => `${id}: ${description}`));
  }
  return failures;
}

async function verifyBaseline(client) {
  const failures = await verifyBaselineMigrations(client);
  console.log(failures.length ? `\n${failures.length} check(s) failed.` : '\nAll baseline migrations verified.');
  if (failures.length) process.exitCode = 1;
}

async function baseline(client) {
  const failures = await verifyBaselineMigrations(client);
  if (failures.length) {
    throw new Error(`Nothing was recorded. Failed checks:\n  ${failures.join('\n  ')}`);
  }
  await client.query('BEGIN');
  try {
    await client.query(CREATE_TRACKING_TABLE);
    for (const id of BASELINE_IDS) {
      const filename = fileForId(id);
      await client.query(
        `INSERT INTO schema_migrations (filename, checksum, method, verified_at)
         VALUES ($1, $2, 'baseline', NOW()) ON CONFLICT (filename) DO NOTHING`,
        [filename, readMigration(filename).checksum],
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
  console.log(`\nRecorded ${BASELINE_IDS.length} verified migrations.`);
}

function parseSelection(args) {
  if (args.length === 0) {
    throw new Error(`Name the migrations to run, for example: apply ${ALLOWED_IDS[0]}`);
  }
  const ids = [...new Set(args)].sort();
  for (const id of ids) {
    if (!/^\d{3}$/.test(id) || !fileForId(id)) throw new Error(`Unknown migration: ${id}`);
    if (DEFERRED_IDS.includes(id)) throw new Error(`Migration ${id} is deferred and cannot be run.`);
    if (BASELINE_IDS.includes(id)) throw new Error(`Migration ${id} is part of the baseline and is never replayed.`);
    if (!ALLOWED_IDS.includes(id)) throw new Error(`Migration ${id} is not on the allowlist.`);
  }
  return ids;
}

async function apply(client, ids) {
  const recorded = await recordedMigrations(client);
  if (!recorded) throw new Error('Run the baseline step first.');
  const missing = BASELINE_IDS.filter((id) => !recorded.has(fileForId(id)));
  if (missing.length) throw new Error(`Baseline is incomplete: ${missing.join(', ')}`);
  assertChecksumsUnchanged(recorded);

  for (const id of ids) {
    const filename = fileForId(id);
    if (recorded.has(filename)) throw new Error(`Migration ${id} is already recorded.`);

    const database = await assertConnectedDatabase(client);
    const prerequisites = await runChecks(PREREQUISITES[id], client);
    if (prerequisites.failed.length) {
      throw new Error(`Migration ${id} prerequisites failed: ${prerequisites.failed.join('; ')}`);
    }

    const { sql, checksum } = readMigration(filename);
    console.log(`${filename} on ${database}\n  sha256 ${checksum}`);
    try {
      await client.query(sql);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw new Error(`Migration ${id} failed and was not recorded: ${err.message}`);
    }

    const effects = await runChecks(SCHEMA_EFFECTS[id], client);
    printResults(effects.results);
    if (effects.failed.length) {
      throw new Error(`Migration ${id} ran but was not recorded. Failed checks: ${effects.failed.join('; ')}`);
    }
    await record(client, filename, checksum, 'executed');
    console.log(`  recorded ${id}`);
  }
}

async function main() {
  const [command = 'status', ...args] = process.argv.slice(2);
  const commands = {
    status: showStatus,
    'verify-baseline': verifyBaseline,
    baseline,
    apply: (client) => apply(client, selection),
  };
  if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command: ${command}`);

  const selection = command === 'apply' ? parseSelection(args) : [];
  if (command !== 'apply' && args.length) throw new Error(`${command} takes no arguments.`);

  // Everything above runs before any connection is opened.
  const client = new Client({ connectionString: connectionString() });
  await client.connect();
  try {
    await assertConnectedDatabase(client);
    if (CONFIRMED_COMMANDS.includes(command)) await confirmTarget(client);
    await commands[command](client);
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
  () => finish(process.exitCode || 0),
  (err) => {
    console.error(`Migration failed: ${err.message}`);
    finish(1);
  },
);
