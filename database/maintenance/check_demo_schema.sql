-- READ-ONLY check: what the CivicConnect backend needs that this database does not have.
--
-- It lists every table, column, extension and database privilege (for the backend's login
-- role) that the code relies on but the database lacks. Nothing is created, changed or
-- granted: the whole script runs in a READ ONLY transaction that is rolled back.
--
-- HOW TO RUN (PowerShell; psql asks for the password, nothing is stored):
--   & "C:\Program Files\PostgreSQL\17\bin\psql.exe" -h localhost -p 5432 -U civicconnect_demo_app `
--       -d civicconnect_demo -v ON_ERROR_STOP=1 -f database\maintenance\check_demo_schema.sql
--
-- You can run it as the backend role (the usual way) or as postgres. Privileges are always
-- tested for the backend role, which is civicconnect_demo_app unless you override it:
--   ... -v app_role=some_other_role -f database\maintenance\check_demo_schema.sql
--
-- Result: one row per problem, or a single 'ok' row when nothing is missing.
--
-- What "needs" means here:
--   * tables and columns: everything in database/schema.sql and migrations 001-015 for the
--     tables the backend reads or writes (migration 003, the deferred plain-column one, is
--     not needed: the backend reads PostGIS directly);
--   * privileges: the statements the backend actually runs on each table (SELECT / INSERT /
--     UPDATE / DELETE), found by reading backend/src. Column-level grants are not examined:
--     a role that only has column-level privileges is reported as missing the table privilege.
-- If the backend code changes which statements it runs, update the lists below.

\set ON_ERROR_STOP on
\pset pager off
\pset null '-'

\if :{?app_role}
\else
  \set app_role civicconnect_demo_app
\endif

BEGIN READ ONLY;

WITH
expected_columns(tbl, col) AS (VALUES
  ('users','id'),('users','full_name'),('users','email'),('users','phone'),('users','password_hash'),
  ('users','preferred_lang'),('users','is_verified'),('users','ward_number'),('users','role'),
  ('users','created_at'),('users','updated_at'),('users','is_active'),('users','deactivated_at'),
  ('users','deactivated_by'),('users','token_version'),
  ('users','email_verified_at'),('users','signup_pending'),                                   -- 012
  ('users','area_type'),                                                                     -- 014
  ('email_codes','id'),('email_codes','user_id'),('email_codes','purpose'),('email_codes','code_hash'),
  ('email_codes','expires_at'),('email_codes','attempts'),('email_codes','used_at'),('email_codes','created_at'), -- 012
  ('reports','id'),('reports','user_id'),('reports','category'),('reports','title'),('reports','description'),
  ('reports','location'),('reports','address_text'),('reports','status'),('reports','priority'),
  ('reports','photo_url'),('reports','after_photo_url'),('reports','upvotes'),('reports','ward_number'),
  ('reports','assigned_to'),('reports','resolved_by'),('reports','resolved_at'),('reports','created_at'),
  ('reports','updated_at'),('reports','department'),('reports','resolution_description'),
  ('report_status_history','id'),('report_status_history','report_id'),('report_status_history','old_status'),
  ('report_status_history','new_status'),('report_status_history','remark'),('report_status_history','changed_by'),
  ('report_status_history','changed_by_name'),('report_status_history','changed_by_role'),('report_status_history','changed_at'),
  ('report_comments','id'),('report_comments','report_id'),('report_comments','user_id'),('report_comments','body'),
  ('report_comments','created_at'),('report_comments','updated_at'),
  ('report_likes','report_id'),('report_likes','user_id'),('report_likes','created_at'),
  ('notifications','id'),('notifications','user_id'),('notifications','report_id'),('notifications','notification_type'),
  ('notifications','title'),('notifications','message'),('notifications','is_read'),('notifications','created_at'),
  ('notifications','read_at'),
  ('forum_posts','id'),('forum_posts','user_id'),('forum_posts','parent_id'),('forum_posts','ward_number'),
  ('forum_posts','title'),('forum_posts','body'),('forum_posts','upvotes'),('forum_posts','is_pinned'),
  ('forum_posts','is_deleted'),('forum_posts','created_at'),('forum_posts','updated_at'),
  ('forum_post_upvotes','post_id'),('forum_post_upvotes','user_id'),('forum_post_upvotes','created_at'),       -- 011
  ('alerts','id'),('alerts','alert_type'),('alerts','title_en'),('alerts','title_kn'),('alerts','body_en'),
  ('alerts','body_kn'),('alerts','severity'),('alerts','ward_numbers'),('alerts','is_active'),
  ('alerts','expires_at'),('alerts','created_at'),
  ('budget_items','id'),('budget_items','fiscal_year'),('budget_items','department'),('budget_items','category'),
  ('budget_items','allocated_amount'),('budget_items','spent_amount'),('budget_items','currency'),
  ('budget_items','description'),('budget_items','last_updated'),
  ('feedback','id'),('feedback','report_id'),('feedback','user_id'),('feedback','rating'),('feedback','comment'),
  ('feedback','resolved_confirmation'),('feedback','created_at'),('feedback','updated_at'),
  ('budget_item_changes','id'),('budget_item_changes','budget_item_id'),('budget_item_changes','changed_by'), -- 015
  ('budget_item_changes','action'),('budget_item_changes','old_values'),('budget_item_changes','new_values'),
  ('budget_item_changes','changed_at'),
  ('user_status_changes','id'),('user_status_changes','user_id'),('user_status_changes','changed_by'),         -- 015
  ('user_status_changes','action'),('user_status_changes','changed_at'),
  ('residency_verifications','id'),('residency_verifications','user_id'),('residency_verifications','method'),
  ('residency_verifications','otp_hash'),('residency_verifications','otp_expires_at'),
  ('residency_verifications','document_url'),('residency_verifications','status'),
  ('residency_verifications','reviewed_at'),('residency_verifications','created_at'),
  ('residency_verifications','otp_attempts')
),
-- What the backend runs on each table. 'why' names the code that needs it.
expected_privileges(tbl, priv, why) AS (VALUES
  ('users','SELECT','sign-in, session checks'),('users','INSERT','sign-up'),('users','UPDATE','sign-out, verification, profile'),
  ('email_codes','SELECT','verify and resend limits'),('email_codes','INSERT','send a code'),
  ('email_codes','UPDATE','count guesses, retire codes, use a reset code'),('email_codes','DELETE','drop a code whose email failed'),
  ('reports','SELECT','complaint lists'),('reports','INSERT','report a complaint'),('reports','UPDATE','status, priority, department'),
  ('report_status_history','SELECT','history'),('report_status_history','INSERT','status changes'),
  ('report_comments','SELECT','comments'),('report_comments','INSERT','add a comment'),
  ('report_likes','SELECT','support count'),('report_likes','INSERT','support a complaint'),('report_likes','DELETE','remove support'),
  ('notifications','SELECT','notification list'),('notifications','INSERT','create notification'),('notifications','UPDATE','mark read'),
  ('forum_posts','SELECT','forum'),('forum_posts','INSERT','post or reply'),('forum_posts','UPDATE','upvote counter'),
  ('forum_post_upvotes','SELECT','one vote per user (RETURNING)'),('forum_post_upvotes','INSERT','record a vote'),
  ('alerts','SELECT','alert list'),('alerts','INSERT','publish alert'),('alerts','UPDATE','expire alert'),
  ('budget_items','SELECT','budget page'),('budget_items','INSERT','add a budget item'),('budget_items','UPDATE','edit a budget item'),
  ('budget_item_changes','SELECT','who last changed an item'),('budget_item_changes','INSERT','record a budget change'),
  ('user_status_changes','INSERT','record a deactivation or reactivation'),
  ('feedback','SELECT','analytics, officer list'),('feedback','INSERT','send feedback'),
  ('residency_verifications','SELECT','OTP checks'),('residency_verifications','INSERT','request OTP'),('residency_verifications','UPDATE','verify OTP')
),
tables_needed AS (
  SELECT DISTINCT tbl FROM expected_columns
),
problems(kind, object, detail) AS (
  SELECT 'missing table', 'public.' || tbl, 'not found'
    FROM tables_needed WHERE to_regclass('public.' || tbl) IS NULL
  UNION ALL
  SELECT 'missing column', 'public.' || e.tbl || '.' || e.col, 'not found'
    FROM expected_columns e
   WHERE to_regclass('public.' || e.tbl) IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns c
                      WHERE c.table_schema = 'public' AND c.table_name = e.tbl AND c.column_name = e.col)
  UNION ALL
  SELECT 'missing privilege', p.priv || ' on public.' || p.tbl, 'role ' || :'app_role' || ' needs it for: ' || p.why
    FROM expected_privileges p
   WHERE to_regclass('public.' || p.tbl) IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role')
     AND NOT has_table_privilege(:'app_role', 'public.' || p.tbl, p.priv)
  UNION ALL
  SELECT 'missing role', :'app_role', 'the backend login role does not exist'
   WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role')
  UNION ALL
  SELECT 'missing privilege', 'USAGE on schema public', 'role ' || :'app_role' || ' cannot use the schema'
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role')
     AND NOT has_schema_privilege(:'app_role', 'public', 'USAGE')
  UNION ALL
  SELECT 'missing extension', x.name, 'CREATE EXTENSION needed (ask the database owner)'
    FROM (VALUES ('postgis'), ('uuid-ossp')) AS x(name)
   WHERE NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = x.name)
  UNION ALL
  SELECT 'missing migration 013', 'public.email_codes purpose check',
         'Forgot password cannot store its codes: the purpose check does not allow password_reset'
   WHERE to_regclass('public.email_codes') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.email_codes'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%password_reset%')
  UNION ALL
  SELECT 'missing migration 014', 'public.users constraint users_area_type_check',
         'area_type is not limited to ward or sector with a positive number'
   WHERE to_regclass('public.users') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.users'::regclass AND conname = 'users_area_type_check')
  UNION ALL
  SELECT 'missing constraint', 'public.forum_post_upvotes primary key (post_id, user_id)',
         'one vote per user is not enforced without it'
   WHERE to_regclass('public.forum_post_upvotes') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.forum_post_upvotes'::regclass AND contype IN ('p', 'u'))
)
SELECT kind, object, detail FROM problems
UNION ALL
SELECT 'ok', 'nothing is missing', 'checked as ' || current_user || ' for role ' || :'app_role'
 WHERE NOT EXISTS (SELECT 1 FROM problems)
ORDER BY 1, 2;

ROLLBACK;
