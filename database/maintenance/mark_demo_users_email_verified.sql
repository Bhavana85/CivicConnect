-- Maintenance script (NOT a migration, never run automatically): mark chosen existing demo
-- citizens as having a verified email, so they can keep posting after migration 012.
--
-- Their addresses may be made up, so they could never receive a code. Run this only on the
-- demo database, only after reviewing it, and only after migration 012 has been applied.
--
-- HOW TO USE
--   1. Replace the three placeholders below with the exact emails of the demo citizens you want
--      to keep (lower case). Delete any lines you do not need, or add more.
--   2. Run it once with ROLLBACK at the end and read the SELECT output.
--   3. If the list is right, change ROLLBACK to COMMIT and run it again.
--
-- It only touches citizens whose email is not verified yet. It never touches government or
-- admin accounts and does not change passwords, sessions or signup_pending (existing users
-- have signup_pending = FALSE, so a sign-up can never replace them).

BEGIN;

-- 1. Preview: which accounts will change?
SELECT id, email, role, email_verified_at
FROM users
WHERE lower(email) IN ('<DEMO_CITIZEN_EMAIL_1>', '<DEMO_CITIZEN_EMAIL_2>', '<DEMO_CITIZEN_EMAIL_3>')
  AND role = 'citizen'
  AND email_verified_at IS NULL;

-- 2. The change.
UPDATE users
SET email_verified_at = NOW()
WHERE lower(email) IN ('<DEMO_CITIZEN_EMAIL_1>', '<DEMO_CITIZEN_EMAIL_2>', '<DEMO_CITIZEN_EMAIL_3>')
  AND role = 'citizen'
  AND email_verified_at IS NULL;

-- 3. Check: the number of rows above should match what you expected.
SELECT email, email_verified_at FROM users
WHERE lower(email) IN ('<DEMO_CITIZEN_EMAIL_1>', '<DEMO_CITIZEN_EMAIL_2>', '<DEMO_CITIZEN_EMAIL_3>');

ROLLBACK;  -- change to COMMIT; only after you have reviewed the output
