-- Migration: 010_otp_security.sql
-- Description: One OTP record per user, with a counter for failed attempts.
--
-- Additive only. The unique constraint fixes the ON CONFLICT (user_id) upsert,
-- which cannot work without it.

BEGIN;

ALTER TABLE residency_verifications
    ADD COLUMN IF NOT EXISTS otp_attempts INTEGER NOT NULL DEFAULT 0;

ALTER TABLE residency_verifications
    ADD CONSTRAINT residency_verifications_user_id_key UNIQUE (user_id);

COMMIT;
