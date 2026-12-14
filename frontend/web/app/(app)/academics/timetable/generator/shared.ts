// os-s7: shapes and wording shared by the timetable generator pages.
export interface VersionRow {
  id: string;
  campusId: string;
  campus: string;
  name: string;
  status: 'draft' | 'submitted' | 'published' | 'archived';
  source: string;
  generationStatus: 'none' | 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  stage: string | null;
  error: string | null;
  outcome: 'complete' | 'partial' | null;
  quality: number | null;
  createdBy: string | null;
  createdAt: string;
  publishedAt: string | null;
  lessons: number;
  unplaced: number;
}

export interface Period {
  id: string;
  campusId?: string | null;
  periodNo: number;
  name: string;
  startsAt: string;
  endsAt: string;
  isBreak: boolean;
}

export interface Unplaced {
  classId: string;
  subjectId: string;
  count: number;
  code: string;
  reason: string;
}
export interface Issue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface VersionDetail extends Omit<VersionRow, 'unplaced'> {
  params: { classIds?: string[]; timeBudgetSec?: number };
  breakdown: {
    penalty?: number;
    teacherGaps?: number;
    subjectRepeats?: number;
    notPreferred?: number;
    consecutive?: number;
    dailyBalance?: number;
  } | null;
  issues: Issue[];
  unplaced: Unplaced[];
  stats: Record<string, number> | null;
  submittedBy: string | null;
  submittedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  approvalRequestId: string | null;
  periods: Period[];
  days: number[];
}

/** What a person reads for a version's state. */
export function stateOf(v: Pick<VersionRow, 'status' | 'generationStatus' | 'progress'>): {
  label: string;
  tone?: 'ok' | 'warn' | 'danger';
} {
  if (v.generationStatus === 'queued') return { label: 'Waiting to start', tone: 'warn' };
  if (v.generationStatus === 'running') return { label: `Making it, ${v.progress}%`, tone: 'warn' };
  if (v.generationStatus === 'failed') return { label: 'Failed', tone: 'danger' };
  if (v.status === 'published') return { label: 'Published (live)', tone: 'ok' };
  if (v.status === 'submitted') return { label: 'Waiting for approval', tone: 'warn' };
  if (v.status === 'archived') return { label: 'Replaced' };
  return { label: 'Draft' };
}

export const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** "2026-12-14T10:00:00+00" or "2026-12-14 10:00:00+00" -> "2026-12-14". */
export const dateOf = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '');
