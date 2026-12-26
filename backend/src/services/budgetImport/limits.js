'use strict';

const LIMITS = {
  maxBytes: 5 * 1024 * 1024,
  maxPages: 10,
  maxRows: 100,
  maxXmlBytes: 5 * 1024 * 1024,
  maxPixels: 25e6,
  documentMs: 30 * 1000,
  imageMs: 90 * 1000,
};

/** A refusal the officer can be told about; `code` is translated by the web app. */
class ImportError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

module.exports = { LIMITS, ImportError };
