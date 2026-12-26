/**
 * CivicConnect: the rules that turn a document's table into budget rows.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAmount, parseTables, tableFromWords, findYear } = require('../src/services/budgetImport/parse');

const table = (header, ...rows) => [header, ...rows].map((r) => r.map((text) => ({ text })));
const read = (rows, context = []) => parseTables([rows], context).rows;

test('amounts are read with lakh and crore units in English and Kannada', () => {
  assert.equal(parseAmount('12.5 lakh').value, 1250000);
  assert.equal(parseAmount('₹ 3 Crore').value, 30000000);
  assert.equal(parseAmount('2.75 Cr.').value, 27500000);
  assert.equal(parseAmount('Rs. 1,23,45,678.50/-').value, 12345678.5);
  assert.equal(parseAmount('೧೨ ಲಕ್ಷ').value, 1200000);
  assert.equal(parseAmount('0.5 ಕೋಟಿ').value, 5000000);
  assert.equal(parseAmount('0').value, 0);
});

test('nothing unreadable or missing becomes a number', () => {
  for (const text of ['', '-', '—', 'Nil', 'NA']) assert.equal(parseAmount(text).value, null, text);
  for (const text of ['12a5', '1,2500', 'about 5 lakh', '5 lakh crore', '-300', '12.5.1', '1.23456789 lakh']) {
    assert.deepEqual([parseAmount(text).value, parseAmount(text).bad], [null, true], text);
  }
});

test('the unit comes from the cell, then the column heading, then a note on the page', () => {
  const header = ['Department', 'Allocated (₹ in lakhs)', 'Spent'];
  const [first, second] = read(table(header, ['Water', '10', '2 crore'], ['Roads', '1 crore', '5']), ['All amounts in ₹ crore']);
  assert.deepEqual([first.allocated_amount, first.spent_amount], [1000000, 20000000]);
  assert.deepEqual([second.allocated_amount, second.spent_amount], [10000000, 50000000]);
});

test('a page note with "Rs." applies, and an unclear mention of lakh marks bare numbers', () => {
  const header = ['Year', 'Department', 'Allocated (₹)', 'Spent (₹)'];
  const [noted] = read(table(header, ['2025-26', 'Water', '12.5', '2']), ['Amounts in Rs. lakh']);
  assert.deepEqual([noted.allocated_amount, noted.spent_amount, noted.unclear], [1250000, 200000, []]);
  const [doubt] = read(table(header, ['2025-26', 'Water', '12.5', '2']), ['Lakh and crore figures follow']);
  assert.deepEqual(doubt.unclear, ['unit_conflict']);
});

test('a number with no unit or currency anywhere is marked unclear', () => {
  const [row] = read(table(['Year', 'Department', 'Allocated', 'Spent'], ['2025-26', 'Water', '12.5', '2']));
  assert.deepEqual([row.allocated_amount, row.unclear], [12.5, ['no_unit']]);
  const [clear] = read(table(['Year', 'Department', 'Allocated (₹)', 'Spent (₹)'], ['2025-26', 'Water', '1200', '2']));
  assert.deepEqual(clear.unclear, []);
});

test('the year comes from its column or from one heading, never from a guess', () => {
  const header = ['Department', 'Allocated (₹)', 'Spent (₹)'];
  assert.equal(read(table(header, ['Water', '10', '1']), ['Budget for Financial Year 2025-26'])[0].fiscal_year, 2025);
  assert.equal(read(table(header, ['Water', '10', '1']), ['Printed on 01/04/2025'])[0].fiscal_year, null);
  assert.equal(read(table(header, ['Water', '10', '1']), ['Budget 2024-25', 'Budget 2025-26'])[0].fiscal_year, null);
  assert.equal(findYear(['ಆರ್ಥಿಕ ವರ್ಷ 2026-27']), 2026);
  assert.equal(read(table(['Year', ...header], ['2027', 'Water', '10', '1']))[0].fiscal_year, 2027);
});

test('blank cells stay empty, totals are left out and an absent column is reported', () => {
  const { rows, columns } = parseTables([table(['Department', 'Allocated (₹)'], ['Water', ''], ['Total', '500'], ['ಒಟ್ಟು', '500'])], []);
  assert.deepEqual(rows.map((r) => [r.department, r.allocated_amount, r.spent_amount]), [['Water', null, null]]);
  assert.deepEqual(columns, { category: false, allocated: true, spent: false });
});

test('a table without a department and an amount column is not a budget', () => {
  assert.equal(parseTables([table(['Name', 'Phone'], ['A', '1'])], []).rows.length, 0);
});

test('positioned words are put back into columns, also under Kannada headings', () => {
  const w = (text, x, y, conf = 95) => ({ text, x, y, w: text.length * 6, h: 10, conf });
  const words = [
    w('ಇಲಾಖೆ', 10, 50), w('ಹಂಚಿಕೆ', 200, 50), w('(₹', 240, 50), w('ಲಕ್ಷ)', 255, 50), w('ಖರ್ಚು', 350, 50), w('(₹', 385, 50), w('ಲಕ್ಷ)', 400, 50),
    w('Water', 10, 70), w('Supply', 43, 70), w('12.5', 205, 71), w('3', 355, 70),
    w('Roads', 10, 90), w('40', 205, 90, 40), w('9', 355, 90),
  ];
  const { table: found, context } = tableFromWords(words);
  const { rows } = parseTables([found], context);
  assert.deepEqual(rows.map((r) => [r.department, r.allocated_amount, r.spent_amount]), [['Water Supply', 1250000, 300000], ['Roads', 4000000, 900000]]);
  assert.deepEqual(rows[1].unclear, ['missing_year', 'low_confidence']);
});

test('a heading with unreadable letters is reported, so no column is silently lost', () => {
  const table = [[{ text: 'Department' }, { text: 'Allocated' }, { text: '\u0000pent' }], [{ text: 'Roads' }, { text: '5' }, { text: '1' }]];
  assert.equal(parseTables([table], []).damaged, true);
  table[0][2] = { text: 'Spent' };
  table[1][0] = { text: 'Ro\u0000ds' };
  const { rows, damaged } = parseTables([table], []);
  assert.equal(damaged, false);
  assert.ok(rows[0].unclear.includes('text_unclear'));
});

test('the published Word sample has correct checksums, no author details and reads as written', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const zlib = require('node:zlib');
  const { readDocument } = require('../src/services/budgetImport/read');
  const file = fs.readFileSync(path.join(__dirname, '../../docs/samples/budget/Sample_budget.docx'));

  // Walk the zip's central directory and check each entry's CRC-32.
  const end = file.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const names = [];
  for (let n = 0, at = file.readUInt32LE(end + 16); n < file.readUInt16LE(end + 10); n += 1) {
    const size = file.readUInt32LE(at + 20);
    const local = file.readUInt32LE(at + 42);
    const name = file.toString('utf8', at + 46, at + 46 + file.readUInt16LE(at + 28));
    const start = local + 30 + file.readUInt16LE(local + 26) + file.readUInt16LE(local + 28);
    const data = file.subarray(start, start + size);
    const raw = file.readUInt16LE(at + 10) === 8 ? zlib.inflateRawSync(data) : data;
    assert.equal(file.readUInt32LE(at + 16), zlib.crc32(raw), name);
    assert.equal(file.readUInt32LE(local + 14), zlib.crc32(raw), name);
    names.push(name);
    at += 46 + file.readUInt16LE(at + 28) + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  assert.ok(names.includes('word/document.xml'));
  assert.ok(!names.some((name) => name.startsWith('docProps/')), 'no document properties');

  const { rows } = await readDocument(file);
  assert.deepEqual(rows.map((r) => [r.fiscal_year, r.department, r.category, r.allocated_amount, r.spent_amount, r.unclear.length]), [
    [2031, 'Sample Roads', 'Road repair', 25000000, 4000000, 0],
    [2031, 'Sample Water Supply', 'Pipelines', 18000000, 7250000, 0],
    [2031, 'Sample Solid Waste', 'Collection', 9625000, 3000000, 0],
    [2031, 'Sample Street Lighting', 'LED lamps', 4500000, 0, 0],
    [2031, 'Sample Parks', 'Maintenance', 1250000, 475000, 0],
  ]);
});

