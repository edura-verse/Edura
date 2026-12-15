import { rateBps } from './rates.js';

/** What the five aggregate functions return for one campus (numbers, never rows). */
export interface CampusFacts {
  institutionId: string;
  institution: string;
  campusId: string | null;
  campus: string;
  students: number;
  pendingStudents: number;
  alumni: number;
  male: number;
  female: number;
  classes: number;
  capacity: number;
  present: number;
  late: number;
  absent: number;
  leave: number;
  attendanceDays: number;
  vouchers: number;
  billedMinor: number;
  collectedMinor: number;
  outstandingMinor: number;
  overdueMinor: number;
  studentsOwing: number;
  staff: number;
  teachers: number;
  staffPresent: number;
  staffLate: number;
  staffAbsent: number;
  staffLeave: number;
  exams: number;
  resultEntries: number;
  marks: number;
  maxMarks: number;
  passed: number;
}

export type MetricType = 'count' | 'money' | 'bps' | 'ratio';

export interface Metric {
  key: string;
  label: string;
  type: MetricType;
  /** Better when higher? (drives the bar colour on the comparison page) */
  higherIsBetter: boolean | null;
  value(f: CampusFacts): number | null;
}

/** Share of marked days a student was there: present and late over present, late and absent (leave is excused). */
const attendance = (p: number, l: number, a: number) => rateBps(p + l, p + l + a);

export const METRICS: Metric[] = [
  {
    key: 'students',
    label: 'Active students',
    type: 'count',
    higherIsBetter: null,
    value: (f) => f.students,
  },
  {
    key: 'seat_use',
    label: 'Seats in use',
    type: 'bps',
    higherIsBetter: null,
    value: (f) => rateBps(f.students, f.capacity),
  },
  { key: 'staff', label: 'Staff', type: 'count', higherIsBetter: null, value: (f) => f.staff },
  {
    key: 'students_per_teacher',
    label: 'Students per teacher',
    type: 'ratio',
    higherIsBetter: false,
    // hundredths: 25.5 students per teacher is 2550
    value: (f) => (f.teachers > 0 ? Math.round((f.students * 100) / f.teachers) : null),
  },
  {
    key: 'student_attendance',
    label: 'Student attendance',
    type: 'bps',
    higherIsBetter: true,
    value: (f) => attendance(f.present, f.late, f.absent),
  },
  {
    key: 'staff_attendance',
    label: 'Staff attendance',
    type: 'bps',
    higherIsBetter: true,
    value: (f) => attendance(f.staffPresent, f.staffLate, f.staffAbsent),
  },
  {
    key: 'fees_billed',
    label: 'Fees billed',
    type: 'money',
    higherIsBetter: null,
    value: (f) => f.billedMinor,
  },
  {
    key: 'fees_collected',
    label: 'Fees collected',
    type: 'money',
    higherIsBetter: true,
    value: (f) => f.collectedMinor,
  },
  {
    key: 'fees_outstanding',
    label: 'Fees outstanding',
    type: 'money',
    higherIsBetter: false,
    value: (f) => f.outstandingMinor,
  },
  {
    key: 'collection_rate',
    label: 'Collected of what was due',
    type: 'bps',
    higherIsBetter: true,
    value: (f) => rateBps(f.collectedMinor, f.collectedMinor + f.outstandingMinor),
  },
  {
    key: 'average_result',
    label: 'Average exam result',
    type: 'bps',
    higherIsBetter: true,
    value: (f) => rateBps(f.marks, f.maxMarks),
  },
  {
    key: 'pass_rate',
    label: 'Exam pass rate',
    type: 'bps',
    higherIsBetter: true,
    value: (f) => rateBps(f.passed, f.resultEntries),
  },
];

export const METRIC_KEYS = METRICS.map((m) => m.key);
export const metricOf = (key: string) => METRICS.find((m) => m.key === key);

/** Adds the facts of several campuses (an institute total, an organization total). */
export function sumFacts(rows: CampusFacts[], into: Partial<CampusFacts> = {}): CampusFacts {
  const out: CampusFacts = {
    institutionId: '',
    institution: '',
    campusId: null,
    campus: '',
    students: 0,
    pendingStudents: 0,
    alumni: 0,
    male: 0,
    female: 0,
    classes: 0,
    capacity: 0,
    present: 0,
    late: 0,
    absent: 0,
    leave: 0,
    attendanceDays: 0,
    vouchers: 0,
    billedMinor: 0,
    collectedMinor: 0,
    outstandingMinor: 0,
    overdueMinor: 0,
    studentsOwing: 0,
    staff: 0,
    teachers: 0,
    staffPresent: 0,
    staffLate: 0,
    staffAbsent: 0,
    staffLeave: 0,
    exams: 0,
    resultEntries: 0,
    marks: 0,
    maxMarks: 0,
    passed: 0,
    ...into,
  };
  const acc = out as unknown as Record<string, number>;
  const numeric = Object.keys(out).filter((k) => typeof acc[k] === 'number');
  for (const r of rows) {
    const src = r as unknown as Record<string, number>;
    for (const k of numeric)
      acc[k] =
        k === 'attendanceDays' ? Math.max(acc[k] ?? 0, src[k] ?? 0) : (acc[k] ?? 0) + (src[k] ?? 0);
  }
  return out;
}
