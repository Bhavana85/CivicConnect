-- CivicConnect Seed Data (Development)
-- Run after schema.sql
--
-- Every row is a made-up Bagalkot sample, marked "Sample" / "ಮಾದರಿ". No real ward, official,
-- phone number or budget figure. database/maintenance/replace_sample_data.sql adds the same rows
-- to a database that was seeded earlier: change both together.

-- Sample budget items (round placeholder figures in rupees)
INSERT INTO budget_items (fiscal_year, department, category, allocated_amount, spent_amount, description) VALUES
(2026, 'Roads & Infrastructure (Sample / ಮಾದರಿ)', 'Road Repair', 10000000, 5000000,
 'Sample figure, not an official budget. / ಮಾದರಿ ಅಂಕಿ, ಅಧಿಕೃತ ಬಜೆಟ್ ಅಲ್ಲ.'),
(2026, 'Water Supply (Sample / ಮಾದರಿ)', 'Pipeline Maintenance', 8000000, 4000000,
 'Sample figure, not an official budget. / ಮಾದರಿ ಅಂಕಿ, ಅಧಿಕೃತ ಬಜೆಟ್ ಅಲ್ಲ.'),
(2026, 'Solid Waste Management (Sample / ಮಾದರಿ)', 'Collection & Disposal', 6000000, 3000000,
 'Sample figure, not an official budget. / ಮಾದರಿ ಅಂಕಿ, ಅಧಿಕೃತ ಬಜೆಟ್ ಅಲ್ಲ.'),
(2026, 'Street Lighting (Sample / ಮಾದರಿ)', 'LED Replacement', 4000000, 2000000,
 'Sample figure, not an official budget. / ಮಾದರಿ ಅಂಕಿ, ಅಧಿಕೃತ ಬಜೆಟ್ ಅಲ್ಲ.'),
(2026, 'Parks & Recreation (Sample / ಮಾದರಿ)', 'Maintenance', 2000000, 1000000,
 'Sample figure, not an official budget. / ಮಾದರಿ ಅಂಕಿ, ಅಧಿಕೃತ ಬಜೆಟ್ ಅಲ್ಲ.'),
(2026, 'Health & Sanitation (Sample / ಮಾದರಿ)', 'Public Toilets', 2000000, 1000000,
 'Sample figure, not an official budget. / ಮಾದರಿ ಅಂಕಿ, ಅಧಿಕೃತ ಬಜೆಟ್ ಅಲ್ಲ.');

-- Sample alerts
INSERT INTO alerts (alert_type, title_en, title_kn, body_en, body_kn, severity, expires_at) VALUES
  ('road_closure', 'Road repair work (Sample)', 'ರಸ್ತೆ ದುರಸ್ತಿ ಕೆಲಸ (ಮಾದರಿ)',
   'This is a sample alert. It does not describe a real road closure.',
   'ಇದು ಮಾದರಿ ಎಚ್ಚರಿಕೆ. ಇದು ನಿಜವಾದ ರಸ್ತೆ ಮುಚ್ಚುವಿಕೆಯನ್ನು ವಿವರಿಸುವುದಿಲ್ಲ.', 'warning', NOW() + INTERVAL '30 days'),
  ('weather', 'Heavy rain advisory (Sample)', 'ಭಾರಿ ಮಳೆ ಸೂಚನೆ (ಮಾದರಿ)',
   'This is a sample alert, not a real weather warning.',
   'ಇದು ಮಾದರಿ ಎಚ್ಚರಿಕೆ, ನಿಜವಾದ ಹವಾಮಾನ ಎಚ್ಚರಿಕೆಯಲ್ಲ.', 'warning', NOW() + INTERVAL '30 days');

-- Sample complaints
INSERT INTO reports (category, title, description, location, address_text, status, priority) VALUES
('pothole', 'Pothole on a road (Sample / ಮಾದರಿ)',
 'Sample complaint, not a real report. / ಮಾದರಿ ದೂರು, ನಿಜವಾದ ವರದಿಯಲ್ಲ.',
 ST_GeogFromText('SRID=4326;POINT(75.6900 16.1800)'),
 'Sample location, Bagalkot / ಮಾದರಿ ಸ್ಥಳ, ಬಾಗಲಕೋಟೆ', 'IN_PROGRESS', 'HIGH'),
('streetlight', 'Streetlight not working (Sample / ಮಾದರಿ)',
 'Sample complaint, not a real report. / ಮಾದರಿ ದೂರು, ನಿಜವಾದ ವರದಿಯಲ್ಲ.',
 ST_GeogFromText('SRID=4326;POINT(75.6960 16.1840)'),
 'Sample location, Bagalkot / ಮಾದರಿ ಸ್ಥಳ, ಬಾಗಲಕೋಟೆ', 'VERIFIED', 'MEDIUM'),
('garbage', 'Garbage not collected (Sample / ಮಾದರಿ)',
 'Sample complaint, not a real report. / ಮಾದರಿ ದೂರು, ನಿಜವಾದ ವರದಿಯಲ್ಲ.',
 ST_GeogFromText('SRID=4326;POINT(75.6840 16.1760)'),
 'Sample location, Bagalkot / ಮಾದರಿ ಸ್ಥಳ, ಬಾಗಲಕೋಟೆ', 'RESOLVED', 'MEDIUM');

-- Status history for sample reports
INSERT INTO report_status_history (report_id, old_status, new_status, remark, changed_by_role)
SELECT id, NULL, status, 'Initial complaint submission', 'citizen' FROM reports;
