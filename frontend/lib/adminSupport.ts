/**
 * CivicConnect — Admin Citizen Support Helpers
 *
 * Read-only helpers for the administrative view of citizen support.
 *
 * The citizen support/upvote feature maintains a single aggregate counter on
 * every complaint (`reports.upvotes`), which the existing reports queries
 * already return alongside each row. Reading that counter means the admin
 * list and the admin complaint details view resolve support for the whole
 * page from the one payload they already hold — no per-complaint request and
 * no additional round trip.
 *
 * Only the aggregate count is surfaced. No supporter identity (name, email,
 * phone, ward) is read or exposed by any helper in this module.
 */

export type AdminSupportFilter = 'all' | 'most_supported';

export interface CitizenSupportSource {
  upvotes?: number | null;
  created_at?: string | number | null;
}

function toSupportCount(value: unknown): number {
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.floor(parsed);
}

export function getCitizenSupportCount(
  report: CitizenSupportSource | null | undefined,
): number {
  if (!report) return 0;
  return toSupportCount(report.upvotes);
}

export function hasCitizenSupport(
  report: CitizenSupportSource | null | undefined,
): boolean {
  return getCitizenSupportCount(report) > 0;
}

function createdAtTime(report: CitizenSupportSource): number {
  const ts = report.created_at ? new Date(report.created_at).getTime() : NaN;
  return Number.isNaN(ts) ? 0 : ts;
}

export function filterReportsBySupport<T extends CitizenSupportSource>(
  reports: T[],
  filter: AdminSupportFilter,
): T[] {
  if (filter !== 'most_supported') return reports;
  return reports.filter(hasCitizenSupport);
}

export function sortReportsBySupport<T extends CitizenSupportSource>(
  reports: T[],
): T[] {
  return [...reports].sort((a, b) => {
    const difference =
      getCitizenSupportCount(b) - getCitizenSupportCount(a);
    if (difference !== 0) return difference;
    return createdAtTime(b) - createdAtTime(a);
  });
}

export function describeCitizenSupport(count: number): string {
  const supporters = toSupportCount(count);
  if (supporters === 0) {
    return 'No citizens have indicated that this issue affects them yet.';
  }
  if (supporters === 1) {
    return '1 citizen has indicated that this issue affects them.';
  }
  return `${supporters} citizens have indicated that this issue affects them.`;
}
