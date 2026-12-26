/**
 * CivicConnect: importing budget rows from a document.
 */

require('./helpers/env');

const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../src/app');
const db = require('../src/models/db');
const { sessionCookie } = require('./helpers/session');
const { makeDocx, makePdf, zip } = require('./fixtures/documents');
const { readInChild } = require('../src/services/budgetImport');
const { LIMITS } = require('../src/services/budgetImport/limits');

let server; let base;
const SENIOR = sessionCookie(1);
const CITIZEN = sessionCookie(2);
const OFFICER = sessionCookie(3);
const HEADER = ['Department', 'Category', 'Allocated (₹ in lakhs)', 'Spent (₹ in lakhs)'];

const call = (path, { cookie, body, type = 'application/json', headers = {} } = {}) => fetch(`${base}/api/budget${path}`, {
  method: 'POST',
  headers: { 'Content-Type': type, 'X-CC-CSRF': '1', ...(cookie ? { Cookie: cookie } : {}), ...headers },
  body: type === 'application/json' ? JSON.stringify(body) : body,
});
const preview = (file, cookie = SENIOR) => call('/import/preview', { cookie, body: file, type: 'application/octet-stream' });
const confirm = (rows, cookie = SENIOR) => call('/import', { cookie, body: { rows } });
const snapshot = () => JSON.stringify([db.store.budget_items, db.store.budget_item_changes || []]);
const docx = (...rows) => makeDocx(['SAMPLE budget, Financial Year 2031-32'], [HEADER, ...rows]);
const item = { fiscal_year: 2031, department: 'Import Dept', category: 'Works', allocated_amount: 500000, spent_amount: 100000 };
const seed = (id, over = {}) => { const row = { id, ...item, ...over }; db.store.budget_items.push(row); return row; };

test.before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
test.beforeEach(() => { db.store.budget_items.length = 0; db.store.budget_item_changes = []; });

test('a DOCX and a PDF are read into rows, and reading saves nothing', async () => {
  seed(901);
  const before = snapshot();
  const fromDocx = await preview(docx(['Import Dept', 'Works', '6', '1.5'], ['ನೀರು ಸರಬರಾಜು', '', '2 crore', '']), OFFICER);
  assert.equal(fromDocx.status, 200);
  const read = await fromDocx.json();
  assert.equal(read.type, 'docx');
  assert.deepEqual(read.rows.map((r) => [r.fiscal_year, r.department, r.category, r.allocated_amount, r.spent_amount, r.unclear]), [
    [2031, 'Import Dept', 'Works', 600000, 150000, []],
    [2031, 'ನೀರು ಸರಬರಾಜು', '', 20000000, null, ['missing_spent']],
  ]);
  const pdf = makePdf([[[40, 40, 'SAMPLE budget 2031-32 (amounts in Rs. lakh)'], [40, 80, 'Department'], [260, 80, 'Allocated'], [380, 80, 'Spent'],
    [40, 100, 'Road Works'], [260, 100, '12.50'], [380, 100, '3'], [40, 120, 'Total'], [260, 120, '12.50']]]);
  const fromPdf = await (await preview(pdf)).json();
  assert.deepEqual(fromPdf.rows.map((r) => [r.fiscal_year, r.department, r.allocated_amount, r.spent_amount, r.unclear]), [[2031, 'Road Works', 1250000, 300000, []]]);
  assert.equal(snapshot(), before, 'previewing, and so cancelling, changes nothing');
});

test('unreadable, wrong, empty, oversized, scanned and over-long files are refused with a reason', async () => {
  const cases = [
    ['text pretending to be a document', Buffer.from('Department,Allocated\nRoads,5'), 415, 'UNSUPPORTED_TYPE'],
    ['a zip that is not a Word file', zip({ 'a.txt': 'hello' }), 415, 'UNSUPPORTED_TYPE'],
    ['nothing', Buffer.alloc(0), 400, 'EMPTY'],
    ['a damaged PDF', Buffer.from('%PDF-1.7\nnot really'), 422, 'UNREADABLE'],
    ['a damaged DOCX', docx().subarray(0, 200), 422, 'UNREADABLE'],
    ['a document without a table', makeDocx(['Just a letter'], [['Name', 'Phone'], ['x', 'y']]), 422, 'NO_TABLE'],
    ['a scan saved as PDF', makePdf([[]]), 422, 'SCANNED_PDF'],
    ['an 11 page PDF', makePdf(Array.from({ length: 11 }, () => [[40, 40, 'x']])), 422, 'TOO_MANY_PAGES'],
    ['an 11 page DOCX', makeDocx([], [HEADER], { pages: 11 }), 422, 'TOO_MANY_PAGES'],
    ['a zip bomb', zip({ 'word/document.xml': ' '.repeat(LIMITS.maxXmlBytes + 10) }), 413, 'TOO_LARGE'],
    ['101 rows', docx(...Array.from({ length: 101 }, (_, i) => [`D${i}`, 'x', '1', '1'])), 422, 'TOO_MANY_ROWS'],
  ];
  for (const [name, file, status, code] of cases) {
    const response = await preview(file);
    assert.deepEqual([response.status, (await response.json()).code], [status, code], name);
  }
  const huge = await preview(Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(LIMITS.maxBytes)]));
  assert.equal(huge.status, 413);
});

test('reading is stopped when it takes too long', async () => {
  await assert.rejects(readInChild(docx(['A', 'B', '1', '1']), 1), { code: 'TIMEOUT' });
  assert.equal((await readInChild(docx(['A', 'B', '1', '1']))).rows.length, 1);
});

test('citizens and signed-out people are refused both steps', async () => {
  const before = snapshot();
  for (const [cookie, status] of [[CITIZEN, 403], [null, 401]]) {
    assert.equal((await preview(docx(['A', 'B', '1', '1']), cookie)).status, status);
    assert.equal((await confirm([item], cookie)).status, status);
  }
  assert.equal(snapshot(), before);
});

test('a senior officer confirms new and changed rows; other items are not touched or deleted', async () => {
  seed(902);
  const other = seed(903, { category: 'Not in the document' });
  const response = await confirm([
    { id: 902, allocated_amount: 700000, spent_amount: 200000, expected: { allocated_amount: 500000, spent_amount: 100000 } },
    { ...item, category: 'New works' },
  ]);
  assert.deepEqual([response.status, await response.json()], [200, { created: 1, updated: 1 }]);
  assert.equal(db.store.budget_items.length, 3);
  assert.equal(db.store.budget_items.find((b) => b.id === 902).allocated_amount, 700000);
  assert.deepEqual(db.store.budget_items.find((b) => b.id === 903), other);
  assert.deepEqual(db.store.budget_item_changes.map((c) => [c.action, c.changed_by]), [['update', 1], ['create', 1]]);
});

test('another officer can change only the spent amount', async () => {
  seed(904);
  const expected = { allocated_amount: 500000, spent_amount: 100000 };
  const refused = [
    [{ id: 904, allocated_amount: 900000, expected }],
    [{ ...item, category: 'New' }],
    [{ id: 904, spent_amount: 1, expected }, { ...item, category: 'New' }],
  ];
  const before = snapshot();
  for (const rows of refused) assert.equal((await confirm(rows, OFFICER)).status, 403, JSON.stringify(rows));
  assert.equal(snapshot(), before);
  assert.equal((await confirm([{ id: 904, spent_amount: 250000, expected }], OFFICER)).status, 200);
  assert.equal(db.store.budget_items[0].spent_amount, 250000);
});

test('one bad row saves none of them', async () => {
  seed(905);
  const expected = { allocated_amount: 500000, spent_amount: 100000 };
  const good = { id: 905, spent_amount: 120000, expected };
  const before = snapshot();
  const cases = [
    [[good, { ...item, category: 'Bad', spent_amount: undefined }], 400],
    [[good, { ...item, category: 'Bad', allocated_amount: 0 }], 400],
    [[good, { ...item, category: 'Bad', spent_amount: 600000 }], 400],
    [[good, { ...item }], 409],
    [[{ ...item, category: 'Twice' }, { ...item, category: 'Twice' }], 409],
    [[good, good], 400],
    [[good, { id: 999999, spent_amount: 1, expected }], 404],
    [[{ ...good, expected: { allocated_amount: 500000, spent_amount: 1 } }], 409],
    [[{ id: 905, department: 'Renamed', expected }], 400],
    [[], 400],
    [Array.from({ length: 101 }, () => good), 400],
  ];
  for (const [rows, status] of cases) assert.equal((await confirm(rows)).status, status, JSON.stringify(rows).slice(0, 120));
  assert.equal(snapshot(), before);
});

test('confirming needs the CSRF header', async () => {
  assert.equal((await call('/import', { cookie: SENIOR, body: { rows: [item] }, headers: { 'X-CC-CSRF': '' } })).status, 403);
});
