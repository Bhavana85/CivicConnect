// Text limits for what users can submit. Keep in step with backend/src/config/limits.js:
// a backend test compares the two files. Counted in Unicode code points, like the server.

export const TEXT_LIMITS = {
  complaint_title: 150,
  complaint_description: 2000,
  complaint_address: 300,
  comment: 1000,
  forum_title: 150,
  forum_post: 2000,
  forum_reply: 1000,
  remark: 500,
  resolution: 2000,
  feedback: 1000,
  alert_title: 150,
  alert_body: 1000,
  budget_name: 100,
  budget_description: 500,
  user_search: 100,
} as const;

export type TextLimitKey = keyof typeof TEXT_LIMITS;

/** Length as the server counts it. */
export function textLength(value: string): number {
  return Array.from(value).length;
}

export function isTooLong(value: string, key: TextLimitKey): boolean {
  return textLength(value) > TEXT_LIMITS[key];
}
