import { createHmac } from 'node:crypto';
import type { StageKind } from '../infrastructure/schema.js';

/** The steps every organization starts with (Admission Settings can rename, reorder, add and archive). */
export const DEFAULT_STAGES: { key: string; name: string; kind: StageKind }[] = [
  { key: 'new', name: 'New enquiry', kind: 'open' },
  { key: 'contacted', name: 'Contacted', kind: 'open' },
  { key: 'visit', name: 'Campus visit', kind: 'open' },
  { key: 'application', name: 'Application received', kind: 'open' },
  { key: 'assessment', name: 'Assessment', kind: 'open' },
  { key: 'approved', name: 'Approved', kind: 'approved' },
  { key: 'enrolled', name: 'Enrolled', kind: 'enrolled' },
  { key: 'rejected', name: 'Not offered', kind: 'rejected' },
  { key: 'withdrawn', name: 'Withdrawn', kind: 'withdrawn' },
];

/** The ages a child can plausibly be when a family asks about a place: playgroup to the last year. */
export const CHILD_MIN_AGE = 2;
export const CHILD_MAX_AGE = 20;

const yearsBefore = (day: string, years: number) =>
  `${Number(day.slice(0, 4)) - years}${day.slice(4)}`;

/** Why this cannot be the date of birth of a child enquiring today (ISO dates), or null. */
export function childDobProblem(dob: string, today: string): string | null {
  if (dob > today) return 'cannot be in the future';
  if (dob > yearsBefore(today, CHILD_MIN_AGE) || dob < yearsBefore(today, CHILD_MAX_AGE + 1))
    return `a child applying is between ${CHILD_MIN_AGE} and ${CHILD_MAX_AGE} years old`;
  return null;
}

export const DEFAULT_SOURCES = [
  'Walk-in',
  'Phone call',
  'Website form',
  'Referral',
  'Social media',
  'Event',
  'Other',
];

/** What the public form writes into `source`. Always a member of the default list. */
export const PUBLIC_SOURCE = 'Website form';

export const DOC_TYPES = [
  'b_form',
  'birth_certificate',
  'previous_result',
  'photo',
  'other',
] as const;
export const ACTIVITY_KINDS_MANUAL = ['note', 'call', 'visit', 'whatsapp'] as const;

/** A B-form (child registration certificate) number is 13 digits, usually written 12345-1234567-1. */
export function normBForm(input: string): string | null {
  const d = input.replace(/[\s-]/g, '');
  return /^\d{13}$/.test(d) ? d : null;
}
export const formatBForm = (d: string | null) =>
  d ? `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}` : null;

/** Lower-case words only, so "  Ali   KHAN " and "ali khan" are the same child. */
export const normName = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * A keyed blind index (HMAC-SHA256): equal inputs give equal hashes inside one organization, but
 * the value cannot be recovered and the same number hashes differently in another organization.
 */
export function blindIndex(key: Buffer, institutionId: string, field: string, value: string) {
  return createHmac('sha256', key).update(`${institutionId}:${field}:${value}`).digest('hex');
}

export interface Score {
  subject: string;
  score: number;
  outOf: number;
}

/** Whole-number percent in basis points (8750 = 87.50%); half rounds away from zero. */
export function percentBps(scores: Score[]): number | null {
  const total = scores.reduce((n, s) => n + s.score, 0);
  const max = scores.reduce((n, s) => n + s.outOf, 0);
  return max > 0 ? Math.round((total * 10_000) / max) : null;
}

/** The plain-language status a family sees; staff stages and notes stay inside. */
export function familyStatus(kind: StageKind, hasAssessment: boolean): string {
  switch (kind) {
    case 'approved':
      return 'Approved: the institute will contact you about enrolment';
    case 'enrolled':
      return 'Enrolled';
    case 'rejected':
      return 'Not offered a place this time';
    case 'withdrawn':
      return 'Withdrawn';
    default:
      return hasAssessment ? 'Assessment' : 'Received: under review';
  }
}

const needsQuote = /[",\r\n]/;
/** One CSV cell. Text a person typed never runs as a formula (= + - @ tab CR prefixes). */
export function csvCell(v: unknown): string {
  const s = String(v ?? '').replace(/\r\n?/g, '\n');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return needsQuote.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
export const csv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\n');

/** First sensible login name for a new student: first.last, lower case, letters and digits only. */
export function suggestUsername(childName: string): string {
  const parts = childName
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean);
  const base =
    parts.length > 1 ? `${parts[0]}.${parts[parts.length - 1]}` : (parts[0] ?? 'student');
  return base.length >= 3 ? base.slice(0, 24) : `${base}.kid`;
}
