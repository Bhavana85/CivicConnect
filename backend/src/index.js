require('dotenv').config({
  path: require('path').resolve(__dirname, '../.env'),
  quiet: true
});

const { assertSecurityConfig } = require('./config/security');

// Catch startup errors
process.on('uncaughtException', (err) => {
  console.error('Uncaught server exception.');
  process.exit(1);
});

function exitWithError(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
}

try {
  assertSecurityConfig();
} catch (err) {
  exitWithError(err.message);
}

const app = require('./app');
const db = require('./models/db');

const PORT = process.env.PORT || 5000;

// ── Start ─────────────────────────────────────────────────────────────────────
db.verifyConnection()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`\n🏛️  CivicConnect API running on http://localhost:${PORT}`);
      console.log(`📋 Health check: http://localhost:${PORT}/health\n`);
    });
  })
  .catch(() => exitWithError('Cannot connect to the database configured by DEMO_DATABASE_URL.'));

module.exports = app;
