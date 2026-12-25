// Load this first in every test file: it selects the in-memory store and gives
// each test process its own random signing key.
const crypto = require('node:crypto');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
require('./email');
