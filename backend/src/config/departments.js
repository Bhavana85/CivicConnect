/**
 * CivicConnect — department configuration
 *
 * PROVISIONAL. These names are working labels for the project. They are not
 * verified official departments of Bagalkot City and must not be presented as
 * official. Change them here once verified names are available: complaint
 * creation, assignment and validation all read this file.
 */

'use strict';

const PROVISIONAL_NOTE = 'Provisional mapping, not a verified official Bagalkot department.';

// Complaint category → suggested department.
const CATEGORY_DEPARTMENTS = Object.freeze({
  pothole: 'Roads & Infrastructure',
  streetlight: 'Electricity',
  water: 'Water Supply',
  sewage: 'Drainage & Sewage',
  garbage: 'Waste Management',
  other: 'Other',
});

const DEPARTMENTS = Object.freeze([...new Set(Object.values(CATEGORY_DEPARTMENTS))]);

function suggestDepartment(category) {
  return Object.hasOwn(CATEGORY_DEPARTMENTS, category) ? CATEGORY_DEPARTMENTS[category] : null;
}

function isValidDepartment(name) {
  return DEPARTMENTS.includes(name);
}

module.exports = { PROVISIONAL_NOTE, CATEGORY_DEPARTMENTS, DEPARTMENTS, suggestDepartment, isValidDepartment };
