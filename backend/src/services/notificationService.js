const db = require('../models/db');

// ── Notification Types ────────────────────────────────────────────────────────
const NOTIFICATION_TYPES = {
  COMPLAINT_SUBMITTED: 'COMPLAINT_SUBMITTED',
  COMPLAINT_VERIFIED: 'COMPLAINT_VERIFIED',
  COMPLAINT_REJECTED: 'COMPLAINT_REJECTED',
  DEPARTMENT_ASSIGNED: 'DEPARTMENT_ASSIGNED',
  PRIORITY_CHANGED: 'PRIORITY_CHANGED',
  STATUS_CHANGED: 'STATUS_CHANGED',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLAINT_RESOLVED: 'COMPLAINT_RESOLVED',
  ADMIN_REMARK: 'ADMIN_REMARK',
  FEEDBACK_SUBMITTED: 'FEEDBACK_SUBMITTED',
};

// ── Notification Title/Message Templates ──────────────────────────────────────
function getNotificationTitle(type, reportId) {
  const ref = `CC${reportId}`;
  switch (type) {
    case 'COMPLAINT_SUBMITTED': return 'Complaint Submitted';
    case 'COMPLAINT_VERIFIED': return 'Complaint Verified';
    case 'COMPLAINT_REJECTED': return 'Complaint Rejected';
    case 'DEPARTMENT_ASSIGNED': return 'Department Assigned';
    case 'PRIORITY_CHANGED': return 'Priority Changed';
    case 'STATUS_CHANGED': return 'Status Updated';
    case 'IN_PROGRESS': return 'Work In Progress';
    case 'COMPLAINT_RESOLVED': return 'Complaint Resolved';
    case 'ADMIN_REMARK': return 'Admin Update';
    case 'FEEDBACK_SUBMITTED': return 'Feedback Received';
    default: return 'Notification';
  }
}

function getNotificationMessage(type, reportId, details) {
  const ref = `CC${reportId}`;
  switch (type) {
    case 'COMPLAINT_SUBMITTED':
      return `Your complaint ${ref} has been submitted successfully.`;
    case 'COMPLAINT_VERIFIED':
      return `Your complaint ${ref} has been verified.`;
    case 'COMPLAINT_REJECTED':
      return `Your complaint ${ref} has been rejected.${details ? ' ' + details : ''}`;
    case 'DEPARTMENT_ASSIGNED':
      return `Your complaint ${ref} has been assigned to ${details || 'a department'}.`;
    case 'PRIORITY_CHANGED':
      return `Priority of complaint ${ref} has been changed to ${details || 'a new level'}.`;
    case 'STATUS_CHANGED':
      return `Complaint ${ref} status has been updated to ${details || 'a new status'}.`;
    case 'IN_PROGRESS':
      return `Work has started on complaint ${ref}.`;
    case 'COMPLAINT_RESOLVED':
      return `Your complaint ${ref} has been resolved.`;
    case 'ADMIN_REMARK':
      return `An administrator added a new remark to complaint ${ref}.`;
    case 'FEEDBACK_SUBMITTED':
      return `Feedback received for complaint ${ref}.`;
    default:
      return `Update on complaint ${ref}.`;
  }
}

// ── Duplicate Detection ───────────────────────────────────────────────────────
/**
 * Check if a similar notification was recently created to avoid duplicates.
 * Looks for notifications of the same type for the same report/user within the last 5 minutes.
 */
async function isDuplicateNotification(userId, reportId, type, db) {
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  
  if (db.isInMemory) {
    const notifications = db.store.notifications || [];
    return notifications.some(n => 
      n.user_id === userId &&
      n.report_id === reportId &&
      n.notification_type === type &&
      new Date(n.created_at) > new Date(fiveMinutesAgo)
    );
  }
  
  const result = await db.query(
    `SELECT 1 FROM notifications 
     WHERE user_id = $1 AND report_id = $2 AND notification_type = $3 AND created_at > $4
     LIMIT 1`,
    [userId, reportId, type, fiveMinutesAgo]
  );
  return result.rows.length > 0;
}

// ── Core Notification Creation ────────────────────────────────────────────────
/**
 * Create a notification for a citizen. 
 * Never throws - failures are logged but don't break the main operation.
 */
async function createNotification(userId, reportId, type, details, db) {
  // Validate inputs
  if (!userId || !reportId || !type) {
    console.warn('[Notification] Missing required fields for notification:', { userId, reportId, type });
    return { success: false, error: 'Missing required fields' };
  }

  // Check for duplicate
  const duplicate = await isDuplicateNotification(userId, reportId, type, db);
  if (duplicate) {
    console.log('[Notification] Duplicate prevented:', { userId, reportId, type });
    return { success: true, duplicate: true };
  }

  // Get report title for message
  let reportTitle = null;
  try {
    if (db.isInMemory) {
      const report = (db.store.reports || []).find(r => r.id === reportId);
      reportTitle = report?.title;
    } else {
      const result = await db.query('SELECT title FROM reports WHERE id = $1', [reportId]);
      reportTitle = result.rows[0]?.title;
    }
  } catch (e) {
    console.warn('[Notification] Could not fetch report title:', e.message);
  }

  const title = getNotificationTitle(type, reportId);
  const message = getNotificationMessage(type, reportId, details);
  const now = new Date().toISOString();

  try {
    if (db.isInMemory) {
      if (!db.store.notifications) db.store.notifications = [];
      const notification = {
        id: ++db.store.nextId,
        user_id: userId,
        report_id: reportId,
        notification_type: type,
        title: getNotificationTitle(type, reportId),
        message: getNotificationMessage(type, reportId, details),
        is_read: false,
        created_at: new Date().toISOString(),
        read_at: null,
      };
      db.store.notifications.push(notification);
      return { success: true, notification };
    }

    // Get the citizen user_id from the report
    let userId = userId; // This will be passed correctly by the caller
    const title = getNotificationTitle(type, reportId);
    const message = getNotificationMessage(type, reportId, details);

    const result = await db.query(
      `INSERT INTO notifications (user_id, report_id, notification_type, title, message, is_read, created_at)
       VALUES ($1, $2, $3, $4, $5, FALSE, NOW())
       RETURNING id, notification_type, title, message, is_read, created_at`,
      [userId, reportId, type, title, message]
    );
    
    return { success: true, notification: result.rows[0] };
  } catch (err) {
    // Log but don't throw - notification failure shouldn't break the main operation
    console.error('[Notification] Creation failed:', {
      error: err.message,
      userId,
      reportId,
      type,
      stack: err.stack
    });
    return { success: false, error: err.message };
  }
}

// ── Event-Specific Helpers ────────────────────────────────────────────────────

/**
 * Notify when a complaint is submitted
 */
async function notifyComplaintSubmitted(report, db) {
  const userId = report.user_id;
  const reportId = report.id;
  const type = 'COMPLAINT_SUBMITTED';
  return createNotification(report.user_id, report.id, 'COMPLAINT_SUBMITTED', null, db);
}

/**
 * Notify when complaint is verified
 */
async function notifyComplaintVerified(report, db) {
  return createNotification(report.user_id, report.id, 'COMPLAINT_VERIFIED', null, db);
}

/**
 * Notify when complaint is rejected
 */
async function notifyComplaintRejected(report, reason, db) {
  return createNotification(report.user_id, report.id, 'COMPLAINT_REJECTED', reason, db);
}

/**
 * Notify when department is assigned
 */
async function notifyDepartmentAssigned(report, department, db) {
  return createNotification(report.user_id, report.id, 'DEPARTMENT_ASSIGNED', department, db);
}

/**
 * Notify when priority changes
 */
async function notifyPriorityChanged(report, oldPriority, newPriority, db) {
  return createNotification(report.user_id, report.id, 'PRIORITY_CHANGED', newPriority, db);
}

/**
 * Notify when status changes (generic)
 */
async function notifyStatusChanged(report, oldStatus, newStatus, db) {
  return createNotification(report.user_id, report.id, 'STATUS_CHANGED', newStatus, db);
}

/**
 * Notify when complaint moves to IN_PROGRESS
 */
async function notifyInProgress(report, db) {
  return createNotification(report.user_id, report.id, 'IN_PROGRESS', null, db);
}

/**
 * Notify when complaint is resolved
 */
async function notifyComplaintResolved(report, db) {
  return createNotification(report.user_id, report.id, 'COMPLAINT_RESOLVED', null, db);
}

/**
 * Notify when admin adds a remark (comment)
 */
async function notifyAdminRemark(report, remark, db) {
  return createNotification(report.user_id, report.id, 'ADMIN_REMARK', remark, db);
}

/**
 * Notify when citizen submits feedback
 */
async function notifyFeedbackSubmitted(report, db) {
  return createNotification(report.user_id, report.id, 'FEEDBACK_SUBMITTED', null, db);
}

module.exports = {
  // Core
  createNotification,
  isDuplicateNotification,
  getNotificationTitle,
  getNotificationMessage,
  
  // Event-specific
  notifyComplaintSubmitted,
  notifyComplaintVerified,
  notifyComplaintRejected,
  notifyDepartmentAssigned,
  notifyPriorityChanged,
  notifyStatusChanged,
  notifyInProgress,
  notifyComplaintResolved,
  notifyAdminRemark,
  notifyFeedbackSubmitted,
  
  // Constants
  NOTIFICATION_TYPES,
};