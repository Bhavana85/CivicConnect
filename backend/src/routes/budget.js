const express = require('express');
const db = require('../models/db');
const { authMiddleware, requirePermission } = require('../middleware/authMiddleware');
const { hasPermission } = require('../middleware/permissions');
const { TEXT_LIMITS } = require('../config/limits');
const { idParam, isValidId, textError } = require('../middleware/validation');
const { budgetImportLimiter } = require('../middleware/rateLimits');
const { readInChild } = require('../services/budgetImport');
const { LIMITS: IMPORT_LIMITS } = require('../services/budgetImport/limits');

const router = express.Router();

router.param('id', idParam('budget item'));

// Reading is public. Adding an item, or changing anything but the spent amount, needs
// budget.manage; budget.update_spent allows the spent amount only. Every change is recorded
// in budget_item_changes (migration 015) in the same transaction as the change itself.
const FIELDS = ['fiscal_year', 'department', 'category', 'description', 'allocated_amount', 'spent_amount'];
const MAX_AMOUNT = 1e12; // rupees; well inside NUMERIC(15,2)

const isAmount = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= MAX_AMOUNT
  && Number(n.toFixed(2)) === n;

/** What a saved item must satisfy. Returns an error message or null. */
function itemError(item) {
  if (!Number.isInteger(item.fiscal_year) || item.fiscal_year < 2000 || item.fiscal_year > 2100) {
    return 'fiscal_year must be a year from 2000 to 2100.';
  }
  const text = textError(item.department, 'department', TEXT_LIMITS.budget_name, { required: true })
    || textError(item.category, 'category', TEXT_LIMITS.budget_name, { required: true })
    || textError(item.description, 'description', TEXT_LIMITS.budget_description);
  if (text) return text;
  if (!isAmount(item.allocated_amount) || item.allocated_amount === 0) {
    return 'allocated_amount must be more than 0 rupees, with at most 2 decimals.';
  }
  if (!isAmount(item.spent_amount)) return 'spent_amount must be 0 or more rupees, with at most 2 decimals.';
  if (item.spent_amount > item.allocated_amount) return 'spent_amount cannot exceed allocated_amount.';
  return null;
}

/** Only the recorded fields, with PostgreSQL's numeric strings turned into numbers. */
const values = (row) => ({
  fiscal_year: row.fiscal_year,
  department: typeof row.department === 'string' ? row.department.trim() : row.department,
  category: typeof row.category === 'string' ? row.category.trim() : row.category ?? null,
  description: row.description || null,
  allocated_amount: row.allocated_amount,
  spent_amount: row.spent_amount,
});
const stored = (row) => ({
  ...values(row), id: row.id,
  allocated_amount: Number(row.allocated_amount), spent_amount: Number(row.spent_amount),
});

const memoryChanges = () => (db.store.budget_item_changes ||= []);
const sameItem = (a, b) => a.fiscal_year === b.fiscal_year
  && a.department === b.department && a.category === b.category;
const duplicate = (res) => res.status(409).json({ error: 'This year already has an item with that department and category.', code: 'DUPLICATE' });
const DUPLICATE_SQL = `SELECT 1 FROM budget_items
  WHERE fiscal_year = $1 AND department = $2 AND category = $3 AND id IS DISTINCT FROM $4`;
const CHANGE_SQL = `INSERT INTO budget_item_changes (budget_item_id, changed_by, action, old_values, new_values)
  VALUES ($1, $2, $3, $4, $5)`;

router.get('/manage', authMiddleware, requirePermission('budget.update_spent'), async (req, res) => {
  try {
    if (db.isInMemory) {
      const items = db.store.budget_items.map((item) => {
        const last = memoryChanges().filter((c) => String(c.budget_item_id) === String(item.id)).at(-1);
        const by = last && db.store.users.find((u) => String(u.id) === String(last.changed_by));
        return { ...stored(item), changed_by_name: by?.full_name ?? null, changed_at: last?.changed_at ?? null };
      });
      return res.json({ items });
    }
    const result = await db.query(
      `SELECT b.*, c.changed_at, u.full_name AS changed_by_name
         FROM budget_items b
         LEFT JOIN LATERAL (SELECT changed_by, changed_at FROM budget_item_changes
                             WHERE budget_item_id = b.id ORDER BY changed_at DESC LIMIT 1) c ON TRUE
         LEFT JOIN users u ON u.id = c.changed_by
        ORDER BY b.fiscal_year DESC, b.department, b.category`,
    );
    res.json({
      items: result.rows.map((r) => ({ ...stored(r), changed_by_name: r.changed_by_name, changed_at: r.changed_at })),
    });
  } catch (err) {
    console.error('[budget manage]', err.message);
    res.status(500).json({ error: 'Failed to fetch budget items.' });
  }
});

router.post('/', authMiddleware, requirePermission('budget.manage'), async (req, res) => {
  const body = req.body ?? {};
  const input = { spent_amount: 0 };
  for (const field of FIELDS) if (body[field] !== undefined) input[field] = body[field];
  const error = itemError(input);
  if (error) return res.status(400).json({ error });
  const item = values(input);
  try {
    if (db.isInMemory) {
      if (db.store.budget_items.some((b) => sameItem(b, item))) return duplicate(res);
      const row = { id: db.store.nextId++, ...item };
      db.store.budget_items.push(row);
      memoryChanges().push({ budget_item_id: row.id, changed_by: req.user.id, action: 'create', old_values: null, new_values: item, changed_at: new Date().toISOString() });
      return res.status(201).json({ item: row });
    }
    const created = await db.transaction(async (client) => {
      const same = await client.query(DUPLICATE_SQL, [item.fiscal_year, item.department, item.category, null]);
      if (same.rows.length) return null;
      const { rows } = await client.query(
        `INSERT INTO budget_items (fiscal_year, department, category, description, allocated_amount, spent_amount)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        FIELDS.map((f) => item[f]),
      );
      await client.query(CHANGE_SQL, [rows[0].id, req.user.id, 'create', null, JSON.stringify(item)]);
      return rows[0];
    });
    if (!created) return duplicate(res);
    res.status(201).json({ item: stored(created) });
  } catch (err) {
    console.error('[budget create]', err.message);
    res.status(500).json({ error: 'Failed to add the budget item.' });
  }
});

// ── Import from a document ───────────────────────────────────────────────────
// Reading saves nothing: it returns the rows found, for the officer to check and correct.
// The file stays in memory and is dropped with the request.
const IMPORT_STATUS = { TOO_LARGE: 413, UNSUPPORTED_TYPE: 415, BUSY: 429, TIMEOUT: 422, READER_UNAVAILABLE: 503 };

router.post('/import/preview', authMiddleware, requirePermission('budget.update_spent'), budgetImportLimiter,
  express.raw({ type: 'application/octet-stream', limit: IMPORT_LIMITS.maxBytes }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'No file was sent.', code: 'EMPTY' });
    try {
      res.json(await readInChild(req.body));
    } catch (err) {
      const code = err.code || 'UNREADABLE';
      res.status(IMPORT_STATUS[code] || 422).json({ error: 'The document could not be read.', code });
    }
  });

/** A refusal that must undo the whole import. */
class Refused extends Error {
  constructor(status, code, row, message) {
    super(message);
    Object.assign(this, { status, code, row });
  }
}

const UPDATE_KEYS = ['id', 'allocated_amount', 'spent_amount', 'expected'];

/** Checks who may send this row and its shape, before anything is read or written. */
function checkImportRow(user, row, index, seen) {
  const manage = hasPermission(user, 'budget.manage');
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Refused(400, 'INVALID', index, 'Each row must be an object.');
  if (row.id === undefined) {
    if (!manage) throw new Refused(403, 'FORBIDDEN', index, 'Only a senior officer can add budget items.');
    return;
  }
  if (!isValidId(String(row.id))) throw new Refused(400, 'INVALID', index, 'Invalid budget item id.');
  if (seen.has(String(row.id))) throw new Refused(400, 'INVALID', index, 'The same item appears twice.');
  seen.add(String(row.id));
  if (Object.keys(row).some((key) => !UPDATE_KEYS.includes(key))) {
    throw new Refused(400, 'INVALID', index, 'An import changes only the amounts of an existing item.');
  }
  if (!manage && row.allocated_amount !== undefined) throw new Refused(403, 'FORBIDDEN', index, 'You may change only the spent amount.');
  if (row.allocated_amount === undefined && row.spent_amount === undefined) throw new Refused(400, 'INVALID', index, 'Nothing to change.');
}

/** The new values of an existing item; refused if it changed since the officer saw it. */
function importUpdate(current, row, index) {
  const before = values(stored(current));
  const seen = row.expected ?? {};
  if (seen.allocated_amount !== before.allocated_amount || seen.spent_amount !== before.spent_amount) {
    throw new Refused(409, 'STALE', index, 'This item was changed by someone else. Read the document again.');
  }
  const after = { ...before };
  for (const field of ['allocated_amount', 'spent_amount']) if (row[field] !== undefined) after[field] = row[field];
  const error = itemError(after);
  if (error) throw new Refused(400, 'INVALID', index, error);
  return { before, after: values(after) };
}

/** A new item must state every amount; nothing is assumed. */
function importCreate(row, index) {
  const input = {};
  for (const field of FIELDS) if (row[field] !== undefined) input[field] = row[field];
  const error = itemError(input);
  if (error) throw new Refused(400, 'INVALID', index, error);
  return values(input);
}

const DUPLICATE_ROW = (index) => new Refused(409, 'DUPLICATE', index, 'This year already has an item with that department and category.');

// All confirmed rows are saved together or not at all. An item that is not in the list is
// left alone: an import never deletes.
router.post('/import', authMiddleware, requirePermission('budget.update_spent'), async (req, res) => {
  const rows = req.body?.rows;
  if (!Array.isArray(rows) || !rows.length || rows.length > IMPORT_LIMITS.maxRows) {
    return res.status(400).json({ error: `rows must be a list of 1 to ${IMPORT_LIMITS.maxRows}.`, code: 'INVALID' });
  }
  const done = { created: 0, updated: 0 };
  try {
    const seen = new Set();
    rows.forEach((row, index) => checkImportRow(req.user, row, index, seen));

    if (db.isInMemory) {
      const items = db.store.budget_items.map((item) => ({ ...item }));
      let nextId = db.store.nextId;
      const changes = rows.map((row, index) => {
        if (row.id === undefined) {
          const item = importCreate(row, index);
          if (items.some((b) => sameItem(b, item))) throw DUPLICATE_ROW(index);
          const added = { id: nextId++, ...item };
          items.push(added);
          done.created += 1;
          return { budget_item_id: added.id, action: 'create', old_values: null, new_values: item };
        }
        const current = items.find((b) => String(b.id) === String(row.id));
        if (!current) throw new Refused(404, 'NOT_FOUND', index, 'Budget item not found.');
        const { before, after } = importUpdate(current, row, index);
        Object.assign(current, after);
        done.updated += 1;
        return { budget_item_id: current.id, action: 'update', old_values: before, new_values: after };
      });
      db.store.budget_items.splice(0, db.store.budget_items.length, ...items);
      db.store.nextId = nextId;
      memoryChanges().push(...changes.map((c) => ({ ...c, changed_by: req.user.id, changed_at: new Date().toISOString() })));
      return res.json(done);
    }

    await db.transaction(async (client) => {
      for (const [index, row] of rows.entries()) {
        if (row.id === undefined) {
          const item = importCreate(row, index);
          const same = await client.query(DUPLICATE_SQL, [item.fiscal_year, item.department, item.category, null]);
          if (same.rows.length) throw DUPLICATE_ROW(index);
          const created = await client.query(
            `INSERT INTO budget_items (fiscal_year, department, category, description, allocated_amount, spent_amount)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            FIELDS.map((f) => item[f]),
          );
          await client.query(CHANGE_SQL, [created.rows[0].id, req.user.id, 'create', null, JSON.stringify(item)]);
          done.created += 1;
        } else {
          const found = await client.query('SELECT * FROM budget_items WHERE id = $1 FOR UPDATE', [row.id]);
          if (!found.rows[0]) throw new Refused(404, 'NOT_FOUND', index, 'Budget item not found.');
          const { before, after } = importUpdate(found.rows[0], row, index);
          await client.query(
            'UPDATE budget_items SET allocated_amount = $1, spent_amount = $2, last_updated = NOW() WHERE id = $3',
            [after.allocated_amount, after.spent_amount, row.id],
          );
          await client.query(CHANGE_SQL, [row.id, req.user.id, 'update', JSON.stringify(before), JSON.stringify(after)]);
          done.updated += 1;
        }
      }
    });
    res.json(done);
  } catch (err) {
    if (err instanceof Refused) return res.status(err.status).json({ error: err.message, code: err.code, row: err.row });
    console.error('[budget import]', err.message);
    res.status(500).json({ error: 'Failed to import the budget items.' });
  }
});

router.patch('/:id', authMiddleware, requirePermission('budget.update_spent'), async (req, res) => {
  const body = req.body ?? {};
  const changes = {};
  for (const field of FIELDS) if (body[field] !== undefined) changes[field] = body[field];
  if (!Object.keys(changes).length) return res.status(400).json({ error: 'Nothing to change.' });
  if (Object.keys(changes).some((f) => f !== 'spent_amount') && !hasPermission(req.user, 'budget.manage')) {
    return res.status(403).json({ error: 'You may change only the spent amount.' });
  }
  const { id } = req.params;

  // Merges the request into the current row; { status, error } when it is not acceptable.
  const merge = (row) => {
    const before = values(stored(row));
    const merged = { ...before, ...changes };
    const error = itemError(merged);
    return error ? { error } : { before, after: values(merged) };
  };

  try {
    if (db.isInMemory) {
      const row = db.store.budget_items.find((b) => String(b.id) === id);
      if (!row) return res.status(404).json({ error: 'Budget item not found.' });
      const { error, before, after } = merge(row);
      if (error) return res.status(400).json({ error });
      if (db.store.budget_items.some((b) => b !== row && sameItem(b, after))) return duplicate(res);
      Object.assign(row, after);
      memoryChanges().push({ budget_item_id: row.id, changed_by: req.user.id, action: 'update', old_values: before, new_values: after, changed_at: new Date().toISOString() });
      return res.json({ item: stored(row) });
    }
    const outcome = await db.transaction(async (client) => {
      const found = await client.query('SELECT * FROM budget_items WHERE id = $1 FOR UPDATE', [id]);
      if (!found.rows[0]) return { status: 404, error: 'Budget item not found.' };
      const { error, before, after } = merge(found.rows[0]);
      if (error) return { status: 400, error };
      const same = await client.query(DUPLICATE_SQL, [after.fiscal_year, after.department, after.category, id]);
      if (same.rows.length) return { status: 409 };
      const { rows } = await client.query(
        `UPDATE budget_items SET fiscal_year = $1, department = $2, category = $3, description = $4,
                allocated_amount = $5, spent_amount = $6, last_updated = NOW()
          WHERE id = $7 RETURNING *`,
        [...FIELDS.map((f) => after[f]), id],
      );
      await client.query(CHANGE_SQL, [id, req.user.id, 'update', JSON.stringify(before), JSON.stringify(after)]);
      return { item: stored(rows[0]) };
    });
    if (outcome.status === 409) return duplicate(res);
    if (outcome.error) return res.status(outcome.status).json({ error: outcome.error });
    res.json({ item: outcome.item });
  } catch (err) {
    console.error('[budget update]', err.message);
    res.status(500).json({ error: 'Failed to change the budget item.' });
  }
});

// ── GET /api/budget?year=2024 ─────────────────────────────────────────────────
router.get('/', async (req, res) => {
  const { year = 2024, department } = req.query;
  try {
    if (db.isInMemory) {
      let items = db.store.budget_items.filter(b => b.fiscal_year === parseInt(year));
      if (department) items = items.filter(b => b.department === department);
      return res.json({ budget_items: items, fiscal_year: parseInt(year) });
    }
    const conditions = ['fiscal_year = $1'];
    const values = [parseInt(year)];
    if (department) { conditions.push('department = $2'); values.push(department); }
    const result = await db.query(
      `SELECT * FROM budget_items WHERE ${conditions.join(' AND ')} ORDER BY allocated_amount DESC`, values
    );
    res.json({ budget_items: result.rows, fiscal_year: parseInt(year) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch budget data.' });
  }
});

// ── GET /api/budget/summary?year=2024 ────────────────────────────────────────
router.get('/summary', async (req, res) => {
  const { year = 2024 } = req.query;
  try {
    if (db.isInMemory) {
      const items = db.store.budget_items.filter(b => b.fiscal_year === parseInt(year));
      const departments = items.map(b => ({
        department: b.department,
        total_allocated: b.allocated_amount,
        total_spent: b.spent_amount,
        utilization_pct: Math.round((b.spent_amount / b.allocated_amount) * 1000) / 10,
      }));
      const totals = {
        total_allocated: items.reduce((s, b) => s + b.allocated_amount, 0),
        total_spent: items.reduce((s, b) => s + b.spent_amount, 0),
      };
      return res.json({ departments, totals, fiscal_year: parseInt(year) });
    }
    const result = await db.query(
      `SELECT department, SUM(allocated_amount) AS total_allocated, SUM(spent_amount) AS total_spent,
         ROUND(SUM(spent_amount) / NULLIF(SUM(allocated_amount), 0) * 100, 1) AS utilization_pct
       FROM budget_items WHERE fiscal_year = $1 GROUP BY department ORDER BY total_allocated DESC`, [parseInt(year)]
    );
    const totals = await db.query(
      `SELECT SUM(allocated_amount) AS total_allocated, SUM(spent_amount) AS total_spent
       FROM budget_items WHERE fiscal_year = $1`, [parseInt(year)]
    );
    res.json({ departments: result.rows, totals: totals.rows[0], fiscal_year: parseInt(year) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch budget summary.' });
  }
});

// ── GET /api/budget/years ─────────────────────────────────────────────────────
router.get('/years', async (req, res) => {
  try {
    if (db.isInMemory) {
      const years = [...new Set(db.store.budget_items.map(b => b.fiscal_year))].sort((a, b) => b - a);
      return res.json({ years });
    }
    const result = await db.query('SELECT DISTINCT fiscal_year FROM budget_items ORDER BY fiscal_year DESC');
    res.json({ years: result.rows.map(r => r.fiscal_year) });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch fiscal years.' });
  }
});

module.exports = router;
