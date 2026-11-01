/**
 * CivicConnect — role permissions
 *
 * The application has two sections, Citizen and Government. Inside Government
 * there are two permission levels:
 *   government — Government Officer
 *   admin      — Senior Government Administrator
 */

'use strict';

const OFFICER_PERMISSIONS = [
  'complaints.manage',
  'complaints.verify',
  'complaints.assign',
  'complaints.priority',
  'alerts.manage',
  'forum.moderate',
  'analytics.view',
  'feedback.review',
  'audit.view',
  'reports.export',
  'budget.update_spent',
  'hub.manage',
];

const SENIOR_ONLY_PERMISSIONS = [
  'users.manage',
  'departments.manage',
  'wards.manage',
  'settings.manage',
  'budget.manage',
];

const ROLE_PERMISSIONS = {
  citizen: [],
  government: OFFICER_PERMISSIONS,
  admin: [...OFFICER_PERMISSIONS, ...SENIOR_ONLY_PERMISSIONS],
};

// Which account roles may sign in through each section of the login page.
const SECTION_ROLES = {
  citizen: ['citizen'],
  government: ['government', 'admin'],
};

function permissionsFor(role) {
  return ROLE_PERMISSIONS[role] || [];
}

function hasPermission(user, permission) {
  return Boolean(user) && permissionsFor(user.role).includes(permission);
}

module.exports = { ROLE_PERMISSIONS, SECTION_ROLES, permissionsFor, hasPermission };
