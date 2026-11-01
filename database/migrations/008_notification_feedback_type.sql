-- Migration: 008_notification_feedback_type.sql
-- Description: Allow FEEDBACK_SUBMITTED notifications
--
-- The notification service emits a FEEDBACK_SUBMITTED notification when a
-- citizen rates a resolved complaint, but the CHECK constraint created in
-- migration 005 does not list that value, so the insert would be rejected.

BEGIN;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_notification_type_check;

ALTER TABLE notifications
    ADD CONSTRAINT notifications_notification_type_check
    CHECK (notification_type IN (
        'COMPLAINT_SUBMITTED',
        'COMPLAINT_VERIFIED',
        'COMPLAINT_REJECTED',
        'DEPARTMENT_ASSIGNED',
        'PRIORITY_CHANGED',
        'STATUS_CHANGED',
        'IN_PROGRESS',
        'COMPLAINT_RESOLVED',
        'FEEDBACK_SUBMITTED',
        'ADMIN_REMARK'
    ));

COMMIT;
