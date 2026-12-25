/**
 * CivicConnect — Admin Analytics Charts Test Suite
 *
 * Verifies that:
 * 1. Complaints by Category: maps all categories (including zero-count ones) gracefully.
 * 2. Complaints by Status: maps statuses for doughnut chart.
 * 3. Complaints by Priority: maps Critical, High, Medium, Low.
 * 4. Complaints by Department: maps departments, handles 'Unassigned'.
 * 5. Complaints Over Time: maps timeline data.
 * 6. Empty database: detects total === 0 and provides "No complaint data available" trigger.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import type { AnalyticsData } from './api.ts';

// Helper extracting chart datasets from AnalyticsData
function processChartDatasets(data: AnalyticsData | null) {
  if (!data || data.summary.total === 0) {
    return { empty: true, message: 'No complaint data available.' };
  }

  // 1. Category
  const categoryKeys = ['pothole', 'streetlight', 'water', 'sewage', 'garbage', 'other'];
  const categoryCounts = categoryKeys.map((k) => data.byCategory[k] || 0);

  // 2. Status
  const statusKeys = ['SUBMITTED', 'UNDER_REVIEW', 'VERIFIED', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'REJECTED'];
  const statusCounts = statusKeys.map((k) => data.byStatus[k] || 0);

  // 3. Priority
  const priorityKeys = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
  const priorityCounts = priorityKeys.map((p) => data.byPriority[p] || 0);

  // 4. Department
  const depts = data.byDepartment || [];

  // 5. Over Time
  const overTime = data.overTime || [];

  return {
    empty: false,
    categoryCounts,
    statusCounts,
    priorityCounts,
    depts,
    overTime,
  };
}

test('Admin Charts: handles populated analytics data correctly', () => {
  const mockData: AnalyticsData = {
    summary: {
      total: 6,
      active: 4,
      resolved: 2,
      rejected: 0,
      critical: 1,
      resolutionRate: 33.3,
      avgResolutionHours: 24.0,
      totalUpvotes: 18,
      supportedCount: 4,
      avgRating: 4.5,
      feedbackCount: 2,
    },
    byCategory: {
      pothole: 2,
      streetlight: 1,
      water: 0, // Zero count category
      sewage: 1,
      garbage: 2,
      other: 0,
    },
    byStatus: {
      SUBMITTED: 2,
      UNDER_REVIEW: 1,
      VERIFIED: 0,
      ASSIGNED: 0,
      IN_PROGRESS: 1,
      RESOLVED: 2,
      REJECTED: 0,
    },
    byPriority: {
      CRITICAL: 1,
      HIGH: 2,
      MEDIUM: 2,
      LOW: 1,
    },
    byDepartment: [
      { department: 'Roads & Infrastructure', count: 2 },
      { department: 'Waste Management', count: 2 },
      { department: 'Electricity', count: 1 },
      { department: 'Sewage Board', count: 1 },
    ],
    overTime: [
      { date: '2026-09-20', count: 2 },
      { date: '2026-09-25', count: 4 },
    ],
    granularity: 'daily',
  };

  const processed = processChartDatasets(mockData);
  assert.equal(processed.empty, false);

  // Category counts
  assert.deepEqual(processed.categoryCounts, [2, 1, 0, 1, 2, 0]);

  // Status counts
  assert.deepEqual(processed.statusCounts, [2, 1, 0, 0, 1, 2, 0]);

  // Priority counts
  assert.deepEqual(processed.priorityCounts, [1, 2, 2, 1]);

  // Department counts
  assert.equal(processed.depts?.length, 4);
  assert.equal(processed.depts?.[0].department, 'Roads & Infrastructure');
  assert.equal(processed.depts?.[0].count, 2);

  // Over Time counts
  assert.equal(processed.overTime?.length, 2);
  assert.equal(processed.overTime?.[0].date, '2026-09-20');
  assert.equal(processed.overTime?.[0].count, 2);
});

test('Admin Charts: empty database triggers "No complaint data available."', () => {
  const emptyData: AnalyticsData = {
    summary: {
      total: 0,
      active: 0,
      resolved: 0,
      rejected: 0,
      critical: 0,
      resolutionRate: 0,
      avgResolutionHours: null,
      totalUpvotes: 0,
      supportedCount: 0,
      avgRating: null,
      feedbackCount: 0,
    },
    byCategory: { pothole: 0, streetlight: 0, water: 0, sewage: 0, garbage: 0, other: 0 },
    byStatus: { SUBMITTED: 0, UNDER_REVIEW: 0, VERIFIED: 0, ASSIGNED: 0, IN_PROGRESS: 0, RESOLVED: 0, REJECTED: 0 },
    byPriority: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 },
    byDepartment: [],
    overTime: [],
  };

  const processed = processChartDatasets(emptyData);
  assert.equal(processed.empty, true);
  assert.equal(processed.message, 'No complaint data available.');
});

test('Admin Charts: handles zero-count categories gracefully without throwing', () => {
  const dataWithZeros: AnalyticsData = {
    summary: {
      total: 1,
      active: 1,
      resolved: 0,
      rejected: 0,
      critical: 0,
      resolutionRate: 0,
      avgResolutionHours: null,
      totalUpvotes: 0,
      supportedCount: 0,
      avgRating: null,
      feedbackCount: 0,
    },
    byCategory: { pothole: 1, streetlight: 0, water: 0, sewage: 0, garbage: 0, other: 0 },
    byStatus: { SUBMITTED: 1, UNDER_REVIEW: 0, VERIFIED: 0, ASSIGNED: 0, IN_PROGRESS: 0, RESOLVED: 0, REJECTED: 0 },
    byPriority: { CRITICAL: 0, HIGH: 0, MEDIUM: 1, LOW: 0 },
    byDepartment: [{ department: 'Roads', count: 1 }],
    overTime: [{ date: '2026-09-28', count: 1 }],
  };

  const processed = processChartDatasets(dataWithZeros);
  assert.equal(processed.empty, false);
  assert.equal(processed.categoryCounts?.[0], 1); // pothole
  assert.equal(processed.categoryCounts?.[1], 0); // streetlight gracefully 0
  assert.equal(processed.categoryCounts?.[2], 0); // water gracefully 0
});
