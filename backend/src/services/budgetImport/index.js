'use strict';

const { fork } = require('node:child_process');
const path = require('node:path');
const { LIMITS, ImportError } = require('./limits');

let busy = false;

/** Reads one file at a time, in a child process that is stopped when it takes too long. */
function readInChild(buffer, timeoutMs = LIMITS.documentMs) {
  if (busy) return Promise.reject(new ImportError('BUSY'));
  busy = true;
  return new Promise((resolve, reject) => {
    // The child needs none of the server's settings or secrets.
    const env = { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP };
    const child = fork(path.join(__dirname, 'child.js'), [], { env, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: ['--max-old-space-size=512'] });
    let done = false;
    const finish = (error, result) => {
      if (done) return;
      done = true;
      busy = false;
      clearTimeout(timer);
      child.kill('SIGKILL');
      if (error) reject(error); else resolve(result);
    };
    const timer = setTimeout(() => finish(new ImportError('TIMEOUT')), timeoutMs);
    child.once('message', (reply) => finish(reply.code ? new ImportError(reply.code) : null, reply.result));
    child.once('error', () => finish(new ImportError('UNREADABLE')));
    child.once('exit', () => finish(new ImportError('UNREADABLE')));
    child.send({ buffer });
  });
}

module.exports = { readInChild };
