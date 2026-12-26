const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');

const db = require('./models/db');
const { allowedOrigins, trustProxySetting } = require('./config/security');
const { csrfProtection } = require('./middleware/csrf');
const reportsRouter = require('./routes/reports');
const budgetRouter  = require('./routes/budget');
const authRouter    = require('./routes/auth');
const forumRouter   = require('./routes/forum');
const alertsRouter  = require('./routes/alerts');
const analyticsRouter = require('./routes/analytics');
const notificationsRouter = require('./routes/notifications');
const feedbackRouter = require('./routes/feedback');
const usersRouter = require('./routes/users');

const { JSON_LIMIT_DEFAULT, JSON_LIMIT_IMAGE, usesImageBody } = require('./config/limits');

const smallJson = express.json({ limit: JSON_LIMIT_DEFAULT });
const imageJson = express.json({ limit: JSON_LIMIT_IMAGE });
// Up to 100 confirmed budget rows, which may have long Kannada names.
const importJson = express.json({ limit: '256kb' });

const app = express();

// Client addresses drive the rate limits. X-Forwarded-For is ignored unless a
// real reverse proxy is declared, because anyone can send that header.
app.set('trust proxy', trustProxySetting());

// ── Security & Middleware ────────────────────────────────────────────────────
app.use(helmet());
app.use(cors({
  origin: allowedOrigins(),
  credentials: true,
}));
// JSON bodies are small, except on the routes that carry an image as a data URL.
app.use((req, res, next) => {
  const parser = req.method === 'POST' && req.path === '/api/budget/import' ? importJson : usesImageBody(req) ? imageJson : smallJson;
  parser(req, res, next);
});
app.use(express.urlencoded({ extended: true }));
if (process.env.NODE_ENV !== 'test') app.use(morgan('dev'));

// ── Health Check ─────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    mode: db.isInMemory ? 'in-memory' : 'postgresql',
    service: 'CivicConnect API',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
  });
});

// ── API Routes ────────────────────────────────────────────────────────────────
app.use('/api', csrfProtection);
app.use('/api/reports', reportsRouter);
app.use('/api/budget',  budgetRouter);
app.use('/api/auth',    authRouter);
app.use('/api/forum',   forumRouter);
app.use('/api/alerts',  alertsRouter);
app.use('/api/analytics', analyticsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/feedback', feedbackRouter);
app.use('/api/users', usersRouter);

// ── 404 Handler ───────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// ── Global Error Handler ─────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'The request is too large.' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'The request body is not valid JSON.' });
  }
  console.error('Express error:', err.stack);
  res.status(err.status || 500).json({
    error: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
  });
});

module.exports = app;
