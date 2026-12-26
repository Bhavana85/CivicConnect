/**
 * What each imported row would do, recalculated as the officer edits it. The server checks
 * every value and permission again when the rows are confirmed.
 */

export interface ReadRow {
  fiscal_year: number | null;
  department: string;
  category: string;
  allocated_amount: number | null;
  spent_amount: number | null;
  unclear: string[];
}

export interface ExistingItem {
  id: number | string;
  fiscal_year: number;
  department: string;
  category: string;
  allocated_amount: number;
  spent_amount: number;
}

export interface DraftRow {
  year: string;
  department: string;
  category: string;
  allocated: string;
  spent: string;
  unclear: string[];
  /** Fields the officer has typed in; the reader's doubts about them no longer apply. */
  touched: string[];
}

export type RowStatus = 'new' | 'changed' | 'unchanged' | 'unclear' | 'invalid';

export interface CheckedRow {
  status: RowStatus;
  /** Why the row is invalid or unclear, or what will be left out. */
  reasons: string[];
  match: ExistingItem | null;
  /** What to send when this row is confirmed; null when it cannot be saved. */
  payload: Record<string, unknown> | null;
}

export const toDraft = (row: ReadRow): DraftRow => ({
  year: row.fiscal_year === null ? '' : String(row.fiscal_year),
  department: row.department,
  category: row.category,
  allocated: row.allocated_amount === null ? '' : String(row.allocated_amount),
  spent: row.spent_amount === null ? '' : String(row.spent_amount),
  unclear: row.unclear,
  touched: [],
});

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const same = (a: string, b: string) => {
  const tidy = (s: string) => s.normalize('NFC').replace(/&/g, ' and ').replace(/\s+/g, ' ').trim().toLowerCase();
  return tidy(a) === tidy(b);
};

/** A reader's doubt still applies while the officer has not typed in the field it is about. */
function doubts(row: DraftRow) {
  const about: Record<string, string[]> = {
    missing_year: ['year'],
    missing_allocated: ['allocated'],
    bad_allocated: ['allocated'],
    missing_spent: ['spent'],
    bad_spent: ['spent'],
    no_unit: ['allocated', 'spent'],
    unit_conflict: ['allocated', 'spent'],
    text_unclear: ['department', 'category'],
  };
  return row.unclear.filter((code) => !(about[code] || []).some((field) => row.touched.includes(field)));
}

function checkOne(row: DraftRow, items: ExistingItem[], canManage: boolean): CheckedRow {
  const invalid: string[] = [];
  const unclear = doubts(row);
  const year = /^20\d{2}$|^2100$/.test(row.year.trim()) ? Number(row.year) : null;
  const department = row.department.trim();
  const category = row.category.trim();
  if (!year) invalid.push('year');
  if (!department) invalid.push('department');

  const sameDepartment = items.filter((i) => i.fiscal_year === year && same(i.department, department));
  const match = category
    ? sameDepartment.find((i) => same(i.category, category)) || null
    : sameDepartment.length === 1 ? sameDepartment[0] : null;
  if (!category && sameDepartment.length > 1) invalid.push('choose_category');
  else if (!category && !match) invalid.push('category');

  // An empty field of an existing item means "leave it as it is"; a new item needs both.
  const amount = (text: string, old: number | undefined, reason: string) => {
    if (text.trim() === '') {
      if (old === undefined) invalid.push(reason);
      return old;
    }
    if (!AMOUNT.test(text.trim())) { invalid.push(reason); return old; }
    return Number(text);
  };
  let allocated = amount(row.allocated, match?.allocated_amount, 'allocated');
  const spent = amount(row.spent, match?.spent_amount, 'spent');
  const reasons: string[] = [];

  if (!canManage) {
    if (!match && !invalid.length) invalid.push('new_not_permitted');
    if (match && allocated !== match.allocated_amount) {
      reasons.push('allocated_ignored');
      allocated = match.allocated_amount;
    }
  }
  if (allocated !== undefined && allocated <= 0 && !invalid.includes('allocated')) invalid.push('allocated');
  if (allocated !== undefined && spent !== undefined && spent > allocated) invalid.push('spent_over');

  if (invalid.length) return { status: 'invalid', reasons: [...invalid, ...unclear, ...reasons], match, payload: null };

  let payload: Record<string, unknown> | null;
  if (!match) {
    payload = { fiscal_year: year, department, category, allocated_amount: allocated, spent_amount: spent };
  } else {
    payload = { id: match.id, expected: { allocated_amount: match.allocated_amount, spent_amount: match.spent_amount } };
    if (allocated !== match.allocated_amount) payload.allocated_amount = allocated;
    if (spent !== match.spent_amount) payload.spent_amount = spent;
    if (!('allocated_amount' in payload) && !('spent_amount' in payload)) payload = null;
  }
  const status = unclear.length ? 'unclear' : !match ? 'new' : payload ? 'changed' : 'unchanged';
  return { status, reasons: [...unclear, ...reasons], match, payload };
}

export function checkRows(rows: DraftRow[], items: ExistingItem[], canManage: boolean): CheckedRow[] {
  const checked = rows.map((row) => checkOne(row, items, canManage));
  // Two rows of the document for one budget item: the officer must remove or correct one.
  const keys = checked.map((c, i) => (c.match ? `id:${c.match.id}`
    : [rows[i].year, rows[i].department, rows[i].category].join('|').toLowerCase()));
  return checked.map((c, i) => (c.status !== 'invalid' && keys.indexOf(keys[i]) !== keys.lastIndexOf(keys[i])
    ? { ...c, status: 'invalid', reasons: ['twice', ...c.reasons], payload: null }
    : c));
}
