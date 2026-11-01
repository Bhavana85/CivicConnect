-- Migration: 007_create_feedback.sql
-- Description: Create feedback table for citizen feedback on resolved complaints

BEGIN;

-- Create feedback table for citizen feedback on resolved complaints
CREATE TABLE feedback (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    report_id       UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rating          SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment         TEXT,
    resolved_confirmation BOOLEAN NOT NULL,
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    updated_at      TIMESTAMPTZ DEFAULT NOW(),
    
    -- Prevent duplicate feedback from same citizen for same complaint
    UNIQUE (report_id, user_id)
);

-- Indexes for common query patterns
CREATE INDEX idx_feedback_report ON feedback (report_id);
CREATE INDEX idx_feedback_user ON feedback (user_id);
CREATE INDEX idx_feedback_created_at ON feedback (created_at DESC);

COMMIT;