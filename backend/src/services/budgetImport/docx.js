/**
 * CivicConnect: the text and tables of a .docx file.
 *
 * A .docx is a zip of XML files. Only two of them are needed, so they are read here with
 * Node's own zlib, with a cap on how large each may unpack to.
 */

'use strict';

const zlib = require('node:zlib');
const { LIMITS, ImportError } = require('./limits');

/** The named entry of a zip held in memory, or null. */
function zipEntry(buffer, wanted) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > buffer.length) throw new ImportError('UNREADABLE');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== 0x02014b50) throw new ImportError('UNREADABLE');
    const method = buffer.readUInt16LE(at + 10);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const next = at + 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    if (buffer.toString('utf8', at + 46, at + 46 + nameLength) === wanted) {
      const local = buffer.readUInt32LE(at + 42);
      const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
      const data = buffer.subarray(start, start + size);
      if (method === 0) return data;
      if (method !== 8) throw new ImportError('UNREADABLE');
      try {
        return zlib.inflateRawSync(data, { maxOutputLength: LIMITS.maxXmlBytes });
      } catch (err) {
        throw new ImportError(err.code === 'ERR_BUFFER_TOO_LARGE' ? 'TOO_LARGE' : 'UNREADABLE');
      }
    }
    at = next;
  }
  return null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (whole, name) => {
  if (name[0] !== '#') return ENTITIES[name.toLowerCase()];
  const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});

/** @returns { tables, context } */
function readDocx(buffer) {
  const document = zipEntry(buffer, 'word/document.xml');
  if (!document) throw new ImportError('UNSUPPORTED_TYPE');
  const app = zipEntry(buffer, 'docProps/app.xml');
  const pages = app && Number(/<Pages>(\d+)<\/Pages>/.exec(app.toString('utf8'))?.[1]);
  if (pages > LIMITS.maxPages) throw new ImportError('TOO_MANY_PAGES');

  const tables = [];
  const context = [];
  let depth = 0; // tables inside tables are read as part of the outer cell
  let row = null;
  let cell = null;
  let line = '';
  // Deleted text of tracked changes is w:delText, so it is never read.
  const tokens = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<(\/?)w:(tbl|tr|tc|p|tab|br)(?=[\s/>])[^>]*?(\/?)>/g;
  for (const [, text, closing, tag, empty] of document.toString('utf8').matchAll(tokens)) {
    if (text !== undefined) { line += decode(text); continue; }
    if (tag === 'tab' || tag === 'br') { line += ' '; continue; }
    if (tag === 'tbl' && !empty) {
      depth += closing ? -1 : 1;
      if (!closing && depth === 1) tables.push([]);
    } else if (tag === 'tr' && depth === 1) {
      if (!closing) row = [];
      else if (row) { tables.at(-1).push(row); row = null; }
    } else if (tag === 'tc' && depth === 1) {
      if (!closing) cell = [];
      else if (cell && row) { row.push({ text: cell.join(' ') }); cell = null; }
    } else if (tag === 'p' && (closing || empty)) {
      if (cell) cell.push(line);
      else if (line.trim()) context.push(line);
      line = '';
    }
  }
  return { tables, context };
}

module.exports = { readDocx };
