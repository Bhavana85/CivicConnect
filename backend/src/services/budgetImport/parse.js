/**
 * CivicConnect: turning a document's table into budget rows.
 *
 * Pure rules, shared by DOCX, PDF and photos. A value that is missing or cannot be read stays
 * empty and is reported: nothing is ever filled in by guessing.
 */

'use strict';

const UNITS = { lakh: 1e5, crore: 1e7 };
const LAKH = /(?<![a-z])(?:lakhs?|lacs?)(?![a-z])|ಲಕ್ಷ(?:ಗಳಲ್ಲಿ|ದಲ್ಲಿ|ಗಳು)?/i;
const CRORE = /(?<![a-z])(?:crores?|crs?\.?)(?![a-z])|ಕೋಟಿ(?:ಗಳಲ್ಲಿ|ಯಲ್ಲಿ|ಗಳು)?/i;
const CURRENCY = /₹|(?<![a-z])(?:rs\.?|inr|rupees)(?![a-z])|ರೂಪಾಯಿ(?:ಗಳಲ್ಲಿ|ಗಳು)?|ರೂ\.?/i;

const COLUMN = {
  year: /(?<![a-z])(?:year|fy)(?![a-z])|ವರ್ಷ/i,
  department: /department|dept|ಇಲಾಖೆ/i,
  category: /category|head of account|ವರ್ಗ/i,
  allocated: /allocat|sanction|budgeted|budget amount|ಹಂಚಿಕೆ|ಅನುದಾನ/i,
  spent: /spent|expenditure|utili[sz]ed|ಖರ್ಚು|ವೆಚ್ಚ/i,
};
const TOTAL = /^(?:grand\s+|sub\s*-?\s*)?total\b|^(?:ಒಟ್ಟು|ಒಟ್ಟಾರೆ)/i;
const NOTHING = /^(?:|-+|—|–|nil|n\/?a)$/i;
const MIN_CONFIDENCE = 75;
// Fonts that do not say which characters they hold give these (common in Kannada PDFs).
const BROKEN = /[\u0000\uFFFD\uE000-\uF8FF]/;

const tidy = (text) => String(text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const asciiDigits = (text) => text.replace(/[೦-೯]/g, (d) => String(d.charCodeAt(0) - 0x0CE6));
const unitOf = (text) => {
  const lakh = LAKH.test(text);
  const crore = CRORE.test(text);
  return lakh === crore ? null : lakh ? 'lakh' : 'crore';
};

/**
 * One cell. `value` is in rupees (the unit applied), or null. `bad` means there is text that
 * is not an amount. `unit` / `currency` say what the cell itself stated.
 */
function parseAmount(raw, defaultUnit = null) {
  const text = asciiDigits(tidy(raw));
  if (NOTHING.test(text)) return { value: null, bad: false };
  if (LAKH.test(text) && CRORE.test(text)) return { value: null, bad: true };
  const unit = unitOf(text);
  const currency = CURRENCY.test(text);
  const number = text.replace(LAKH, '').replace(CRORE, '').replace(CURRENCY, '').replace(/\/-/g, '').replace(/^[\s:.]+|[\s.]+$/g, '');
  // Western (1,234,567) or Indian (12,34,567) grouping, or none.
  if (!/^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3}|\d+)(?:\.\d+)?$/.test(number)) return { value: null, bad: true };
  const paise = Number(number.replace(/,/g, '')) * (UNITS[unit || defaultUnit] || 1) * 100;
  if (!Number.isFinite(paise) || Math.abs(paise - Math.round(paise)) > 1e-3) return { value: null, bad: true };
  return { value: Math.round(paise) / 100, bad: false, unit, currency };
}

/** "2025-26", "2025-2026" or a year on its own: the first year, or null. */
function yearOf(text) {
  const value = asciiDigits(tidy(text));
  const range = /(?<!\d)(20\d{2})\s*[-–—/]\s*(20\d{2}|\d{2})(?![\d/-])/.exec(value);
  if (range) return Number(range[2].slice(-2)) === (Number(range[1]) + 1) % 100 ? Number(range[1]) : null;
  const single = /^(?:fy\s*)?(20\d{2})$/i.exec(value);
  return single ? Number(single[1]) : null;
}

/** The one financial year named in the text around the table; null when none or several. */
function findYear(lines) {
  const years = new Set();
  for (const line of lines) {
    const value = asciiDigits(tidy(line));
    for (const match of value.matchAll(/(?<![\d/-])20\d{2}\s*[-–—/]\s*(?:20\d{2}|\d{2})(?![\d/-])/g)) {
      const year = yearOf(match[0]);
      if (year) years.add(year);
    }
    const named = /(?:year|ವರ್ಷ|budget|ಬಜೆಟ್)\s*[:\-]?\s*(20\d{2})(?![\d/-])/i.exec(value);
    if (named) years.add(Number(named[1]));
  }
  return years.size === 1 ? [...years][0] : null;
}

/** A unit or currency declared for the whole page, e.g. "All amounts in ₹ lakh". */
function pageNote(lines) {
  const units = new Set();
  let currency = false;
  let mentioned = false;
  for (const line of lines) {
    const value = tidy(line);
    const about = /(?:\bin\b|₹|\brs\b|amounts?|figures?|rupees|\binr\b).{0,25}?(?:lakh|lac|crore|\bcr\b)|(?:ಲಕ್ಷ|ಕೋಟಿ)\S*ಲ್ಲಿ|(?:ಮೊತ್ತ|ರೂ).{0,25}?(?:ಲಕ್ಷ|ಕೋಟಿ)/i.test(value);
    if (LAKH.test(value) || CRORE.test(value)) mentioned = true;
    if (about && unitOf(value)) units.add(unitOf(value));
    if (CURRENCY.test(value)) currency = true;
  }
  const unit = units.size === 1 ? [...units][0] : null;
  // Lakh or crore named on the page without one clear meaning: a bare number cannot be trusted.
  return { unit, conflict: !unit && mentioned, currency };
}

function headerColumns(cells) {
  const found = {};
  cells.forEach((cell, index) => {
    const text = tidy(cell.text);
    if (/%|percent|rate/i.test(text)) return;
    for (const [name, pattern] of Object.entries(COLUMN)) {
      if (found[name] === undefined && pattern.test(text)) { found[name] = index; break; }
    }
  });
  return found.department !== undefined && (found.allocated !== undefined || found.spent !== undefined) ? found : null;
}

/**
 * @param tables  each a list of rows, each a list of cells { text, conf? }
 * @param context the lines of text around the tables
 * @returns { rows, columns }
 */
function parseTables(tables, context) {
  const note = pageNote(context);
  const year = findYear(context);
  const rows = [];
  let damaged = false; // a heading with unreadable letters may hide a whole column
  const columns = { category: false, allocated: false, spent: false };

  for (const table of tables) {
    let at = null;
    let header = null;
    for (const cells of table) {
      const heading = headerColumns(cells);
      if (heading) {
        at = heading;
        header = cells.map((c) => tidy(c.text));
        if (header.some((text) => BROKEN.test(text))) damaged = true;
        for (const name of Object.keys(columns)) if (at[name] !== undefined) columns[name] = true;
        continue;
      }
      if (!at) continue;
      const cell = (name) => (at[name] === undefined ? '' : tidy(cells[at[name]]?.text));
      const department = cell('department');
      const category = cell('category');
      if (!department && !cell('allocated') && !cell('spent')) continue;
      if (TOTAL.test(department)) continue;

      const unclear = new Set();
      const amount = (name) => {
        if (at[name] === undefined) return null;
        const head = header[at[name]];
        const fallback = unitOf(head) || note.unit;
        const parsed = parseAmount(cell(name), fallback);
        if (parsed.bad) unclear.add(`bad_${name}`);
        else if (parsed.value === null) unclear.add(`missing_${name}`);
        else if (parsed.value !== 0 && !parsed.unit) {
          if (!unitOf(head) && note.conflict) unclear.add('unit_conflict');
          else if (!fallback && !parsed.currency && !CURRENCY.test(head) && !note.currency) unclear.add('no_unit');
        }
        return parsed.value;
      };
      const allocated = amount('allocated');
      const spent = amount('spent');
      const fiscalYear = at.year === undefined ? year : yearOf(cell('year'));
      if (!fiscalYear) unclear.add('missing_year');
      if (cells.some((c) => c.conf !== undefined && c.text && c.conf < MIN_CONFIDENCE)) unclear.add('low_confidence');
      if (BROKEN.test(department + category)) unclear.add('text_unclear');

      rows.push({
        fiscal_year: fiscalYear,
        department,
        category,
        allocated_amount: allocated,
        spent_amount: spent,
        unclear: [...unclear],
      });
    }
  }
  if (!rows.length) damaged = tables.some((table) => table.some((cells) => cells.some((c) => BROKEN.test(c.text))));
  return { rows, columns, damaged };
}

/** Words of one line that sit close together form a cell. */
function cellsOfLine(words) {
  const cells = [];
  for (const word of [...words].sort((a, b) => a.x - b.x)) {
    const last = cells.at(-1);
    if (last && word.x - (last.x + last.w) < word.h * 1.1) {
      last.text += (word.x - (last.x + last.w) > word.h * 0.15 ? ' ' : '') + word.text;
      last.w = word.x + word.w - last.x;
      if (word.conf !== undefined) last.conf = Math.min(last.conf ?? 100, word.conf);
    } else {
      cells.push({ ...word });
    }
  }
  return cells;
}

/**
 * Rebuilds a table from words with positions (PDF text or text recognition). y grows down.
 * @returns { table, context }
 */
function tableFromWords(words) {
  const lines = [];
  for (const word of [...words].sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2))) {
    const middle = word.y + word.h / 2;
    const line = lines.at(-1);
    if (line && Math.abs(middle - line.middle) < Math.max(word.h, line.h) * 0.6) {
      line.words.push(word);
      line.h = Math.max(line.h, word.h);
    } else {
      lines.push({ middle, h: word.h, words: [word] });
    }
  }

  const table = [];
  const context = [];
  let columns = null; // left edges of the heading cells
  for (const line of lines) {
    const cells = cellsOfLine(line.words);
    if (headerColumns(cells)) {
      columns = cells.map((c) => c.x);
      table.push(cells.map((c) => ({ text: c.text })));
      continue;
    }
    const text = cells.map((c) => c.text).join(' ');
    // Before the table, and footnotes that run across it without a gap, are context.
    if (!columns || (cells.length === 1 && cells[0].x + cells[0].w > (columns[1] ?? Infinity) + line.h * 4)) {
      context.push(text);
      continue;
    }
    const row = columns.map(() => ({ text: '' }));
    for (const cell of cells) {
      let index = 0;
      while (index + 1 < columns.length && cell.x + line.h * 1.5 >= columns[index + 1]) index += 1;
      row[index].text = tidy(`${row[index].text} ${cell.text}`);
      if (cell.conf !== undefined) row[index].conf = Math.min(row[index].conf ?? 100, cell.conf);
    }
    table.push(row);
  }
  return { table, context };
}

module.exports = { parseAmount, parseTables, tableFromWords, findYear };
