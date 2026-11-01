-- Migration: 004_add_department_to_reports
-- Add optional department assignment to existing complaint reports
-- This migration is additive and does not delete existing data

-- Add department column to reports table (nullable, default NULL)
ALTER TABLE reports ADD COLUMN IF NOT EXISTS department VARCHAR(100);

-- Update existing reports with department based on category mapping
-- Mapping: pothole->Roads & Infrastructure, streetlight->Electricity, water->Water Supply,
-- sewage->Drainage & Sewage, garbage->Waste Management, other->Other
UPDATE reports SET department = CASE
  WHEN category = 'pothole' THEN 'Roads & Infrastructure'
  WHEN category = 'streetlight' THEN 'Electricity'
  WHEN category = 'water' THEN 'Water Supply'
  WHEN category = 'sewage' THEN 'Drainage & Sewage'
  WHEN category = 'garbage' THEN 'Waste Management'
  ELSE 'Other'
END
WHERE department IS NULL;