const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const { assertSecurityConfig } = require('./config/security');

// Catch startup errors
process.on('uncaughtException', (err) => {
  console.error('❌ UNCAUGHT EXCEPTION:', err.message);
  console.error(err.stack);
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
  .catch((err) => exitWithError(`Cannot connect to the database: ${err.message}`));

module.exports = app;
