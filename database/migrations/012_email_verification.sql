-- Migration: 012_email_verification.sql
-- Description: Email ownership check for citizen accounts.
--
-- Additive only. Existing accounts are NOT marked verified and are NOT marked as
-- sign-up-pending (signup_pending defaults to FALSE), so the sign-up flow can never
-- overwrite them. Codes are stored as keyed hashes, never in clear.
--
-- users.signup_pending is TRUE only for a citizen account created by the new sign-up flow
-- that has not yet proved it owns the email. Only such an account may be re-registered
-- (replaced) by a later sign-up with the same email. It is set to FALSE on verification.
--
-- email_codes rows also serve as the send log used for the resend cooldown and the daily
-- sending cap. Rows with purpose 'notice' record an "account already exists" email.

BEGIN;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS signup_pending BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS email_codes (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose     VARCHAR(20) NOT NULL DEFAULT 'verify_email' CHECK (purpose IN ('verify_email', 'notice')),
    code_hash   TEXT        NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    attempts    INTEGER     NOT NULL DEFAULT 0,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_codes_user ON email_codes (user_id, purpose, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_codes_created ON email_codes (created_at);

-- Rollback (manual, review first):
--   DROP TABLE IF EXISTS email_codes;
--   ALTER TABLE users DROP COLUMN IF EXISTS signup_pending, DROP COLUMN IF EXISTS email_verified_at;
-- Housekeeping, later: DELETE FROM email_codes WHERE created_at < NOW() - INTERVAL '35 days';

COMMIT;
