-- Migration: 016_notification_access.sql
-- Description: Let the backend role create, list and mark in-app notifications.
--
-- No table, column or row is changed: the notifications table from 005 is used as it is.
-- An officer's status change now writes one notification in the same transaction, so the
-- backend role must be allowed to INSERT there, or status changes would fail.
--
--   SELECT, INSERT, UPDATE on notifications   (no DELETE)
--
-- The role is civicconnect_demo_app, or the one named in the setting civicconnect.app_role
-- (apply_016_demo.ps1 sets it). A database without that role, such as a test database, is
-- left unchanged. Running this file twice is harmless. Run it as the table owner (the
-- postgres user).
--
-- Apply it BEFORE starting the backend version that uses it.
--
-- Rollback: use apply_016_demo.ps1 -Step Rollback, which revokes only what 016 added.

BEGIN;

DO $$
DECLARE
  app_role text := COALESCE(NULLIF(current_setting('civicconnect.app_role', true), ''), 'civicconnect_demo_app');
BEGIN
  IF to_regclass('public.notifications') IS NULL THEN
    RAISE EXCEPTION 'public.notifications does not exist. Apply migration 005 first.';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.notifications TO %I', app_role);
  END IF;
END
$$;

COMMIT;
