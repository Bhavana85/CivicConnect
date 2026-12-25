-- CivicConnect: replace the Bengaluru sample rows with Bagalkot sample rows.
--
-- Run through replace_sample_data_demo.ps1. By hand:
--   psql -v do_commit=0 -f replace_sample_data.sql    (preview: everything is rolled back)
--   psql -v do_commit=1 -f replace_sample_data.sql    (keeps the changes)
-- with the client encoding set to UTF8 and -v ON_ERROR_STOP=1.
--
-- A row is removed only if it is one of the seed rows of database/seed.sql and still matches it
-- exactly, with no activity on it. If any seed row was changed or used, nothing at all changes
-- and the rows are listed. The new rows are all marked "Sample" and contain no real ward,
-- official, phone number or budget figure.

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SET LOCAL lock_timeout = '10s';
-- Nobody can comment on, support or edit a row between the check and the delete.
LOCK TABLE reports, report_status_history, report_comments, report_likes, notifications, feedback,
           alerts, budget_items, budget_item_changes IN SHARE ROW EXCLUSIVE MODE;

-- A table added later that points at these rows would be missed by the checks below.
DO $$
DECLARE unknown text;
BEGIN
  SELECT string_agg(conrelid::regclass::text, ', ') INTO unknown
    FROM pg_constraint
   WHERE contype = 'f'
     AND confrelid IN ('reports'::regclass, 'alerts'::regclass, 'budget_items'::regclass)
     AND conrelid NOT IN ('report_status_history'::regclass, 'report_comments'::regclass,
                          'report_likes'::regclass, 'notifications'::regclass,
                          'feedback'::regclass, 'budget_item_changes'::regclass);
  IF unknown IS NOT NULL THEN
    RAISE EXCEPTION 'This script does not know these tables: %. Nothing was changed.', unknown;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- The known seed rows, exactly as database/seed.sql wrote them
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE seed_reports (
  category text, title text, description text, lon float8, lat float8, address_text text,
  status text, priority text, ward_number int, department text
) ON COMMIT DROP;
-- department: seed.sql set none; migration 004 filled it from the category.
INSERT INTO seed_reports VALUES
('pothole', 'Large pothole on Indiranagar 100ft Road',
 'Deep pothole causing accidents, especially for two-wheelers. Located near the signal.',
 77.6408, 12.9784, '100 Feet Road, Indiranagar, Bengaluru', 'IN_PROGRESS', 'HIGH', 73, 'Roads & Infrastructure'),
('streetlight', 'Streetlight not working near HSR Layout park',
 'Three consecutive streetlights are off since last week making the area unsafe at night.',
 77.6472, 12.9122, 'Sector 7, HSR Layout, Bengaluru', 'SUBMITTED', 'MEDIUM', 151, 'Electricity'),
('garbage', 'Garbage overflowing near Koramangala market',
 'The garbage bin has not been collected for 4 days and is overflowing onto the road.',
 77.6270, 12.9352, '8th Block, Koramangala, Bengaluru', 'RESOLVED', 'MEDIUM', 68, 'Waste Management');

CREATE TEMP TABLE seed_alerts (
  alert_type text, title_en text, title_kn text, body_en text, body_kn text, severity text, ward_numbers int[]
) ON COMMIT DROP;
INSERT INTO seed_alerts VALUES
('road_closure', 'Road Closure: MG Road', 'ರಸ್ತೆ ಮುಚ್ಚಿದೆ: ಎಂ.ಜಿ. ರಸ್ತೆ',
 'MG Road between Trinity Circle and Halasuru Gate is closed for metro rail work from April 18–25.',
 'ಏಪ್ರಿಲ್ 18–25ರ ತನಕ ಮೆಟ್ರೋ ಕೆಲಸಕ್ಕಾಗಿ ಟ್ರಿನಿಟಿ ಸರ್ಕಲ್ ಮತ್ತು ಹಲಸೂರು ಗೇಟ್ ನಡುವಿನ ಎಂ.ಜಿ. ರಸ್ತೆ ಮುಚ್ಚಲಾಗಿದೆ.',
 'warning', ARRAY[42, 43, 44]),
('weather', 'Heavy Rain Advisory', 'ಭಾರಿ ಮಳೆ ಎಚ್ಚರಿಕೆ',
 'IMD has issued a yellow alert for heavy rainfall in Bengaluru. Citizens are advised to avoid low-lying areas.',
 'ಬೆಂಗಳೂರಿನಲ್ಲಿ ಭಾರಿ ಮಳೆಗಾಗಿ IMD ಹಳದಿ ಎಚ್ಚರಿಕೆ ನೀಡಿದೆ. ನಾಗರಿಕರು ತಗ್ಗು ಪ್ರದೇಶಗಳನ್ನು ತಪ್ಪಿಸಬೇಕು.',
 'warning', NULL);

CREATE TEMP TABLE seed_budget (
  department text, category text, allocated numeric, spent numeric, description text
) ON COMMIT DROP;
INSERT INTO seed_budget VALUES
('Roads & Infrastructure', 'Road Repair',          850000000, 623000000, 'Pothole filling, road resurfacing across all wards'),
('Roads & Infrastructure', 'New Construction',     500000000, 201000000, 'New road connectivity projects'),
('Water Supply',           'Pipeline Maintenance', 320000000, 289000000, 'Water pipeline repair and replacement'),
('Water Supply',           'New Connections',      180000000, 145000000, 'New water connections for underserved areas'),
('Solid Waste Management', 'Collection & Disposal',240000000, 219000000, 'Daily garbage collection and disposal operations'),
('Solid Waste Management', 'Recycling Plants',     120000000,  67000000, 'Composting and recycling facility upgrades'),
('Street Lighting',        'LED Replacement',       95000000,  88000000, 'Replacing sodium lamps with LED across wards'),
('Street Lighting',        'New Installations',     55000000,  32000000, 'New streetlights in dark zones'),
('Parks & Recreation',     'Park Development',     110000000,  76000000, 'New parks and playground equipment'),
('Parks & Recreation',     'Maintenance',           60000000,  54000000, 'Park maintenance and beautification'),
('Health & Sanitation',    'Public Toilets',        75000000,  68000000, 'Construction and maintenance of public toilets'),
('Health & Sanitation',    'Health Centres',       140000000, 112000000, 'Primary health centre upgrades');

-- ---------------------------------------------------------------------------
-- Which rows in the database are seed rows, and is anything wrong with removing them?
-- A complaint filed by a user always has a user_id, so it is never a candidate.
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE found (kind text, id uuid, label text, problems text) ON COMMIT DROP;

INSERT INTO found
SELECT 'complaint', r.id, r.title, concat_ws(', ',
    CASE WHEN r.category <> s.category THEN 'category changed' END,
    CASE WHEN r.description IS DISTINCT FROM s.description THEN 'description changed' END,
    CASE WHEN NOT ST_DWithin(r.location, ST_SetSRID(ST_MakePoint(s.lon, s.lat), 4326)::geography, 1) THEN 'location changed' END,
    CASE WHEN r.address_text IS DISTINCT FROM s.address_text THEN 'address changed' END,
    CASE WHEN r.status <> s.status THEN 'status is now ' || r.status END,
    CASE WHEN r.priority IS DISTINCT FROM s.priority THEN 'priority changed' END,
    CASE WHEN r.ward_number IS DISTINCT FROM s.ward_number THEN 'ward changed' END,
    CASE WHEN r.department IS NOT NULL AND r.department <> s.department THEN 'department changed' END,
    CASE WHEN num_nonnulls(r.photo_url, r.after_photo_url, r.assigned_to, r.resolved_by, r.resolved_at, r.resolution_description) > 0
         THEN 'has a photo, assignment or resolution' END,
    CASE WHEN COALESCE(r.upvotes, 0) > 0 THEN 'has support' END,
    CASE WHEN EXISTS (SELECT 1 FROM report_likes x WHERE x.report_id = r.id) THEN 'has support records' END,
    CASE WHEN EXISTS (SELECT 1 FROM report_comments x WHERE x.report_id = r.id) THEN 'has comments' END,
    CASE WHEN EXISTS (SELECT 1 FROM feedback x WHERE x.report_id = r.id) THEN 'has feedback' END,
    CASE WHEN EXISTS (SELECT 1 FROM notifications x WHERE x.report_id = r.id) THEN 'has notifications' END,
    CASE WHEN (SELECT count(*) FROM report_status_history h WHERE h.report_id = r.id) > 1
           OR EXISTS (SELECT 1 FROM report_status_history h WHERE h.report_id = r.id
                       AND (h.old_status IS NOT NULL OR h.new_status <> s.status OR h.changed_by IS NOT NULL
                            OR h.remark IS DISTINCT FROM 'Initial complaint submission'))
         THEN 'has status history' END)
FROM reports r JOIN seed_reports s ON s.title = r.title
WHERE r.user_id IS NULL;

INSERT INTO found
SELECT 'alert', a.id, a.title_en, concat_ws(', ',
    CASE WHEN a.alert_type IS DISTINCT FROM s.alert_type THEN 'type changed' END,
    CASE WHEN a.title_kn IS DISTINCT FROM s.title_kn THEN 'Kannada title differs' END,
    CASE WHEN a.body_en IS DISTINCT FROM s.body_en THEN 'text changed' END,
    CASE WHEN a.body_kn IS DISTINCT FROM s.body_kn THEN 'Kannada text differs' END,
    CASE WHEN a.severity IS DISTINCT FROM s.severity THEN 'severity changed' END,
    CASE WHEN a.ward_numbers IS DISTINCT FROM s.ward_numbers THEN 'wards changed' END)
FROM alerts a JOIN seed_alerts s ON s.title_en = a.title_en;

INSERT INTO found
SELECT 'budget item', b.id, b.department || ' / ' || b.category, concat_ws(', ',
    CASE WHEN b.allocated_amount <> s.allocated THEN 'allocated amount changed' END,
    CASE WHEN b.spent_amount IS DISTINCT FROM s.spent THEN 'spent amount changed' END,
    CASE WHEN b.description IS DISTINCT FROM s.description THEN 'description changed' END,
    CASE WHEN b.currency IS DISTINCT FROM 'INR' THEN 'currency changed' END,
    CASE WHEN EXISTS (SELECT 1 FROM budget_item_changes x WHERE x.budget_item_id = b.id) THEN 'edited by an officer' END)
FROM budget_items b JOIN seed_budget s ON s.department = b.department AND s.category = b.category
WHERE b.fiscal_year = 2024;

\echo
\echo == Seed rows that will be removed
SELECT kind, label FROM found WHERE problems = '' ORDER BY kind, label;

\echo == Seed rows with changes or activity (any row here stops the script)
SELECT kind, label, problems, id FROM found WHERE problems <> '' ORDER BY kind, label;

\echo == Seed rows not in this database (nothing to do for these)
SELECT kind, label FROM (
    SELECT 'complaint' AS kind, title AS label FROM seed_reports
    UNION ALL SELECT 'alert', title_en FROM seed_alerts
    UNION ALL SELECT 'budget item', department || ' / ' || category FROM seed_budget
  ) s
 WHERE NOT EXISTS (SELECT 1 FROM found f WHERE f.kind = s.kind AND f.label = s.label)
 ORDER BY kind, label;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM found WHERE problems <> '') THEN
    RAISE EXCEPTION 'Some seed rows were changed or used (listed above). Nothing was changed.';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Remove, then add. Status history goes with its complaint (ON DELETE CASCADE).
-- ---------------------------------------------------------------------------
DELETE FROM reports      WHERE id IN (SELECT id FROM found WHERE kind = 'complaint');
DELETE FROM alerts       WHERE id IN (SELECT id FROM found WHERE kind = 'alert');
DELETE FROM budget_items WHERE id IN (SELECT id FROM found WHERE kind = 'budget item');

\echo == Sample rows added (a row already there is not added again)
WITH added AS (
  INSERT INTO reports (category, title, description, location, address_text, status, priority, department)
  SELECT v.category, v.title, v.description, ST_SetSRID(ST_MakePoint(v.lon, v.lat), 4326)::geography,
         'Sample location, Bagalkot / ಮಾದರಿ ಸ್ಥಳ, ಬಾಗಲಕೋಟೆ', v.status, v.priority, v.department
  FROM (VALUES
    ('pothole', 'Pothole on a road (Sample / ಮಾದರಿ)',
     'Sample complaint, not a real report. / ಮಾದರಿ ದೂರು, ನಿಜವಾದ ವರದಿಯಲ್ಲ.',
     75.6900::float8, 16.1800::float8, 'IN_PROGRESS', 'HIGH', 'Roads & Infrastructure'),
    ('streetlight', 'Streetlight not working (Sample / ಮಾದರಿ)',
     'Sample complaint, not a real report. / ಮಾದರಿ ದೂರು, ನಿಜವಾದ ವರದಿಯಲ್ಲ.',
     75.6960, 16.1840, 'VERIFIED', 'MEDIUM', 'Electricity'),
    ('garbage', 'Garbage not collected (Sample / ಮಾದರಿ)',
     'Sample complaint, not a real report. / ಮಾದರಿ ದೂರು, ನಿಜವಾದ ವರದಿಯಲ್ಲ.',
     75.6840, 16.1760, 'RESOLVED', 'MEDIUM', 'Waste Management')
  ) AS v(category, title, description, lon, lat, status, priority, department)
  WHERE NOT EXISTS (SELECT 1 FROM reports r WHERE r.title = v.title AND r.user_id IS NULL)
  RETURNING id, title, status
), history AS (
  INSERT INTO report_status_history (report_id, old_status, new_status, remark, changed_by_role)
  SELECT id, NULL, status, 'Initial complaint submission', 'citizen' FROM added
)
SELECT 'complaint' AS kind, title AS label FROM added;

INSERT INTO alerts (alert_type, title_en, title_kn, body_en, body_kn, severity, expires_at)
SELECT v.*, NOW() + INTERVAL '30 days'
FROM (VALUES
  ('road_closure', 'Road repair work (Sample)', 'ರಸ್ತೆ ದುರಸ್ತಿ ಕೆಲಸ (ಮಾದರಿ)',
   'This is a sample alert. It does not describe a real road closure.',
   'ಇದು ಮಾದರಿ ಎಚ್ಚರಿಕೆ. ಇದು ನಿಜವಾದ ರಸ್ತೆ ಮುಚ್ಚುವಿಕೆಯನ್ನು ವಿವರಿಸುವುದಿಲ್ಲ.', 'warning'),
  ('weather', 'Heavy rain advisory (Sample)', 'ಭಾರಿ ಮಳೆ ಸೂಚನೆ (ಮಾದರಿ)',
   'This is a sample alert, not a real weather warning.',
   'ಇದು ಮಾದರಿ ಎಚ್ಚರಿಕೆ, ನಿಜವಾದ ಹವಾಮಾನ ಎಚ್ಚರಿಕೆಯಲ್ಲ.', 'warning')
) AS v(alert_type, title_en, title_kn, body_en, body_kn, severity)
WHERE NOT EXISTS (SELECT 1 FROM alerts a WHERE a.title_en = v.title_en)
RETURNING 'alert' AS kind, title_en AS label;

-- Round placeholder figures (rupees), not official budget figures.
INSERT INTO budget_items (fiscal_year, department, category, allocated_amount, spent_amount, description)
SELECT 2026, v.department || ' (Sample / ಮಾದರಿ)', v.category, v.allocated, v.spent,
       'Sample figure, not an official budget. / ಮಾದರಿ ಅಂಕಿ, ಅಧಿಕೃತ ಬಜೆಟ್ ಅಲ್ಲ.'
FROM (VALUES
  ('Roads & Infrastructure', 'Road Repair',           10000000::numeric, 5000000::numeric),
  ('Water Supply',           'Pipeline Maintenance',   8000000, 4000000),
  ('Solid Waste Management', 'Collection & Disposal',  6000000, 3000000),
  ('Street Lighting',        'LED Replacement',        4000000, 2000000),
  ('Parks & Recreation',     'Maintenance',            2000000, 1000000),
  ('Health & Sanitation',    'Public Toilets',         2000000, 1000000)
) AS v(department, category, allocated, spent)
WHERE NOT EXISTS (SELECT 1 FROM budget_items b
                   WHERE b.fiscal_year = 2026 AND b.department = v.department || ' (Sample / ಮಾದರಿ)' AND b.category = v.category)
RETURNING 'budget item' AS kind, department || ' / ' || category AS label;

\if :do_commit
COMMIT;
\echo Done: the changes are saved.
\else
ROLLBACK;
\echo PREVIEW ONLY: everything above was rolled back.
\endif
