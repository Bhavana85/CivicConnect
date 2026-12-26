/**
 * CivicConnect: the words of a PDF's text layer, with their positions (pdfjs-dist).
 */

'use strict';

const { LIMITS, ImportError } = require('./limits');

/** @returns words for tableFromWords; pages are stacked one under another. */
async function readPdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });
  let document;
  try {
    document = await task.promise;
  } catch {
    throw new ImportError('UNREADABLE'); // damaged or password protected
  }
  try {
    if (document.numPages > LIMITS.maxPages) throw new ImportError('TOO_MANY_PAGES');
    const words = [];
    let offset = 0;
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const { height } = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      for (const item of items) {
        if (!item.str.trim()) continue;
        const size = Math.hypot(item.transform[2], item.transform[3]) || item.height || 10;
        words.push({ text: item.str.trim(), x: item.transform[4], y: offset + height - item.transform[5] - size, w: item.width, h: size });
      }
      offset += height;
    }
    // No text at all: a scan or a picture saved as PDF.
    if (!words.length) throw new ImportError('SCANNED_PDF');
    return words;
  } finally {
    await task.destroy().catch(() => {});
  }
}

module.exports = { readPdf };
