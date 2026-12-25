/**
 * CivicConnect: outgoing email (the only module that knows about EmailJS)
 *
 * Email is sent through the EmailJS REST API, called from this server only, with Node's
 * built-in fetch. The browser never receives a code, a key or any EmailJS setting. To use
 * another provider later, replace the body of `sendEmail` (or install a different sender
 * with `useSender`); nothing else in the app talks to EmailJS.
 *
 * The caller builds the complete text. Only two values go to EmailJS:
 *   to_email  the recipient
 *   message   the full text
 * so the EmailJS template needs exactly {{to_email}} (as "To Email") and {{message}}.
 * The sending address is the Gmail account connected inside EmailJS; it is not in this code.
 *
 * Settings (backend/.env only):
 *   EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY, EMAILJS_PRIVATE_KEY
 * The EmailJS account must have "Allow EmailJS API for non-browser applications" switched on
 * (Account > Security), which is what lets the private key be used from a server.
 *
 * EmailJS allows 1 request per second, so sends are queued with a gap between them.
 * Failures are reported as EmailSendError; nothing here ever pretends a send worked.
 */

'use strict';

const ENDPOINT = 'https://api.emailjs.com/api/v1.0/email/send';
const REQUIRED = ['EMAILJS_SERVICE_ID', 'EMAILJS_TEMPLATE_ID', 'EMAILJS_PUBLIC_KEY', 'EMAILJS_PRIVATE_KEY'];

class EmailSendError extends Error {
  /**
   * @param {string} code  NOT_CONFIGURED | BUSY | REJECTED | FAILED
   * @param {boolean} maybeDelivered  true when the provider may have sent it anyway
   *   (timeout, network error, 5xx), so the attempt must still count against the quota.
   */
  constructor(code, message, { maybeDelivered = false } = {}) {
    super(message);
    this.name = 'EmailSendError';
    this.code = code;
    this.maybeDelivered = maybeDelivered;
  }
}

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createEmailJsSender({
  env = process.env,
  fetchImpl = (...args) => fetch(...args),
  minGapMs = 1100, // a little over the 1 request per second limit
  timeoutMs = 10000,
  maxQueue = 5,
  now = () => Date.now(),
  sleep = sleepFor,
} = {}) {
  let tail = Promise.resolve();
  let lastStart = 0;
  let waiting = 0;

  const isConfigured = () => REQUIRED.every((name) => typeof env[name] === 'string' && env[name].trim() !== '');

  async function post(payload) {
    let response;
    try {
      response = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      // Never log the payload: it holds the message (which may hold a code) and the keys.
      console.error('EmailJS request failed:', err.name);
      throw new EmailSendError('FAILED', 'The email service did not respond.', { maybeDelivered: true });
    }
    if (response.ok) return;
    const detail = String(await response.text().catch(() => '')).slice(0, 200);
    console.error('EmailJS refused the request:', response.status, detail);
    if (response.status >= 500) {
      throw new EmailSendError('FAILED', 'The email service had an error.', { maybeDelivered: true });
    }
    throw new EmailSendError('REJECTED', `The email service refused the request (${response.status}).`);
  }

  async function sendEmail({ to, message }) {
    if (!isConfigured()) throw new EmailSendError('NOT_CONFIGURED', 'Email sending is not set up.');
    if (waiting >= maxQueue) throw new EmailSendError('BUSY', 'The email queue is full.');

    const payload = {
      service_id: env.EMAILJS_SERVICE_ID.trim(),
      template_id: env.EMAILJS_TEMPLATE_ID.trim(),
      user_id: env.EMAILJS_PUBLIC_KEY.trim(),
      accessToken: env.EMAILJS_PRIVATE_KEY.trim(),
      template_params: { to_email: to, message },
    };

    waiting += 1;
    const run = tail.then(async () => {
      waiting -= 1;
      const wait = lastStart + minGapMs - now();
      if (wait > 0) await sleep(wait);
      lastStart = now();
      await post(payload);
    });
    tail = run.catch(() => {});
    return run;
  }

  return { isConfigured, sendEmail };
}

let active = createEmailJsSender();

/** Tests (and a future provider) install a different sender here. Pass null to restore EmailJS. */
function useSender(sender) {
  active = sender || createEmailJsSender();
}

module.exports = {
  EmailSendError,
  createEmailJsSender,
  useSender,
  isConfigured: () => active.isConfigured(),
  sendEmail: (email) => active.sendEmail(email),
};
