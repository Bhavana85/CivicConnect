-- Migration: 013_password_reset_codes.sql
-- Description: Allow a third kind of email code, 'password_reset', for the Forgot password flow.
--
-- Changes one CHECK constraint on email_codes.purpose, nothing else. No column, table, index or
-- privilege is added, so the backend role needs no new grant. Existing rows stay valid
-- ('verify_email' and 'notice' are still allowed). Needs migration 012 first.
--
-- The existing constraint is found by what it checks (it is the CHECK on the purpose column),
-- not by a guessed name, then replaced under the name email_codes_purpose_check. Running this
-- file twice is harmless.
--
-- Run it as the table owner (the postgres user), in this single transaction.

BEGIN;

DO $$
DECLARE
    old_name TEXT;
BEGIN
    IF to_regclass('public.email_codes') IS NULL THEN
        RAISE EXCEPTION 'email_codes does not exist: apply migration 012 first';
    END IF;

    FOR old_name IN
        SELECT c.conname
        FROM pg_constraint c
        WHERE c.conrelid = 'public.email_codes'::regclass
          AND c.contype = 'c'
          AND c.conkey = ARRAY[(SELECT a.attnum FROM pg_attribute a
                                WHERE a.attrelid = c.conrelid AND a.attname = 'purpose')]
    LOOP
        EXECUTE format('ALTER TABLE public.email_codes DROP CONSTRAINT %I', old_name);
    END LOOP;

    ALTER TABLE public.email_codes
        ADD CONSTRAINT email_codes_purpose_check
        CHECK (purpose IN ('verify_email', 'notice', 'password_reset'));
END
$$;

-- Rollback (manual, review first). Remove or retire reset rows, then restore the old check:
--   DELETE FROM email_codes WHERE purpose = 'password_reset';
--   ALTER TABLE email_codes DROP CONSTRAINT email_codes_purpose_check;
--   ALTER TABLE email_codes ADD CONSTRAINT email_codes_purpose_check CHECK (purpose IN ('verify_email', 'notice'));

COMMIT;
