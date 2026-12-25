-- Migration: 014_user_area_type.sql
-- Description: Record whether a citizen's own area number is a ward or a sector.
--
-- Adds ONE nullable column, users.area_type ('ward' or 'sector'), next to the existing
-- users.ward_number, which holds the number for both. It is information about the account
-- only: nothing filters or restricts by it.
--
-- Existing rows are not changed. Their area_type stays NULL; a ward_number without a type
-- keeps the meaning it always had (a ward). reports.ward_number, forum_posts.ward_number and
-- alerts.ward_numbers are not touched.
--
-- The one rule: a type is only allowed together with a positive number. The upper limit is
-- deliberately not in the database; it is set in backend/src/config/limits.js, so that the
-- official range can be applied later without another migration.
--
-- No new table or privilege, so the backend role needs no new grant. Running this file twice
-- is harmless. Run it as the table owner (the postgres user), in this single transaction.
--
-- Apply it BEFORE starting the backend version that uses it: that version reads area_type on
-- every signed-in request.

BEGIN;

ALTER TABLE users ADD COLUMN IF NOT EXISTS area_type VARCHAR(6);

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_area_type_check;
ALTER TABLE users
    ADD CONSTRAINT users_area_type_check
    CHECK (area_type IS NULL
           OR (area_type IN ('ward', 'sector') AND ward_number IS NOT NULL AND ward_number > 0));

-- Rollback (manual, review first; the ward/sector choices are lost, the numbers stay, and a
-- number that was a sector would then read as a ward):
--   ALTER TABLE users DROP CONSTRAINT IF EXISTS users_area_type_check;
--   ALTER TABLE users DROP COLUMN IF EXISTS area_type;

COMMIT;
