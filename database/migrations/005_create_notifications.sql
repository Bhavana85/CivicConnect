-- Migration: 005_create_notifications.sql
-- Description: Create notifications table for in-app citizen notifications

BEGIN;

-- Notification types enum (using CHECK constraint for simplicity)
CREATE TABLE notifications (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    report_id       UUID REFERENCES reports(id) ON DELETE SET NULL,
    notification_type VARCHAR(50) NOT NULL
                     CHECK (notification_type IN (
                         'COMPLAINT_SUBMITTED',
                         'COMPLAINT_VERIFIED',
                         'COMPLAINT_REJECTED',
                         'DEPARTMENT_ASSIGNED',
                         'PRIORITY_CHANGED',
                         'STATUS_CHANGED',
                         'IN_PROGRESS',
                         'COMPLAINT_RESOLVED',
                         'ADMIN_REMARK'
                     )),
    title           VARCHAR(255) NOT NULL,
    message         TEXT NOT NULL,
    is_read         BOOLEAN DEFAULT FALSE,
    created_at      TIMESTAMPTZ DEFAULT NOW(),
    read_at         TIMESTAMPTZ
);

-- Indexes for common query patterns
CREATE INDEX idx_notifications_user ON notifications (user_id, created_at DESC);
CREATE INDEX idx_notifications_report ON notifications (report_id);
CREATE INDEX idx_notifications_user_read ON notifications (user_id, is_read, created_at DESC);

COMMIT;