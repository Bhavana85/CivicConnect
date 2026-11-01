-- Migration: 006_add_resolution_description.sql
-- Description: Add resolution_description column to reports table
-- This adds a dedicated field for resolution description separate from status history remarks

BEGIN;

-- Add resolution_description column to reports table
ALTER TABLE reports ADD COLUMN IF NOT EXISTS resolution_description TEXT;

COMMIT;