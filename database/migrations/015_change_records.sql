-- Migration: 015_change_records.sql
-- Description: Record who changed a budget item, and who deactivated or reactivated an account.
--
-- Adds TWO new tables and nothing else. No existing table, column or row is changed.
--
--   budget_item_changes   one row each time an officer adds or edits a budget item: who,
--                         when, and the values before and after.
--   user_status_changes   one row each time an account is deactivated or reactivated: who
--                         did it and when. users.deactivated_at / deactivated_by (009) keep
--                         showing the current state; this table keeps the history.
--
-- The backend role needs new privileges (see apply_015_demo.ps1, step Grants inside Apply).
-- Running this file twice is harmless. Run it as the table owner (the postgres user), in this
-- single transaction.
--
-- Apply it BEFORE starting the backend version that uses it: without it, budget changes and
-- account deactivation fail (nothing is half saved).

BEGIN;

CREATE TABLE IF NOT EXISTS budget_item_changes (
    id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    budget_item_id UUID NOT NULL REFERENCES budget_items(id) ON DELETE CASCADE,
    changed_by     UUID REFERENCES users(id) ON DELETE SET NULL,
    action         VARCHAR(6) NOT NULL CHECK (action IN ('create', 'update')),
    old_values     JSONB,
    new_values     JSONB NOT NULL,
    changed_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_budget_item_changes_item
    ON budget_item_changes (budget_item_id, changed_at DESC);

CREATE TABLE IF NOT EXISTS user_status_changes (
    id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    action     VARCHAR(10) NOT NULL CHECK (action IN ('deactivate', 'reactivate')),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Rollback (manual, review first; the recorded history is lost):
--   DROP TABLE IF EXISTS budget_item_changes;
--   DROP TABLE IF EXISTS user_status_changes;

COMMIT;
