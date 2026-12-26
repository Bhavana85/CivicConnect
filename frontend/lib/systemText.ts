/**
 * Text the app itself wrote in English (default history remarks, photo errors), shown in the
 * reader's language. Only the fixed wording is translated: anything a person typed is kept
 * exactly as it was, and stored records are not changed.
 */

type Translate = (key: string, options?: Record<string, unknown>) => string;

const REMARKS: Record<string, string> = {
  'Complaint submitted by citizen': 'submitted',
  'Review started by Government staff.': 'review_started',
  'Report verified as a genuine civic issue.': 'verified',
  'Report rejected as duplicate or invalid.': 'rejected',
  'Status updated by ward officer': 'status_updated',
  'Issue resolved on site with photo proof.': 'resolved_photo',
  'Issue resolved on-site with proof photo recorded by ward officer': 'resolved_photo',
};

const IMAGE_ERRORS: Record<string, string> = {
  'Please choose a JPEG, PNG or WebP image.': 'unsupported',
  'Photo must be 5 MB or smaller.': 'too_large',
  'This file is not a valid JPEG, PNG or WebP image.': 'invalid',
  'Please use an uploaded image or an HTTPS image address.': 'address',
};

export function systemRemark(t: Translate, remark: string, departmentName: (name: string) => string = (name) => name): string {
  if (REMARKS[remark]) return t(`remarks.${REMARKS[remark]}`);
  const withNote = (text: string, note?: string) => (note ? `${text}: ${note}` : text);

  const priority = /^Priority changed from (LOW|MEDIUM|HIGH|CRITICAL) to (LOW|MEDIUM|HIGH|CRITICAL)(?:: ([\s\S]*))?$/.exec(remark);
  if (priority) {
    const name = (level: string) => t(`government.ui.priority_names.${level.toLowerCase()}`);
    return withNote(t('remarks.priority_changed', { from: name(priority[1]), to: name(priority[2]) }), priority[3]);
  }

  const department = /^Department changed from ([^:]+?) to ([^:]+)(?:: ([\s\S]*))?$/.exec(remark);
  if (department) {
    const name = (value: string) => (value === 'Not set' ? t('remarks.not_set') : departmentName(value));
    return withNote(t('remarks.department_changed', { from: name(department[1]), to: name(department[2]) }), department[3]);
  }

  const resolution = /^Resolution: ([\s\S]*?)(?: \| Remark: ([\s\S]*))?$/.exec(remark);
  if (resolution) {
    const note = resolution[2] ? ` | ${t('remarks.remark')}: ${systemRemark(t, resolution[2], departmentName)}` : '';
    return `${t('remarks.resolution')}: ${resolution[1]}${note}`;
  }

  return remark;
}

export function imageErrorText(t: Translate, message: string): string {
  return IMAGE_ERRORS[message] ? t(`imageErrors.${IMAGE_ERRORS[message]}`) : message;
}
