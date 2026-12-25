'use strict';

// Terminal prompt shared by the password scripts. A hidden answer is never echoed.
function prompt(label, { hidden }) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('Run this command in an interactive terminal.'));
      return;
    }
    process.stdout.write(label);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    let value = '';
    const stop = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener('data', onData);
      process.stdin.removeListener('end', onEnd);
      process.stdout.write('\n');
    };
    const onEnd = () => {
      stop();
      reject(new Error('Input ended before the prompt was answered.'));
    };
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') {
          stop();
          reject(new Error('Cancelled.'));
          return;
        }
        if (char === '\r' || char === '\n') {
          stop();
          resolve(value);
          return;
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
        } else {
          value += char;
          if (!hidden) process.stdout.write(char);
        }
      }
    };
    process.stdin.on('data', onData);
    process.stdin.on('end', onEnd);
  });
}

module.exports = { prompt };
