-- CivicConnect Database Migration: 003_location_plain_columns.sql
-- Adds plain numeric latitude / longitude columns to the reports table.
--
-- WHY:
--   The existing `location GEOGRAPHY(POINT, 4326)` column requires the
--   PostGIS extension.  To allow the application to run on plain PostgreSQL
--   (without PostGIS) and to give every API consumer a simple numeric
--   representation, we add two independent DECIMAL columns.
--
-- BACKWARD COMPATIBILITY:
--   * Both new columns are NULLABLE so existing rows are unaffected.
--   * The PostGIS `location` column is left intact for environments that
--     have PostGIS installed.
--   * The existing `address_text` column is reused as-is (no changes).
--
-- CONSTRAINTS:
--   * latitude  must be in the range [-90,  90] or NULL.
--   * longitude must be in the range [-180, 180] or NULL.

BEGIN;

-- 1. Add latitude column (DECIMAL(10,7) stores up to 7 decimal places)
ALTER TABLE reports
    ADD COLUMN IF NOT EXISTS latitude  DECIMAL(10, 7)
        CHECK (latitude  IS NULL OR (latitude  >= -90  AND latitude  <= 90)),
    ADD COLUMN IF NOT EXISTS longitude DECIMAL(10, 7)
        CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180));

-- 2. B-tree composite index for bounding-box queries without PostGIS.
CREATE INDEX IF NOT EXISTS idx_reports_lat_lng ON reports (latitude, longitude)
    WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- 3. Backfill from PostGIS when available (silently skipped otherwise).
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM   pg_proc
        WHERE  proname = 'st_y'
        LIMIT  1
    ) THEN
        UPDATE reports
        SET    latitude  = ST_Y(location::geometry),
               longitude = ST_X(location::geometry)
        WHERE  location  IS NOT NULL
          AND  latitude  IS NULL;

        RAISE NOTICE 'Backfilled lat/lng from PostGIS.';
    ELSE
        RAISE NOTICE 'PostGIS not installed - skipping lat/lng backfill.';
    END IF;
END $$;

COMMIT;
