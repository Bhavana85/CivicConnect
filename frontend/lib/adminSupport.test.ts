import test from 'node:test';
import assert from 'node:assert/strict';

import {
  describeCitizenSupport,
  filterReportsBySupport,
  getCitizenSupportCount,
  hasCitizenSupport,
  sortReportsBySupport,
} from './adminSupport.ts';

interface FakeReport {
  id: number;
  status: string;
  priority: string;
  upvotes: number;
  created_at: string;
}

const HOUR = 60 * 60 * 1000;

function makeReport(
  id: number,
  upvotes: number,
  overrides: Partial<FakeReport> = {},
): FakeReport {
  return {
    id,
    status: 'SUBMITTED',
    priority: 'MEDIUM',
    upvotes,
    created_at: new Date(Date.UTC(2026, 0, 1) + id * HOUR).toISOString(),
    ...overrides,
  };
}

const REPORTS: FakeReport[] = [
  makeReport(1, 0),
  makeReport(2, 42),
  makeReport(3, 1),
  makeReport(4, 12),
  makeReport(5, 0, { status: 'IN_PROGRESS', priority: 'CRITICAL' }),
  makeReport(6, 31, { status: 'SUBMITTED', priority: 'HIGH' }),
];

// ── 1. Support count ────────────────────────────────────────────────────────

test('reads the citizen support count from the complaint aggregate', () => {
  assert.equal(getCitizenSupportCount(makeReport(1, 42)), 42);
  assert.equal(getCitizenSupportCount({ upvotes: 12, created_at: '2026-01-01' }), 12);
  // A count that arrives as a string or a float is still normalised to a whole number.
  assert.equal(getCitizenSupportCount({ upvotes: '7' as unknown as number }), 7);
  assert.equal(getCitizenSupportCount({ upvotes: 3.9, created_at: '2026-01-01' }), 3);
});

test('normalises unusable support values to zero', () => {
  assert.equal(getCitizenSupportCount({ upvotes: null }), 0);
  assert.equal(getCitizenSupportCount({}), 0);
  assert.equal(getCitizenSupportCount({ upvotes: -5 }), 0);
  assert.equal(getCitizenSupportCount({ upvotes: Number.NaN }), 0);
  assert.equal(getCitizenSupportCount({ upvotes: 'many' as unknown as number }), 0);
  assert.equal(getCitizenSupportCount(undefined), 0);
  assert.equal(getCitizenSupportCount(null), 0);
});

test('hasCitizenSupport reflects whether any citizen supported the complaint', () => {
  assert.equal(hasCitizenSupport(makeReport(1, 1)), true);
  assert.equal(hasCitizenSupport(makeReport(1, 0)), false);
  assert.equal(hasCitizenSupport(undefined), false);
});

// ── 2. Zero supporters ──────────────────────────────────────────────────────

test('zero supporters renders a zero-state rather than a bare number', () => {
  assert.equal(
    describeCitizenSupport(0),
    'No citizens have indicated that this issue affects them yet.',
  );
  assert.equal(getCitizenSupportCount(makeReport(1, 0)), 0);
});

test('the most-supported filter excludes complaints with zero supporters', () => {
  const visible = filterReportsBySupport(REPORTS, 'most_supported');
  assert.deepEqual(
    visible.map((r) => r.id),
    [2, 3, 4, 6],
  );
  assert.equal(visible.some((r) => r.upvotes === 0), false);
});

// ── 3. Multiple supporters ──────────────────────────────────────────────────

test('a single supporter is described in the singular', () => {
  assert.equal(
    describeCitizenSupport(1),
    '1 citizen has indicated that this issue affects them.',
  );
  assert.equal(getCitizenSupportCount(makeReport(3, 1)), 1);
});

test('multiple supporters are described with the exact citizen count', () => {
  assert.equal(
    describeCitizenSupport(42),
    '42 citizens have indicated that this issue affects them.',
  );
  assert.equal(
    describeCitizenSupport(2),
    '2 citizens have indicated that this issue affects them.',
  );
});

// ── 4. Most-supported sorting ───────────────────────────────────────────────

test('most-supported sorting orders complaints by descending support', () => {
  const sorted = sortReportsBySupport(REPORTS);
  assert.deepEqual(
    sorted.map((r) => r.id),
    [2, 6, 4, 3, 5, 1],
  );
  assert.deepEqual(
    sorted.map((r) => r.upvotes),
    [42, 31, 12, 1, 0, 0],
  );
});

test('most-supported sorting puts the highest impact complaint first', () => {
  const sorted = sortReportsBySupport(REPORTS);
  assert.equal(getCitizenSupportCount(sorted[0]), 42);
});

test('most-supported sorting breaks ties with newest first and does not mutate input', () => {
  const tied = [
    makeReport(1, 5, { created_at: '2026-01-01T00:00:00.000Z' }),
    makeReport(2, 5, { created_at: '2026-01-03T00:00:00.000Z' }),
    makeReport(3, 5, { created_at: '2026-01-02T00:00:00.000Z' }),
  ];
  const originalOrder = tied.map((r) => r.id);

  assert.deepEqual(
    sortReportsBySupport(tied).map((r) => r.id),
    [2, 3, 1],
  );
  assert.deepEqual(tied.map((r) => r.id), originalOrder);
});

test('most-supported sorting is stable against complaints with no created_at', () => {
  const withoutTimestamps = [
    { id: 1, status: 'SUBMITTED', priority: 'LOW', upvotes: 2 } as FakeReport,
    { id: 2, status: 'SUBMITTED', priority: 'LOW', upvotes: 9 } as FakeReport,
  ];
  assert.deepEqual(
    sortReportsBySupport(withoutTimestamps).map((r) => r.id),
    [2, 1],
  );
});

test('most-supported sorting handles an empty complaint list', () => {
  assert.deepEqual(sortReportsBySupport([]), []);
});

// ── 5. Admin complaint details ──────────────────────────────────────────────

test('the details view shows the required impact sentence for each count', () => {
  assert.equal(
    describeCitizenSupport(getCitizenSupportCount(makeReport(1024, 42))),
    '42 citizens have indicated that this issue affects them.',
  );
  assert.equal(
    describeCitizenSupport(getCitizenSupportCount(makeReport(1, 0))),
    'No citizens have indicated that this issue affects them yet.',
  );
});

test('the details view never derives or exposes supporter identities', () => {
  const report = {
    ...makeReport(1, 42),
    user_id: 2,
    reporter_name: 'Demo Citizen',
    supporter_ids: [3, 4, 5],
  } as unknown as Parameters<typeof getCitizenSupportCount>[0];

  const sentence = describeCitizenSupport(getCitizenSupportCount(report));
  assert.match(sentence, /^42 citizens have indicated that this issue affects them\.$/);
  assert.equal(sentence.includes('Demo Citizen'), false);
  assert.equal(sentence.includes('supporter'), false);
});

// ── 6. Existing admin filters ───────────────────────────────────────────────

test('the all filter returns every complaint unchanged', () => {
  const visible = filterReportsBySupport(REPORTS, 'all');
  assert.equal(visible.length, REPORTS.length);
  assert.deepEqual(
    visible.map((r) => r.id),
    REPORTS.map((r) => r.id),
  );
});

test('the support filter composes with the existing status filter', () => {
  const statusFiltered = REPORTS.filter((r) => r.status === 'SUBMITTED');
  const combined = filterReportsBySupport(statusFiltered, 'most_supported');

  assert.deepEqual(
    combined.map((r) => r.id),
    [2, 3, 4, 6],
  );
  assert.equal(combined.every((r) => r.status === 'SUBMITTED'), true);
});

test('the support filter composes with the existing priority filter', () => {
  const priorityFiltered = REPORTS.filter((r) => r.priority === 'CRITICAL');
  assert.deepEqual(
    filterReportsBySupport(priorityFiltered, 'most_supported').map((r) => r.id),
    [],
  );

  const highPriority = REPORTS.filter((r) => r.priority === 'HIGH');
  assert.deepEqual(
    filterReportsBySupport(highPriority, 'most_supported').map((r) => r.id),
    [6],
  );
});

test('the support filter composes with the existing search filter', () => {
  const searched = REPORTS.filter((r) => String(r.id).includes('4'));
  assert.deepEqual(
    filterReportsBySupport(searched, 'most_supported').map((r) => r.id),
    [4],
  );

  const searchWithoutSupport = REPORTS.filter((r) => String(r.id).includes('5'));
  assert.deepEqual(filterReportsBySupport(searchWithoutSupport, 'most_supported'), []);
});

test('support sorting still applies after the existing filters narrow the list', () => {
  const statusFiltered = REPORTS.filter((r) => r.status === 'SUBMITTED');
  assert.deepEqual(
    sortReportsBySupport(filterReportsBySupport(statusFiltered, 'most_supported')).map(
      (r) => r.id,
    ),
    [2, 6, 4, 3],
  );
});
