/**
 * CivicConnect — frontend data layer
 *
 * Authentication goes through the backend. Features that have not moved to the
 * backend yet still use localStorage, so nothing they store is authoritative.
 */

import type { ReadRow } from './budgetImport';

// ── Types ───────────────────────────────────────────────────────────────────
export type ReportStatus =
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'VERIFIED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'RESOLVED'
  | 'REJECTED';

export interface ReportStatusHistory {
  id: number | string;
  report_id: number | string;
  old_status: string | null;
  new_status: ReportStatus | string;
  remark?: string | null;
  changed_by?: string;
  changed_by_name?: string | null;
  changed_by_role: string;
  changed_at: string;
}

export const VALID_WORKFLOW_STATUSES: ReportStatus[] = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'VERIFIED',
  'ASSIGNED',
  'IN_PROGRESS',
  'RESOLVED',
  'REJECTED',
];

export const VALID_WORKFLOW_TRANSITIONS: Record<string, string[]> = {
  SUBMITTED: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['VERIFIED', 'REJECTED'],
  VERIFIED: ['ASSIGNED'],
  ASSIGNED: ['IN_PROGRESS'],
  IN_PROGRESS: ['RESOLVED'],
  RESOLVED: ['UNDER_REVIEW', 'IN_PROGRESS'], // Allow reopening
  REJECTED: ['UNDER_REVIEW'], // Allow appeal/correction
};

export function normalizeStatus(status?: string): string {
  if (!status) return 'SUBMITTED';
  const s = status.toUpperCase();
  if (s === 'PENDING') return 'SUBMITTED';
  return s;
}

export function getAvailableTransitions(currentStatus: string, role?: string): string[] {
  const norm = normalizeStatus(currentStatus);
  return VALID_WORKFLOW_TRANSITIONS[norm] || [];
}

// ── Priority Definitions ───────────────────────────────────────────────────
export type ComplaintPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export const VALID_PRIORITIES: ComplaintPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export const PRIORITY_ORDER: Record<string, number> = {
  CRITICAL: 1,
  HIGH: 2,
  MEDIUM: 3,
  LOW: 4,
};

export const PRIORITY_CONFIG: Record<
  ComplaintPriority,
  { label: string; color: string; bg: string; border: string }
> = {
  CRITICAL: { label: 'Critical', color: '#991b1b', bg: '#fee2e2', border: '#fca5a5' },
  HIGH:     { label: 'High',     color: '#c2410c', bg: '#ffedd5', border: '#fed7aa' },
  MEDIUM:   { label: 'Medium',   color: '#1d4ed8', bg: '#eff6ff', border: '#bfdbfe' },
  LOW:      { label: 'Low',      color: '#475569', bg: '#f1f5f9', border: '#cbd5e1' },
};

export function computeDefaultPriority(category: string, title = '', description = ''): ComplaintPriority {
  const text = `${title} ${description}`.toLowerCase();

  // 1. Critical triggers: life-threatening, emergency, public safety hazard, live wire, open manhole, collapse
  if (
    text.includes('emergency') ||
    text.includes('life threatening') ||
    text.includes('public safety') ||
    text.includes('gas leak') ||
    text.includes('live wire') ||
    text.includes('open manhole') ||
    text.includes('collapse') ||
    text.includes('fatal')
  ) {
    return 'CRITICAL';
  }

  // 2. High triggers: major water leak/pipeline burst, dangerous road damage, severe, contamination, flooding
  if (
    text.includes('major leak') ||
    text.includes('pipe burst') ||
    text.includes('pipeline burst') ||
    text.includes('dangerous') ||
    text.includes('accident') ||
    text.includes('deep pothole') ||
    text.includes('flooding') ||
    text.includes('cave-in') ||
    text.includes('severe') ||
    category === 'sewage'
  ) {
    return 'HIGH';
  }

  // 3. Low triggers: cosmetic, beautification, minor park maintenance, paint, gardening
  if (
    text.includes('minor') ||
    text.includes('beautification') ||
    text.includes('park bench') ||
    text.includes('paint') ||
    text.includes('gardening') ||
    text.includes('cosmetic')
  ) {
    return 'LOW';
  }

  // 4. Category-based sensible baseline
  if (category === 'water' && (text.includes('leak') || text.includes('no water'))) {
    return 'HIGH';
  }

  return 'MEDIUM';
}

export interface Report {
  id: number | string;
  user_id: number | string;
  category: string;
  title: string;
  description: string;
  lat: number;
  lng: number;
  address_text: string;
  /** True when the server hid the exact place (signed-out visitors). */
  location_approximate?: boolean;
  ward_number: number | null;
  status: ReportStatus | string;
  priority?: ComplaintPriority | string;
  assigned_to?: string | null;
  department?: string | null;
  upvotes: number;
  photo_url: string | null;
  after_photo_url: string | null;
  /** Lists only: a photo exists even when it was too large to include. */
  has_photo?: boolean;
  has_after_photo?: boolean;
  resolved_at?: string | null;
  reporter_name: string;
  is_verified: boolean;
  report_count: number;
  status_history?: ReportStatusHistory[];
  created_at: string;
  updated_at: string;
}

// Ids are UUID strings from the backend. Older local data used numbers, so both are accepted.
export interface Comment {
  id: number | string;
  report_id: number | string;
  user_id?: number | string;
  body: string;
  author_name: string;
  created_at: string;
}

export interface ForumPost {
  id: number | string;
  user_id?: number | string;
  title: string | null;
  body: string;
  ward_number: number | null;
  parent_id: number | string | null;
  upvotes: number;
  is_pinned: boolean;
  is_deleted: boolean;
  author_name: string;
  reply_count: number;
  created_at: string;
}

export interface Alert {
  id: number | string;
  alert_type: string;
  title_en: string;
  title_kn: string;
  body_en: string;
  body_kn: string;
  severity: string;
  is_active: boolean;
  ward_numbers: number[] | null;
  expires_at: string | null;
  created_at: string;
}

export interface BudgetItem {
  id: number | string;
  department: string;
  allocated_amount: number | string;
  spent_amount: number | string;
  fiscal_year: number;
}

// ── Storage Helpers ─────────────────────────────────────────────────────────
function getStore<T>(key: string, fallback: T[]): T[] {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(`cc_store_${key}`);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}

function setStore<T>(key: string, data: T[]) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(`cc_store_${key}`, JSON.stringify(data));
}

function getNextId(): number {
  if (typeof window === 'undefined') return 1;
  const id = parseInt(localStorage.getItem('cc_next_id') || '100') + 1;
  localStorage.setItem('cc_next_id', id.toString());
  return id;
}

// ── Seed Data ───────────────────────────────────────────────────────────────
const SEED_REPORTS: Report[] = [];

const SEED_STATUS_HISTORY: ReportStatusHistory[] = [];

const SEED_FORUM: ForumPost[] = [];

// ── Initialize Store ────────────────────────────────────────────────────────
const STORE_VERSION = '13'; // Increment to force re-seed for the corrected government credential

function initStore() {
  if (typeof window === 'undefined') return;
  // Older versions kept accounts and plain-text passwords here.
  localStorage.removeItem('cc_store_users');
  // Alerts, feedback and the budget now live on the server.
  localStorage.removeItem('cc_store_alerts');
  localStorage.removeItem('cc_store_budget');
  localStorage.removeItem('cc_store_feedback');
  const currentVersion = localStorage.getItem('cc_store_version');
  if (currentVersion !== STORE_VERSION) {
    // Clear old data and re-seed
    setStore('reports', SEED_REPORTS);
    setStore('status_history', SEED_STATUS_HISTORY);
    setStore('forum_posts', SEED_FORUM);
    setStore('comments', []);
    localStorage.setItem('cc_next_id', '100');
    localStorage.setItem('cc_store_version', STORE_VERSION);
    localStorage.removeItem('cc_store_initialized');
    console.log('📦 CivicConnect prototype store initialized (v' + STORE_VERSION + ')');
  } else {
    // Ensure status_history exists
    const history = getStore<ReportStatusHistory>('status_history', []);
    if (!history || history.length === 0) {
      setStore('status_history', SEED_STATUS_HISTORY);
    }
  }
}

// Auto-initialize on import
if (typeof window !== 'undefined') initStore();

// ── Session ─────────────────────────────────────────────────────────────────
// The session itself is an HttpOnly cookie that JavaScript cannot read. These
// keys only remember who is signed in for the interface. They must never be used
// to authorize anything: the backend checks the cookie and the database on every
// protected request.
const SESSION_HINT_KEYS = ['cc_user_id', 'cc_user_role', 'cc_user_name', 'cc_user_verified'];

export interface SessionUser {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  ward_number: number | null;
  /** 'ward' or 'sector' for ward_number. Null on accounts made before the choice existed. */
  area_type?: 'ward' | 'sector' | null;
  preferred_lang: string;
  is_verified: boolean;
  email_verified?: boolean;
  role: string;
  created_at: string;
  permissions?: string[];
}

function storeSessionHints(user: SessionUser) {
  localStorage.setItem('cc_user_id', String(user.id));
  localStorage.setItem('cc_user_role', user.role);
  localStorage.setItem('cc_user_name', user.full_name || '');
  localStorage.setItem('cc_user_verified', String(user.is_verified));
}

function clearSessionHints() {
  [...SESSION_HINT_KEYS, 'cc_user_ward', 'cc_user_location', 'cc_token'].forEach(key => localStorage.removeItem(key));
}

function getLocalSession(): { id: any; role: string; is_verified: boolean } | null {
  if (typeof window === 'undefined') return null;
  const id = localStorage.getItem('cc_user_id');
  const role = localStorage.getItem('cc_user_role');
  if (!id || !role) return null;
  return { id, role, is_verified: localStorage.getItem('cc_user_verified') === 'true' };
}

function currentDisplayUser() {
  return { full_name: localStorage.getItem('cc_user_name') || '' };
}

// ── Backend requests ────────────────────────────────────────────────────────
// The API must share a site with the frontend (the same domain, or subdomains of
// it) so the SameSite=Strict session cookie is sent.
export function apiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL;
  if (configured) return configured.replace(/\/$/, '');
  return `${window.location.protocol}//${window.location.hostname}:5000`;
}

export async function apiRequest<T = any>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}${path}`, {
      method: options.method || 'GET',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-CC-CSRF': '1' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    throw { response: { data: { error: 'The service is unavailable. Please try again.' }, status: 503 } };
  }
  const data = await response.json().catch(() => ({ error: 'The service is unavailable. Please try again.' }));
  if (!response.ok) throw { response: { data, status: response.status } };
  return data;
}

// ── Auth API ────────────────────────────────────────────────────────────────
export async function login(data: { identifier: string; password: string; roleType?: string }) {
  const result = await apiRequest<{ user: SessionUser; permissions: string[] }>('/api/auth/login', { method: 'POST', body: data });
  storeSessionHints(result.user);
  return { data: result };
}

/** Creates a pending account. Nobody is signed in by this: the emailed code and the password finish it. */
export async function register(data: { full_name: string; email: string; phone: string; password: string; area_type: 'ward' | 'sector'; ward_number: number; preferred_lang?: string }) {
  const result = await apiRequest<{ message: string }>('/api/auth/register', { method: 'POST', body: data });
  return { data: result };
}

// ── Profile page ────────────────────────────────────────────────────────────
export async function updateArea(area_type: 'ward' | 'sector', ward_number: number) {
  const result = await apiRequest<{ user: SessionUser }>('/api/auth/profile/area', { method: 'PATCH', body: { area_type, ward_number } });
  return { data: result };
}

/** Other devices are signed out; the server renews this one's session. */
export async function changePassword(current_password: string, new_password: string) {
  const result = await apiRequest<{ message: string }>('/api/auth/password/change', { method: 'POST', body: { current_password, new_password } });
  return { data: result };
}

// ── Email verification ──────────────────────────────────────────────────────
// The server emails the code to the address on the account. It is never sent to the browser.
// Signed in: nothing extra is sent. Signed out: the email and password of the account are
// sent too, and a successful verification signs the person in.
export type EmailCredentials = { email: string; password: string };

export async function sendEmailCode(credentials?: EmailCredentials) {
  const result = await apiRequest<{ message: string; resend_after_seconds: number; expires_in_minutes: number }>(
    '/api/auth/email/send-code', { method: 'POST', body: credentials });
  return { data: result };
}

export async function verifyEmailCode(code: string, credentials?: EmailCredentials) {
  const result = await apiRequest<{ message: string; user: SessionUser }>(
    '/api/auth/email/verify', { method: 'POST', body: { code, ...credentials } });
  if (result.user) storeSessionHints(result.user);
  return { data: result };
}

// ── Forgot password ─────────────────────────────────────────────────────────
// The first call always gets the same answer, whether or not the email has an account.
export async function requestPasswordReset(email: string) {
  const result = await apiRequest<{ message: string }>('/api/auth/password/forgot', { method: 'POST', body: { email } });
  return { data: result };
}

/** Does not sign anyone in: the person signs in with the new password afterwards. */
export async function resetPassword(data: { email: string; code: string; password: string }) {
  const result = await apiRequest<{ message: string }>('/api/auth/password/reset', { method: 'POST', body: data });
  clearSessionHints();
  return { data: result };
}

export async function logout() {
  try {
    await apiRequest('/api/auth/logout', { method: 'POST' });
  } finally {
    clearSessionHints();
  }
}

/** Asks the backend who is signed in. Returns null when there is no valid session. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  try {
    const { user, permissions } = await apiRequest<{ user: SessionUser; permissions: string[] }>('/api/auth/me');
    storeSessionHints(user);
    return { ...user, permissions };
  } catch (err: any) {
    if (err?.response?.status === 401) {
      clearSessionHints();
      return null;
    }
    throw err;
  }
}

export interface ManagedUser {
  id: number | string;
  full_name: string;
  email: string;
  role: string;
  is_active: boolean;
  created_at: string;
  deactivated_at: string | null;
  deactivated_by_name: string | null;
}

export async function getUsers(filters: { search?: string; role?: string; status?: string; page?: number; limit?: number } = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== '') query.set(key, String(value));
  return { data: await apiRequest<{ users: ManagedUser[]; total: number }>(`/api/users?${query}`) };
}

export async function setUserActive(id: number | string, active: boolean) {
  return { data: await apiRequest(`/api/users/${enc(id)}/${active ? 'reactivate' : 'deactivate'}`, { method: 'POST' }) };
}

// ── Reports API ─────────────────────────────────────────────────────────────
export async function getReports(params?: Record<string, string>) {
  const query = new URLSearchParams({ limit: '100' });
  for (const [key, value] of Object.entries(params || {})) {
    if (value && value !== 'all') query.set(key, value);
  }
  const result = await apiRequest<{ reports: Report[]; total: number; page: number; limit: number }>(
    `/api/reports?${query.toString()}`
  );
  return { data: result };
}

export async function getMyReports() {
  const result = await apiRequest<{ reports: Report[] }>('/api/reports/mine');
  return { data: result };
}

export async function getReportById(id: string | number) {
  const result = await apiRequest<{ report: Report }>(`/api/reports/${encodeURIComponent(String(id))}`);
  return { data: result };
}

export async function getReportStatusHistory(reportId: string | number) {
  const result = await apiRequest<{ history: ReportStatusHistory[] }>(
    `/api/reports/${encodeURIComponent(String(reportId))}/history`
  );
  return { data: result };
}

export async function createReport(data: { category: string; title: string; description?: string; lat: number; lng: number; address_text?: string; ward_number?: number; photo_url?: string; priority?: string }) {
  const result = await apiRequest<{ report: Report }>('/api/reports', { method: 'POST', body: data });
  return { data: result };
}

export interface PossibleDuplicate {
  id: number | string;
  title: string;
  status: string;
  distance_m: number;
  can_support: boolean;
  is_mine: boolean;
}

/** Unresolved complaints nearby that may be about the same thing. */
export async function findPossibleDuplicates(data: { category: string; title: string; description?: string; lat: number; lng: number }) {
  return { data: await apiRequest<{ duplicates: PossibleDuplicate[] }>('/api/reports/duplicates', { method: 'POST', body: data }) };
}

export async function getNearbyReports(lat: number, lng: number, radius = 2000) {
  return getReports();
}

export async function updateReportStatus(
  id: string | number,
  status: string,
  remark?: string,
  assigned_to?: string,
  after_photo_url?: string,
  resolution_description?: string
) {
  const targetStatus = normalizeStatus(status);
  const isResolution = targetStatus === 'RESOLVED';
  const result = await apiRequest<{ report: Report; history_entry: ReportStatusHistory }>(
    `/api/reports/${encodeURIComponent(String(id))}/status`,
    {
      method: 'PATCH',
      body: {
        status: targetStatus,
        remark: isResolution ? undefined : remark,
        assigned_to,
        after_photo_url,
        resolution_description: resolution_description || (isResolution ? remark : undefined),
      },
    }
  );
  return { data: result };
}

export async function updateReportPriority(
  id: string | number,
  priority: string,
  remark?: string
) {
  const result = await apiRequest<{ report: Report; history_entry: ReportStatusHistory }>(
    `/api/reports/${encodeURIComponent(String(id))}/priority`,
    { method: 'PATCH', body: { priority, remark } }
  );
  return { data: result };
}

// ── Departments ─────────────────────────────────────────────────────────────
// These calls always reach the backend. Complaints that are still local demo
// data have numeric ids and cannot be assigned until complaints move there too.
export const PROVISIONAL_DEPARTMENT_NOTE = 'Provisional mapping, not a verified official Bagalkot department.';

export function isDatabaseReportId(id: string | number) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id));
}

export async function getDepartments() {
  return { data: await apiRequest<{ departments: string[]; note: string }>('/api/reports/departments') };
}

export async function updateReportDepartment(id: string | number, department: string, remark?: string) {
  const data = await apiRequest<{ report: { department: string }; history_entry: ReportStatusHistory | null }>(
    `/api/reports/${encodeURIComponent(String(id))}/department`,
    { method: 'PATCH', body: { department, remark } }
  );
  return { data };
}

export async function verifyReport(id: string | number, is_valid: boolean, remark?: string) {
  const targetStatus: ReportStatus = is_valid ? 'VERIFIED' : 'REJECTED';
  const defaultRemark = is_valid
    ? 'Report verified as a genuine civic issue.'
    : 'Report rejected as duplicate or invalid.';
  const current = await getReportById(id);
  if (normalizeStatus(current.data.report.status) === 'SUBMITTED') {
    await updateReportStatus(id, 'UNDER_REVIEW', 'Review started by Government staff.');
  }
  return updateReportStatus(id, targetStatus, remark || defaultRemark);
}

// ── Comments & Likes ────────────────────────────────────────────────────────
// Failures are never hidden behind local data: callers get the error and show it.
export function apiErrorStatus(err: unknown): number | undefined {
  return (err as { response?: { status?: number } })?.response?.status;
}

/** The machine-readable `code` the server sends with some errors (for example EMAIL_NOT_VERIFIED). */
export function apiErrorCode(err: unknown): string | undefined {
  return (err as { response?: { data?: { code?: string } } })?.response?.data?.code;
}

export function apiErrorData(err: unknown): Record<string, any> | undefined {
  return (err as { response?: { data?: Record<string, any> } })?.response?.data;
}

export function isUnauthorizedError(err: unknown): boolean {
  return apiErrorStatus(err) === 401;
}

const enc = (id: string | number) => encodeURIComponent(String(id));

export async function getComments(id: string | number) {
  return { data: await apiRequest<{ comments: Comment[] }>(`/api/reports/${enc(id)}/comments`) };
}

export async function addComment(id: string | number, body: string) {
  return { data: await apiRequest<{ comment: Comment }>(`/api/reports/${enc(id)}/comments`, { method: 'POST', body: { body } }) };
}

// ── Complaint support ───────────────────────────────────────────────────────
// The server only accepts support while a complaint is IN_PROGRESS or RESOLVED.
export const SUPPORTABLE_STATUSES = ['IN_PROGRESS', 'RESOLVED'];

export interface SupportState {
  support_count: number;
  user_supported: boolean;
}

export async function getSupport(id: string | number) {
  return { data: await apiRequest<SupportState>(`/api/reports/${enc(id)}/support`) };
}

export async function supportReport(id: string | number) {
  return { data: await apiRequest<SupportState>(`/api/reports/${enc(id)}/support`, { method: 'POST' }) };
}

export async function unsupportReport(id: string | number) {
  return { data: await apiRequest<SupportState>(`/api/reports/${enc(id)}/support`, { method: 'DELETE' }) };
}

// ── Budget ──────────────────────────────────────────────────────────────────
export async function getBudget(year = 2024) {
  return { data: await apiRequest<{ budget_items: BudgetItem[]; fiscal_year: number }>(`/api/budget?year=${year}`) };
}

export interface BudgetSummaryDepartment {
  department: string;
  total_allocated: number | string;
  total_spent: number | string;
  utilization_pct: number | string | null;
}

export async function getBudgetSummary(year = 2024) {
  return {
    data: await apiRequest<{
      departments: BudgetSummaryDepartment[];
      totals: { total_allocated: number | string | null; total_spent: number | string | null };
      fiscal_year: number;
    }>(`/api/budget/summary?year=${year}`),
  };
}

export async function getBudgetYears() {
  return { data: await apiRequest<{ years: number[] }>('/api/budget/years') };
}

export interface ManagedBudgetItem {
  id: number | string;
  fiscal_year: number;
  department: string;
  category: string;
  description: string | null;
  allocated_amount: number;
  spent_amount: number;
  changed_by_name: string | null;
  changed_at: string | null;
}

export type BudgetItemInput = Pick<ManagedBudgetItem, 'fiscal_year' | 'department' | 'category' | 'description' | 'allocated_amount' | 'spent_amount'>;

export async function getManagedBudget() {
  return { data: await apiRequest<{ items: ManagedBudgetItem[] }>('/api/budget/manage') };
}

export async function addBudgetItem(input: BudgetItemInput) {
  return { data: await apiRequest('/api/budget', { method: 'POST', body: input }) };
}

/** Reads a budget document. Nothing is saved; the file goes only to this app's own server. */
export async function readBudgetDocument(file: File) {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl()}/api/budget/import/preview`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/octet-stream', 'X-CC-CSRF': '1' },
      body: file,
    });
  } catch {
    throw { response: { data: {}, status: 503 } };
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw { response: { data, status: response.status } };
  return { data: data as { type: string; rows: ReadRow[] } };
}

/** Saves the confirmed rows, all of them or none. */
export async function importBudgetRows(rows: Record<string, unknown>[]) {
  return { data: await apiRequest<{ created: number; updated: number }>('/api/budget/import', { method: 'POST', body: { rows } }) };
}

export async function updateBudgetItem(id: string | number, changes: Partial<BudgetItemInput>) {
  return { data: await apiRequest(`/api/budget/${enc(id)}`, { method: 'PATCH', body: changes }) };
}

// ── Forum ───────────────────────────────────────────────────────────────────
export async function getForumPosts(ward?: number) {
  const query = new URLSearchParams({ limit: '100' });
  if (ward) query.set('ward', String(ward));
  return { data: await apiRequest<{ posts: ForumPost[]; total: number }>(`/api/forum?${query}`) };
}

export async function createForumPost(data: { title?: string; body: string; ward_number?: number; parent_id?: number | string }) {
  return { data: await apiRequest<{ post: Partial<ForumPost> }>('/api/forum', { method: 'POST', body: data }) };
}

export async function getForumReplies(id: string | number) {
  return { data: await apiRequest<{ replies: ForumPost[] }>(`/api/forum/${enc(id)}/replies`) };
}

// One upvote per user per post (migration 011). The server answers 409 when this
// user has already upvoted; nothing is stored locally.
export async function upvoteForumPost(id: string | number) {
  return { data: await apiRequest<{ id: string | number; upvotes: number }>(`/api/forum/${enc(id)}/upvote`, { method: 'POST' }) };
}

// ── Alerts ──────────────────────────────────────────────────────────────────
export async function getAlerts(ward?: number) {
  const query = ward ? `?ward=${encodeURIComponent(String(ward))}` : '';
  return { data: await apiRequest<{ alerts: Alert[] }>(`/api/alerts${query}`) };
}

export type AlertInput = Pick<Alert, 'alert_type' | 'severity' | 'title_en' | 'title_kn' | 'body_en' | 'body_kn' | 'ward_numbers' | 'expires_at'>;

export async function createAlert(input: AlertInput) {
  return { data: await apiRequest<{ alert: Alert }>('/api/alerts', { method: 'POST', body: input }) };
}

export async function deleteAlert(id: string | number) {
  return { data: await apiRequest<{ message: string }>(`/api/alerts/${enc(id)}`, { method: 'DELETE' }) };
}

// ── Residency OTP ───────────────────────────────────────────────────────────
export async function requestOTP() {
  return { data: await apiRequest('/api/auth/request-otp', { method: 'POST' }) };
}

export async function verifyOTP(otp: string) {
  return { data: await apiRequest('/api/auth/verify-otp', { method: 'POST', body: { otp } }) };
}

// ── Elections & Volunteers ──────────────────────────────────────────────────
interface Election {
  id: number;
  title: string;
  date: string;
  type: string;
  status: string;
}

interface VolunteerProgram {
  id: number;
  name: string;
  ward: string;
  date: string;
  spots: number;
  icon: string;
}

export interface VolunteerParticipant {
  id: number;
  program_id: number;
  user_id: number;
  user_name: string;
  joined_at: string;
}

const SEED_ELECTIONS: Election[] = [];

const SEED_VOLUNTEERS: VolunteerProgram[] = [];

// Seed elections & volunteers on first load
function initHubData() {
  if (typeof window === 'undefined') return;
  if (!localStorage.getItem('cc_store_elections')) {
    setStore('elections', SEED_ELECTIONS);
  }
  if (!localStorage.getItem('cc_store_volunteers')) {
    setStore('volunteers', SEED_VOLUNTEERS);
  }
  if (!localStorage.getItem('cc_store_volunteer_participants')) {
    setStore('volunteer_participants', []);
  }
}
if (typeof window !== 'undefined') initHubData();

export async function getElections() {
  initStore(); initHubData();
  return { data: { elections: getStore<Election>('elections', SEED_ELECTIONS) } };
}

export async function createElection(data: Omit<Election, 'id'>) {
  const tokenData = getLocalSession();
  if (!tokenData || tokenData.role !== 'government') throw { response: { data: { error: 'Only government can manage elections.' }, status: 403 } };
  const items = getStore<Election>('elections', SEED_ELECTIONS);
  const item: Election = { id: getNextId(), ...data };
  items.push(item);
  setStore('elections', items);
  return { data: { election: item } };
}

export async function updateElection(id: number, data: Partial<Omit<Election, 'id'>>) {
  const tokenData = getLocalSession();
  if (!tokenData || tokenData.role !== 'government') throw { response: { data: { error: 'Only government can manage elections.' }, status: 403 } };
  const items = getStore<Election>('elections', SEED_ELECTIONS);
  const item = items.find(e => e.id === id);
  if (!item) throw { response: { data: { error: 'Election not found.' }, status: 404 } };
  if (data.title !== undefined) item.title = data.title;
  if (data.date !== undefined) item.date = data.date;
  if (data.type !== undefined) item.type = data.type;
  if (data.status !== undefined) item.status = data.status;
  setStore('elections', items);
  return { data: { election: item } };
}

export async function deleteElection(id: number) {
  const tokenData = getLocalSession();
  if (!tokenData || tokenData.role !== 'government') throw { response: { data: { error: 'Only government can manage elections.' }, status: 403 } };
  let items = getStore<Election>('elections', SEED_ELECTIONS);
  items = items.filter(e => e.id !== id);
  setStore('elections', items);
  return { data: { success: true } };
}

export async function getVolunteerPrograms() {
  initStore(); initHubData();
  return { data: { programs: getStore<VolunteerProgram>('volunteers', SEED_VOLUNTEERS) } };
}

export async function createVolunteerProgram(data: Omit<VolunteerProgram, 'id'>) {
  const tokenData = getLocalSession();
  if (!tokenData || tokenData.role !== 'government') throw { response: { data: { error: 'Only government can manage programs.' }, status: 403 } };
  const items = getStore<VolunteerProgram>('volunteers', SEED_VOLUNTEERS);
  const item: VolunteerProgram = { id: getNextId(), ...data };
  items.push(item);
  setStore('volunteers', items);
  return { data: { program: item } };
}

export async function updateVolunteerProgram(id: number, data: Partial<Omit<VolunteerProgram, 'id'>>) {
  const tokenData = getLocalSession();
  if (!tokenData || tokenData.role !== 'government') throw { response: { data: { error: 'Only government can manage programs.' }, status: 403 } };
  const items = getStore<VolunteerProgram>('volunteers', SEED_VOLUNTEERS);
  const item = items.find(v => v.id === id);
  if (!item) throw { response: { data: { error: 'Program not found.' }, status: 404 } };
  if (data.name !== undefined) item.name = data.name;
  if (data.ward !== undefined) item.ward = data.ward;
  if (data.date !== undefined) item.date = data.date;
  if (data.spots !== undefined) item.spots = data.spots;
  if (data.icon !== undefined) item.icon = data.icon;
  setStore('volunteers', items);
  return { data: { program: item } };
}

export async function deleteVolunteerProgram(id: number) {
  const tokenData = getLocalSession();
  if (!tokenData || tokenData.role !== 'government') throw { response: { data: { error: 'Only government can manage programs.' }, status: 403 } };
  let items = getStore<VolunteerProgram>('volunteers', SEED_VOLUNTEERS);
  items = items.filter(v => v.id !== id);
  setStore('volunteers', items);
  return { data: { success: true } };
}

export async function joinVolunteerProgram(programId: number) {
  initStore(); initHubData();
  const tokenData = getLocalSession();
  if (!tokenData || tokenData.role !== 'citizen') {
    throw { response: { data: { error: 'Only citizens can join volunteer programs.' }, status: 403 } };
  }

  const participants = getStore<VolunteerParticipant>('volunteer_participants', []);
  const existing = participants.find(p => p.program_id === programId && p.user_id === tokenData.id);
  if (existing) {
    throw { response: { data: { error: 'You have already joined this program.' }, status: 400 } };
  }

  const user = currentDisplayUser();

  const programs = getStore<VolunteerProgram>('volunteers', SEED_VOLUNTEERS);
  const program = programs.find(p => p.id === programId);

  if (!program) throw { response: { data: { error: 'Program not found.' }, status: 404 } };
  if (program.spots <= 0) throw { response: { data: { error: 'No spots available.' }, status: 400 } };

  // Decrease spots
  program.spots -= 1;
  setStore('volunteers', programs);

  const participant: VolunteerParticipant = {
    id: getNextId(),
    program_id: programId,
    user_id: tokenData.id,
    user_name: user?.full_name || 'Citizen',
    joined_at: new Date().toISOString()
  };

  participants.push(participant);
  setStore('volunteer_participants', participants);

  return { data: { participant, program } };
}

export async function getVolunteerParticipants(programId?: number) {
  initStore(); initHubData();
  const tokenData = getLocalSession();
  if (!tokenData || (tokenData.role !== 'government' && tokenData.role !== 'admin')) {
    throw { response: { data: { error: 'Unauthorized to view participants.' }, status: 403 } };
  }
  let participants = getStore<VolunteerParticipant>('volunteer_participants', []);
  if (programId !== undefined) {
    participants = participants.filter(p => p.program_id === programId);
  }
  return { data: { participants } };
}

// ── Analytics Types ─────────────────────────────────────────────────────────────

export interface AnalyticsFilters {
  category?: string | null;
  department?: string | null;
  priority?: string | null;
  status?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  granularity?: 'daily' | 'weekly' | 'monthly';
}

export interface AnalyticsSummary {
  total: number;
  active: number;
  resolved: number;
  rejected: number;
  critical: number;
  resolutionRate: number;
  avgResolutionHours: number | null;
  totalUpvotes: number;
  supportedCount: number;
  avgRating: number | null;
  feedbackCount: number;
}

export interface AnalyticsData {
  summary: AnalyticsSummary;
  byCategory: Record<string, number>;
  byStatus: Record<string, number>;
  byPriority: Record<string, number>;
  byDepartment: { department: string; count: number }[];
  overTime: { date: string; count: number }[];
  granularity?: string;
  filters?: AnalyticsFilters;
}

// ── Feedback Types ──────────────────────────────────────────────────────────────

export interface Feedback {
  id: number | string;
  report_id: number | string;
  rating: number;
  comment: string | null;
  resolved_confirmation: boolean;
  created_at: string;
}

export interface SubmitFeedbackInput {
  rating: number;
  comment?: string;
  resolved_confirmation: boolean;
}

export interface FeedbackListItem extends Feedback {
  report_title: string;
  category: string;
  citizen_name: string;
}

// ── Notification Types ──────────────────────────────────────────────────────────

export interface Notification {
  id: number | string;
  report_id: number | string | null;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
}

export async function getNotifications(page = 1) {
  return { data: await apiRequest<{ notifications: Notification[]; page: number; total_pages: number }>(`/api/notifications?page=${page}&limit=10`) };
}

export async function getUnreadNotificationCount() {
  return { data: await apiRequest<{ count: number }>('/api/notifications/unread-count') };
}

export async function markNotificationRead(id: Notification['id']) {
  return { data: await apiRequest<{ notification: Notification }>(`/api/notifications/${id}/read`, { method: 'PATCH' }) };
}

export async function markAllNotificationsRead() {
  return { data: await apiRequest<{ updated: number }>('/api/notifications/read-all', { method: 'PATCH' }) };
}

// ── Analytics Helpers ───────────────────────────────────────────────────────────

function autoGranularity(reports: any[]): 'daily' | 'weekly' | 'monthly' {
  if (!reports.length) return 'monthly';
  const times = reports
    .map(r => r.created_at ? new Date(r.created_at).getTime() : NaN)
    .filter(t => !Number.isNaN(t));
  if (!times.length) return 'monthly';
  const spanDays = (Math.max(...times) - Math.min(...times)) / 86_400_000;
  if (spanDays <= 14) return 'daily';
  if (spanDays <= 90) return 'weekly';
  return 'monthly';
}

function bucketDate(dateStr: string, granularity: 'daily' | 'weekly' | 'monthly'): string {
  const d = new Date(dateStr);
  if (granularity === 'daily') {
    return d.toISOString().slice(0, 10);
  }
  if (granularity === 'weekly') {
    const day = d.getUTCDay();
    const diff = day === 0 ? -6 : 1 - day;
    const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diff));
    return mon.toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 7);
}

// ── Analytics API ───────────────────────────────────────────────────────────────

/** Fetches the combined Government dashboard analytics from the backend. */
export async function getAnalyticsDashboardData(filters?: AnalyticsFilters): Promise<{ data: AnalyticsData }> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters || {})) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }
  const queryString = query.toString();
  const suffix = queryString ? `?${queryString}` : '';
  const data = await apiRequest<AnalyticsData>(`/api/analytics/all${suffix}`);
  return { data };
}

// ── Feedback API ────────────────────────────────────────────────────────────────

export async function getMyFeedback(reportId: string | number) {
  return { data: await apiRequest<{ feedback: Feedback | null }>(`/api/feedback/mine/${enc(reportId)}`) };
}

export async function submitFeedback(reportId: string | number, input: SubmitFeedbackInput) {
  return { data: await apiRequest<{ feedback: Feedback }>(`/api/feedback/${enc(reportId)}`, { method: 'POST', body: input }) };
}

export async function getFeedbackList(filters: { rating: string; resolved: string; category: string; page: number; limit: number }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value !== '') query.set(key, String(value));
  return { data: await apiRequest<{ feedback: FeedbackListItem[]; total: number }>(`/api/feedback?${query}`) };
}

// Default export for backward compatibility
const api = { get: () => {}, post: () => {}, patch: () => {}, delete: () => {} };
export default api;
