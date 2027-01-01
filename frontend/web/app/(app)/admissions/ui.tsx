import Link from 'next/link';
import { fmtDate, todayPk } from '../../../lib/format';
import { Pill } from '../ui';

/** One enquiry as the list, board and calendar show it (GET /admissions/enquiries). */
export interface Enquiry {
  id: string;
  ref: string;
  campusId: string;
  campusName: string | null;
  childName: string;
  dateOfBirth: string | null;
  gender: string | null;
  desiredClass: string | null;
  source: string;
  guardianName: string;
  guardianPhone: string | null;
  guardianEmail: string | null;
  stageId: string;
  stageName: string;
  stageKind: 'open' | 'approved' | 'rejected' | 'withdrawn' | 'enrolled';
  ownerUserId: string | null;
  ownerName: string | null;
  nextFollowUpOn: string | null;
  overdue: boolean;
  proposedDecision: 'approve' | 'reject' | null;
  decision: 'approved' | 'rejected' | null;
  studentId: string | null;
  merged: boolean;
  submittedVia: string;
  createdAt: string;
  updatedAt: string;
}

export interface Paged<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Stage {
  id: string;
  key: string;
  name: string;
  kind: Enquiry['stageKind'];
  position: number;
  enquiries?: number;
}

export const bps = (n: number) => `${(n / 100).toFixed(n % 100 === 0 ? 0 : 1)}%`;

export const KIND_TONE = {
  open: undefined,
  approved: 'ok',
  enrolled: 'ok',
  rejected: 'danger',
  withdrawn: 'warn',
} as const;

/** Stage as text plus colour (never colour alone). */
export const StagePill = ({
  e,
}: {
  e: Pick<Enquiry, 'stageName' | 'stageKind' | 'proposedDecision'>;
}) => (
  <span className="row">
    <Pill tone={KIND_TONE[e.stageKind]}>{e.stageName}</Pill>
    {e.proposedDecision && <Pill tone="warn">Waiting for approval</Pill>}
  </span>
);

export const digits = (phone: string) => phone.replace(/[^\d]/g, '');

/** Call and WhatsApp links (tel: / wa.me): no provider account needed. Numbers are stored as +92xxxxxxxxxx. */
export function Contact({ phone }: { phone: string | null }) {
  if (!phone) return <span className="muted">No phone</span>;
  return (
    <span className="row wrap">
      <a href={`tel:+${digits(phone)}`}>{phone}</a>
      <a
        className="btn small secondary"
        href={`https://wa.me/${digits(phone)}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        WhatsApp
      </a>
    </span>
  );
}

export const ChildLink = ({ e }: { e: Pick<Enquiry, 'id' | 'childName' | 'ref'> }) => (
  <Link href={`/admissions/enquiries/${e.id}`}>
    <strong>{e.childName}</strong>
    <br />
    <small className="muted">{e.ref}</small>
  </Link>
);

export const FollowUp = ({ e }: { e: Pick<Enquiry, 'nextFollowUpOn' | 'overdue'> }) =>
  e.nextFollowUpOn ? (
    <span>
      {fmtDate(e.nextFollowUpOn)} {e.overdue && <Pill tone="danger">Overdue</Pill>}
    </span>
  ) : (
    <span className="muted">None set</span>
  );

/** The dates a child's date of birth can be: 2 to 20 years old today (the server checks the same). */
export function childDobRange() {
  const [y = 0, m = 1, d = 1] = todayPk().split('-').map(Number);
  const back = (years: number) =>
    new Date(Date.UTC(y - years, m - 1, d)).toISOString().slice(0, 10);
  return { minDate: back(21), maxDate: back(2) };
}

/** The default next follow-up: tomorrow, or Monday when tomorrow is a Sunday. */
export function nextWorkingDay() {
  const day = new Date(`${todayPk()}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  if (day.getUTCDay() === 0) day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

export const GENDERS = [
  { value: 'female', label: 'Girl' },
  { value: 'male', label: 'Boy' },
  { value: 'other', label: 'Other' },
];

export const DOC_TYPES = [
  { value: 'b_form', label: 'B-form' },
  { value: 'birth_certificate', label: 'Birth certificate' },
  { value: 'previous_result', label: 'Previous result' },
  { value: 'photo', label: 'Photo' },
  { value: 'other', label: 'Other' },
];
