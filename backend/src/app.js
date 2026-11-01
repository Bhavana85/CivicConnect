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
app.use(express.json({ limit: '10mb' }));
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

// ── 404 Handler ───────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// ── Global Error Handler ─────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('Express error:', err.stack);
  res.status(err.status || 500).json({
    error: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
  });
});

module.exports = app;
