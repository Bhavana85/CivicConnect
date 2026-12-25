/**
 * CivicConnect: public sign-up
 *
 * Registration never signs anyone in and never says whether an email already has an account.
 * What happens depends on the email, but the caller always gets the same answer:
 *
 *  - New email: a citizen account is created (signup_pending) and a code is emailed to it.
 *  - Email of a never-verified sign-up: the account's details and password are replaced,
 *    its old codes are cancelled and its old sessions are ended (token_version is raised),
 *    then a fresh code is emailed. This is the only kind of account a sign-up may replace.
 *  - Any other email (verified, older, government, admin, deactivated): nothing about that
 *    account changes. A short notice is emailed to the address instead.
 *
 * If sending is not set up, or the daily cap is reached, every sign-up fails the same way
 * before anything is created, so verification can never be skipped.
 */

'use strict';

const userStore = require('../models/userStore');
const codes = require('../models/emailCodeStore');
const verification = require('./emailVerification');

const isDuplicate = (err) => err && err.code === '23505';

async function signUp(details) {
  await verification.assertCanSend();

  const existing = await userStore.findByEmailWithHash(details.email);

  if (!existing) {
    let created;
    try {
      created = await userStore.createPendingCitizen(details);
    } catch (err) {
      // The phone number belongs to another account. Say nothing different.
      if (isDuplicate(err)) return;
      throw err;
    }
    await verification.sendCodeTo(created);
    return;
  }

  // Too soon after the last email for this address: change nothing, send nothing.
  if (await verification.isThrottled(existing)) return;

  if (!userStore.isReplaceableSignup(existing)) {
    await verification.sendNotice(existing);
    return;
  }

  let replaced;
  try {
    replaced = await userStore.replaceSignup(existing.id, details);
  } catch (err) {
    if (isDuplicate(err)) return;
    throw err;
  }
  if (!replaced) {
    await verification.sendNotice(existing);
    return;
  }
  await codes.retireAllForUser(replaced.id);
  await verification.sendCodeTo(replaced);
}

module.exports = { signUp };
