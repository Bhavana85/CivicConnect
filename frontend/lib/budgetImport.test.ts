import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows, toDraft, type ExistingItem, type ReadRow } from './budgetImport.ts';

const items: ExistingItem[] = [{ id: 1, fiscal_year: 2025, department: 'Water Supply', category: 'Works', allocated_amount: 1000, spent_amount: 100 }];
const read = (over: Partial<ReadRow> = {}) => toDraft({
  fiscal_year: 2025, department: 'Water Supply', category: 'Works', allocated_amount: 1000, spent_amount: 100, unclear: [], ...over,
});
const one = (over: Partial<ReadRow>, canManage = true) => checkRows([read(over)], items, canManage)[0];

test('new, changed, unchanged, unclear and invalid rows', () => {
  assert.equal(one({ department: 'Roads' }).status, 'new');
  assert.equal(one({ allocated_amount: 2000 }).status, 'changed');
  assert.equal(one({}).status, 'unchanged');
  assert.equal(one({ spent_amount: 200, unclear: ['low_confidence'] }).status, 'unclear');
  assert.equal(one({ fiscal_year: null }).status, 'invalid');
  assert.equal(one({ spent_amount: 5000 }).status, 'invalid');
});

test('a missing value is never filled in', () => {
  assert.equal(one({ department: 'Roads', spent_amount: null }).status, 'invalid');
  assert.equal(one({ department: 'Roads', category: '' }).status, 'invalid');
  const kept = one({ allocated_amount: null, spent_amount: 300, category: '' });
  assert.deepEqual(kept.payload, { id: 1, expected: { allocated_amount: 1000, spent_amount: 100 }, spent_amount: 300 });
});

test('another officer can only send the spent amount of an existing item', () => {
  const changed = one({ allocated_amount: 2000, spent_amount: 300 }, false);
  assert.deepEqual(changed.payload, { id: 1, expected: { allocated_amount: 1000, spent_amount: 100 }, spent_amount: 300 });
  assert.ok(changed.reasons.includes('allocated_ignored'));
  assert.equal(one({ department: 'Roads' }, false).status, 'invalid');
  assert.equal(one({ allocated_amount: 2000 }, false).payload, null);
});

test('typing in a field removes the doubt about it, and repeated rows are invalid', () => {
  const row = { ...read({ spent_amount: 150, unclear: ['no_unit'] }), touched: ['spent'] };
  assert.equal(checkRows([row], items, true)[0].status, 'changed');
  assert.deepEqual(checkRows([read(), read()], items, true).map((c) => c.status), ['invalid', 'invalid']);
});
