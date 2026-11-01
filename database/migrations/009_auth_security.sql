-- Migration: 009_auth_security.sql
-- Description: Account deactivation, server-side session invalidation, and
-- case-insensitive email uniqueness.
--
-- Additive only: existing users keep their data and stay active.

BEGIN;

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS is_active      BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deactivated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS token_version  INTEGER NOT NULL DEFAULT 0;

-- Prevents two accounts that differ only by letter case.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (LOWER(email));

COMMIT;
