const { COOKIE_NAME, signSession } = require('../../src/services/session');

/** Cookie header value for a valid session belonging to the given user. */
function sessionCookie(id, tokenVersion = 0) {
  return `${COOKIE_NAME}=${signSession({ id, token_version: tokenVersion })}`;
}

module.exports = { sessionCookie };
