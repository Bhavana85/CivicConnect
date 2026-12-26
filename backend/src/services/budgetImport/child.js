/**
 * CivicConnect: reads one budget document in its own process.
 *
 * The parent stops this process when reading takes too long, so a difficult file cannot hold
 * up the server. The file arrives in memory and is never written to disk.
 */

'use strict';

const { readDocument } = require('./read');

process.once('message', async ({ buffer }) => {
  let reply;
  try {
    reply = { result: await readDocument(Buffer.from(buffer)) };
  } catch (err) {
    // Only a code goes back; the file's content never reaches a log.
    const missing = err.code === 'ERR_MODULE_NOT_FOUND' || err.code === 'MODULE_NOT_FOUND';
    reply = { code: missing ? 'READER_UNAVAILABLE' : err.name === 'Error' && /^[A-Z_]+$/.test(err.code || '') ? err.code : 'UNREADABLE' };
  }
  process.send(reply, () => process.exit(0));
});
