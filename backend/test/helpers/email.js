// Test email: every test process gets a fake sender that records what it was asked to send,
// and a random code secret. Nothing here talks to EmailJS.
const crypto = require('node:crypto');
const emailSender = require('../../src/services/emailSender');

process.env.EMAIL_CODE_SECRET = crypto.randomBytes(32).toString('hex');
process.env.EMAIL_DAILY_CAP = '100000';

/** A sender that records its messages. Options can switch it off or make it fail. */
function fakeSender(state = {}) {
  const fake = {
    sent: [],
    configured: true,
    failWith: null,
    ...state,
    isConfigured() { return fake.configured; },
    async sendEmail(email) {
      if (fake.failWith) throw fake.failWith;
      fake.sent.push(email);
    },
  };
  return fake;
}

const defaultSender = fakeSender();
const installDefaultSender = () => { defaultSender.sent.length = 0; emailSender.useSender(defaultSender); };
installDefaultSender();

/** Pulls the 6-digit code out of the text of a verification email. */
const codeFrom = (email) => (email.message.match(/code is: (\d{6})/) || [])[1];

module.exports = { fakeSender, defaultSender, installDefaultSender, codeFrom };
