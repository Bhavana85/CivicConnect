/**
 * CivicConnect: from the bytes of an uploaded file to budget rows.
 *
 * The type is decided by the file's first bytes, never by its name or the browser's label.
 */

'use strict';

const { LIMITS, ImportError } = require('./limits');
const { parseTables, tableFromWords } = require('./parse');
const { readDocx } = require('./docx');
const { readPdf } = require('./pdf');

function typeOf(buffer) {
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buffer.length > 4 && buffer.readUInt32LE(0) === 0x04034b50) return 'docx'; // readDocx checks the content
  return null;
}

async function readDocument(buffer) {
  if (!buffer.length) throw new ImportError('EMPTY');
  if (buffer.length > LIMITS.maxBytes) throw new ImportError('TOO_LARGE');
  const type = typeOf(buffer);
  if (!type) throw new ImportError('UNSUPPORTED_TYPE');

  let tables;
  let context;
  if (type === 'docx') {
    ({ tables, context } = readDocx(buffer));
  } else {
    const found = tableFromWords(await readPdf(buffer));
    tables = [found.table];
    context = found.context;
  }
  const { rows, columns, damaged } = parseTables(tables, context);
  if (damaged) throw new ImportError('UNREADABLE_TEXT');
  if (!rows.length) throw new ImportError('NO_TABLE');
  if (rows.length > LIMITS.maxRows) throw new ImportError('TOO_MANY_ROWS');
  return { type, rows, columns };
}

module.exports = { readDocument, typeOf };
