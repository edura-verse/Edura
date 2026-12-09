// What an AI app may receive from each MCP tool (Edura MCP privacy, 2026-12-02). Every tool has a
// policy here; the server applies it to the route's answer before anything is sent, and a tool
// without a policy answers nothing (fail closed). The AI app cannot choose or change the level.
//
// Levels:
//   totals - counts, sums and averages only; no individual people.
//   coded  - individual rows, with every person replaced by a code (P-XXXXXXXXXX); numbers exact.
//   panel  - the records stay in Edura; the AI app gets a summary and the screen link.

import { createHmac } from 'node:crypto';

export type Privacy = 'totals' | 'coded' | 'panel';

/** How one JSON value is passed on. A field not named in an object's shape is withheld. */
export type Field =
  | 'keep' // passed on as is (numbers, dates, labels, lists of labels)
  | 'drop' // known personal or free text: removed
  | 'id' // a person's user id: replaced by their code
  | 'name' // a person's name with no id beside it: replaced by a code of the name
  | { nameOf: string } // a person's name: replaced by the code of the sibling id field
  | { obj: Record<string, Field> }
  | { list: Field; order?: string[] } // order: re-sort rows (then by code) so name order is not leaked
  | { record: Field } // object with data-driven keys (subject ids)
  | { summary: (v: unknown) => unknown }; // replaced by a computed summary of the full value

export interface Policy {
  level: Privacy;
  shape: Field;
  /** Totals over the full list, worked out before any row cap. Default: rows, *Minor sums, status counts. */
  totals?: (rows: Record<string, unknown>[]) => unknown;
}

/** Turns a person's id or name into their code. */
export type Coder = (kind: 'id' | 'name', value: string) => string;

export const CODE = /^P-[0-9A-F]{10}$/;

/** Codes are per connection, institute and UTC day: stable for one analysis, unusable elsewhere. */
export interface CodeScope {
  connection: string;
  institutionId: string;
  day: string;
}
export function coder(secret: string, s: CodeScope): Coder {
  const key = createHmac('sha256', secret).update('edura-mcp-pseudonym-v1').digest();
  return (kind, value) =>
    `P-${createHmac('sha256', key)
      .update(`${s.connection}|${s.institutionId}|${s.day}|${kind}|${value}`)
      .digest('hex')
      .slice(0, 10)
      .toUpperCase()}`;
}
export const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);

const NO_CODES: Coder = () => {
  throw new Error('this endpoint has no person codes');
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Compares for re-sorting: nulls last, false before true, numbers and strings in order. */
function cmp(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a) < String(b) ? -1 : 1;
}

/** The first coded value in a row (its person), for ordering. */
function personOf(spec: Record<string, Field>, row: Record<string, unknown>): string {
  for (const [k, f] of Object.entries(spec))
    if ((f === 'id' || f === 'name' || (isObj(f) && 'nameOf' in f)) && typeof row[k] === 'string')
      return row[k] as string;
  return '';
}

function apply(f: Field, v: unknown, code: Coder, path: string, withheld: Set<string>): unknown {
  if (f === 'drop') return undefined;
  if (v === null || v === undefined) return v; // missing stays missing; never becomes 0
  if (f === 'keep') return v;
  if (f === 'id' || f === 'name') return typeof v === 'string' ? code(f, v) : undefined;
  if ('summary' in f) return f.summary(v);
  if ('list' in f) {
    if (!Array.isArray(v)) return withhold(path, withheld);
    const out = v.map((x) => apply(f.list, x, code, `${path}[]`, withheld));
    const item = f.list;
    if (f.order && isObj(item) && 'obj' in item) {
      const keys = f.order;
      (out as Record<string, unknown>[]).sort((a, b) => {
        for (const k of keys) {
          const d = k.startsWith('-') ? cmp(b[k.slice(1)], a[k.slice(1)]) : cmp(a[k], b[k]);
          if (d) return d;
        }
        return cmp(personOf(item.obj, a), personOf(item.obj, b));
      });
    }
    return out;
  }
  if ('record' in f) {
    if (!isObj(v)) return withhold(path, withheld);
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, apply(f.record, x, code, `${path}.*`, withheld)]),
    );
  }
  if ('nameOf' in f) return typeof v === 'string' ? code('name', v) : undefined;
  if (!isObj(v)) return withhold(path, withheld);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    const spec = f.obj[k];
    if (!spec) {
      withheld.add(`${path}.${k}`.replace(/^\./, ''));
      continue;
    }
    // A name sits beside its person's id: both become that id's code, so tools agree.
    const r =
      isObj(spec) && 'nameOf' in spec && typeof v[spec.nameOf] === 'string'
        ? code('id', v[spec.nameOf] as string)
        : apply(spec, x, code, `${path}.${k}`, withheld);
    if (r !== undefined) out[k] = r;
  }
  return out;
}
function withhold(path: string, withheld: Set<string>) {
  withheld.add(path || '(answer)');
  return undefined;
}

/** Rows, exact sums of every *Minor field and counts per status, over the whole list. */
export function defaultTotals(rows: Record<string, unknown>[]) {
  const sums: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  for (const r of rows) {
    for (const [k, x] of Object.entries(r))
      if (k.endsWith('Minor') && typeof x === 'number') sums[k] = (sums[k] ?? 0) + x;
    if (typeof r.status === 'string') byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  }
  return {
    rows: rows.length,
    ...(Object.keys(sums).length ? { sums } : {}),
    ...(Object.keys(byStatus).length ? { byStatus } : {}),
  };
}

const ABOUT: Record<Privacy, string> = {
  totals: 'Totals only: no individual people are included.',
  coded:
    'People appear as codes: P- and 10 letters or digits. One code is one person in every answer from this connection today; real names stay in Edura. Never guess who a code is. Numbers are exact.',
  panel:
    'Individual records stay in Edura and are not sent to AI apps; this is a summary of them. To see the records, open the Edura screen.',
};
const MONEY = 'Money is in paisa (100 paisa = PKR 1): every field ending in Minor';

export interface Protected {
  privacy: Privacy;
  about: string;
  filters?: Record<string, unknown>;
  units?: string;
  data: unknown;
  totals?: unknown;
  withheld?: string[];
}

/** Applies a tool's policy. Throws (and so answers nothing) when there is no policy. */
export function protect(
  policy: Policy | undefined,
  data: unknown,
  code: Coder = NO_CODES,
  filters?: Record<string, unknown>,
): Protected {
  if (!policy || !ABOUT[policy.level]) throw new Error('MCP tool without a privacy policy');
  const withheld = new Set<string>();
  const out = apply(policy.shape, data, code, '', withheld);
  const json = JSON.stringify(out ?? null);
  const units = /Minor"|"collected"/.test(json)
    ? `${MONEY}${json.includes('"collected"') ? ', and monthly "collected"' : ''}.`
    : undefined;
  return {
    privacy: policy.level,
    about: ABOUT[policy.level],
    ...(filters && Object.keys(filters).length ? { filters } : {}),
    ...(units ? { units } : {}),
    data: out ?? null,
    ...(Array.isArray(out) && policy.level !== 'panel'
      ? { totals: (policy.totals ?? defaultTotals)(out as Record<string, unknown>[]) }
      : {}),
    ...(withheld.size ? { withheld: [...withheld] } : {}),
  };
}

export const MAX_ROWS = 200;
export const MAX_CHARS = 100_000;

/**
 * The text sent to the AI app. A long list is cut to whole rows with "shown: N of M" (totals stay
 * over all M); anything else too long is cut with a note.
 */
export function render(p: Protected): string {
  if (Array.isArray(p.data)) {
    const all = p.data;
    let n = Math.min(all.length, MAX_ROWS);
    for (;;) {
      const s = JSON.stringify(
        n < all.length
          ? {
              ...p,
              data: all.slice(0, n),
              shown: `${n} of ${all.length} rows. Totals cover all ${all.length}. Ask a narrower question to see the others.`,
            }
          : p,
      );
      if (s.length <= MAX_CHARS || n <= 1) return s;
      n = Math.floor(n / 2);
    }
  }
  const s = JSON.stringify(p);
  return s.length > MAX_CHARS
    ? `${s.slice(0, MAX_CHARS)}\n(Cut short: too long. Ask a narrower question.)`
    : s;
}

/** Every distinct code in an answer, for the "see names in Edura" link. */
export const codesIn = (s: string) => [...new Set(s.match(/P-[0-9A-F]{10}/g) ?? [])];

// ---- Policies -------------------------------------------------------------------------------

const K = 'keep' as const;
const X = 'drop' as const;
const ID = 'id' as const;
const NAME = 'name' as const;
const nameOf = (id: string): Field => ({ nameOf: id });
const obj = (o: Record<string, Field>): Field => ({ obj: o });
const keep = (...keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, K])) as Record<string, Field>;
const list = (item: Field, order?: string[]): Field => ({
  list: item,
  ...(order ? { order } : {}),
});
const count: Field = { summary: (v) => (Array.isArray(v) ? v.length : null) };

/** Counts per value of each key (missing values counted as "(none)"). */
export function countBy(
  rows: unknown,
  keys: Record<string, (r: Record<string, unknown>) => unknown>,
) {
  const rs = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  const out: Record<string, unknown> = { total: rs.length };
  for (const [label, get] of Object.entries(keys)) {
    const m: Record<string, number> = {};
    for (const r of rs) {
      const vs = get(r);
      for (const v of Array.isArray(vs) ? vs : [vs]) {
        const key = v === null || v === undefined || v === '' ? '(none)' : String(v);
        m[key] = (m[key] ?? 0) + 1;
      }
    }
    out[label] = m;
  }
  return out;
}
const summary = (keys: Record<string, (r: Record<string, unknown>) => unknown>): Field => ({
  summary: (v) => countBy(v, keys),
});
const by = (k: string) => (r: Record<string, unknown>) => r[k];

const EXAM = obj(keep('id', 'name', 'type', 'status', 'className', 'sessionName'));
const SUBJECTS = list(obj(keep('id', 'name', 'maxMarks', 'passMarks')));
const RESULT = obj({
  userId: ID,
  name: nameOf('userId'),
  rollNo: X,
  marks: { record: obj(keep('marks', 'absent')) },
  ...keep('total', 'max', 'percent', 'grade', 'position', 'passed'),
});
const CARD = {
  school: obj({ name: K, address: X, phone: X }),
  exam: EXAM,
  subjects: SUBJECTS,
  result: RESULT,
  classSize: K,
  attendance: obj(keep('present', 'total', 'percent')),
  remarks: X,
  skills: list(obj({ ...keep('name', 'rating', 'maxRating'), comment: X })),
};
const VOUCHER = obj({
  ...keep(
    'id',
    'title',
    'amountMinor',
    'grossMinor',
    'adjustmentsMinor',
    'paidMinor',
    'balanceMinor',
    'dueOn',
    'status',
  ),
  studentUserId: ID,
  studentName: nameOf('studentUserId'),
});
const COUNTS = keep('present', 'absent', 'late', 'leave');

const coded = (shape: Field, totals?: Policy['totals']): Policy => ({
  level: 'coded',
  shape,
  ...(totals ? { totals } : {}),
});

/** School endpoint: one policy per tool (built-ins and every allowlisted route). */
export const POLICIES: Record<string, Policy> = {
  // Built-ins (Edura's own answers; whoami no longer carries the person's name).
  whoami: coded(
    obj(
      keep('roles', 'school', 'level', 'plan', 'featuresIncluded', 'featuresNotIncluded', 'note'),
    ),
  ),
  search_guide: coded(list(obj(keep('id', 'title')))),
  read_guide: coded(K),
  list_my_schools: coded(list(obj(keep('code', 'name', 'current')))),

  // Everyone: own records (parents: their children's).
  my_dashboard: {
    level: 'totals',
    shape: obj({
      institution: obj(keep('name')),
      ...keep('session', 'term', 'today'),
      onboarding: obj({
        steps: list(obj(keep('key', 'label', 'hint', 'icon', 'href', 'done'))),
        ...keep('completed', 'total', 'percent'),
      }),
      stats: obj({
        ...keep(
          'activeStudents',
          'pendingStudents',
          'classes',
          'staff',
          'feeCollectedThisMonthMinor',
          'outstandingMinor',
        ),
        attendanceToday: obj(keep('marked', 'present', 'percent')),
      }),
      studentsByClass: list(obj(keep('id', 'name', 'count', 'markedToday'))),
      attendanceTrend: list(obj(keep('date', 'marked', 'present', 'percent'))),
      feesByMonth: list(obj(keep('month', 'collectedMinor'))),
      feeStatus: list(obj(keep('status', 'vouchers', 'balanceMinor'))),
      gender: list(obj(keep('gender', 'count'))),
      recentPayments: X,
      recentStudents: X,
    }),
  },
  my_timetable: coded(
    list(
      obj({
        studentUserId: ID,
        studentName: nameOf('studentUserId'),
        entries: list(
          obj({
            ...keep(
              'classId',
              'className',
              'day',
              'periodId',
              'subjectId',
              'subject',
              'roomId',
              'room',
            ),
            teacherUserId: ID,
            teacher: nameOf('teacherUserId'),
          }),
        ),
      }),
    ),
  ),
  my_attendance: coded(
    list(
      obj({
        studentUserId: ID,
        name: nameOf('studentUserId'),
        ...keep('courseId', 'course', 'total', 'percent'),
        ...COUNTS,
      }),
    ),
  ),
  my_class_attendance: coded(
    list(obj({ studentUserId: ID, studentName: nameOf('studentUserId'), ...COUNTS, percent: K })),
  ),
  my_results: coded(
    list(
      obj({
        studentUserId: ID,
        studentName: nameOf('studentUserId'),
        ...keep('id', 'title', 'kind', 'course', 'totalMarks', 'marks', 'percent'),
        remarks: X,
      }),
    ),
  ),
  my_exam_results: coded(list(obj({ studentUserId: ID, ...CARD }))),
  my_fees: coded(list(VOUCHER)),
  my_courses: coded(
    list(
      obj({
        studentUserId: ID,
        studentName: nameOf('studentUserId'),
        ...keep('id', 'name', 'code'),
        teacherName: NAME,
      }),
    ),
  ),
  my_children: coded(list(obj({ userId: ID, name: nameOf('userId') }))),
  my_homework: coded(
    list(
      obj({
        ...keep(
          'id',
          'title',
          'instructions',
          'dueOn',
          'subject',
          'className',
          'submitted',
          'isLate',
          'marks',
          'maxMarks',
          'status',
        ),
        studentUserId: ID,
        studentName: nameOf('studentUserId'),
        feedback: X,
        attachmentRef: X,
      }),
    ),
  ),
  my_quizzes: coded(
    list(
      obj(
        keep(
          'id',
          'title',
          'course',
          'status',
          'opensAt',
          'closesAt',
          'durationMinutes',
          'maxAttempts',
          'attemptsUsed',
          'openAttemptId',
          'lastAttemptId',
          'published',
          'totalMarks',
          'score',
        ),
      ),
    ),
  ),
  my_learning: coded(
    obj({
      student: obj({ id: ID, name: nameOf('id') }),
      points: obj(keep('total', 'thisWeek')),
      streak: obj(keep('days')),
      today: obj(keep('done', 'goal')),
      badges: obj({
        earned: list(obj(keep('name', 'description', 'awardedAt'))),
        next: list(obj(keep('name', 'description', 'current', 'threshold'))),
      }),
      trophies: obj(keep('platinum', 'gold', 'silver', 'bronze')),
      skills: list(obj(keep('skill', 'answered', 'skipped', 'accuracy', 'status'))),
      courses: list(obj(keep('id', 'name', 'total', 'done', 'percent'))),
      recommended: list(obj(keep('id', 'title', 'course', 'skill'))),
      revisionsDue: K,
    }),
  ),
  // Free text about other people (message snippets, names, teacher notes): summary only.
  notifications: {
    level: 'panel',
    shape: summary({ byKind: by('kind'), byRead: (r) => (r.read ? 'read' : 'unread') }),
  },
  calendar: coded(
    list(
      obj(
        keep('id', 'title', 'category', 'startsOn', 'endsOn', 'description', 'audience', 'status'),
      ),
    ),
  ),
  message_threads: {
    level: 'panel',
    shape: {
      summary: (v) => {
        const rs = Array.isArray(v) ? (v as { unread?: number }[]) : [];
        return {
          threads: rs.length,
          threadsWithUnread: rs.filter((r) => (r.unread ?? 0) > 0).length,
          unreadMessages: rs.reduce((n, r) => n + (r.unread ?? 0), 0),
        };
      },
    },
  },

  // Staff.
  list_students: {
    level: 'panel',
    shape: summary({
      byStatus: by('status'),
      byClass: (r) =>
        r.className ? `${r.className}${r.sectionName ? ` · ${r.sectionName}` : ''}` : null,
      byGender: by('gender'),
      byCampus: by('campusId'),
    }),
  },
  list_staff: {
    level: 'panel',
    shape: summary({
      byStatus: by('status'),
      byRole: by('role'),
      byDesignation: by('designation'),
      byDepartment: by('department'),
      teachers: (r) => (r.isTeacher ? 'teacher' : 'not a teacher'),
      bySubject: (r) =>
        Array.isArray(r.subjects) ? r.subjects.map((s) => (s as { name?: string }).name) : [],
    }),
  },
  class_detail: coded(
    obj({
      ...keep(
        'id',
        'name',
        'level',
        'sessionId',
        'sessionName',
        'isCurrentYear',
        'sectionName',
        'capacity',
      ),
      classTeacherUserId: ID,
      classTeacherName: nameOf('classTeacherUserId'),
      students: list(
        obj({
          userId: ID,
          name: nameOf('userId'),
          rollNo: X,
          username: X,
          ...keep('status', 'archived', 'attendancePercent', 'averagePercent'),
        }),
        ['archived'],
      ),
      subjects: list(
        obj({
          ...keep('subjectId', 'name', 'code'),
          teacherUserId: ID,
          teacherName: nameOf('teacherUserId'),
        }),
      ),
    }),
  ),
  attendance_summary: coded(
    obj({
      course: obj(keep('id', 'name')),
      students: list(
        obj({
          studentUserId: ID,
          name: nameOf('studentUserId'),
          ...keep('courseId', 'course', 'total', 'percent'),
          ...COUNTS,
        }),
        [],
      ),
    }),
  ),
  class_attendance_report: coded(
    list(obj({ studentUserId: ID, name: nameOf('studentUserId'), ...COUNTS, percent: K }), []),
  ),
  staff_attendance: coded(
    list(
      obj({
        userId: ID,
        name: nameOf('userId'),
        ...COUNTS,
        hours: K,
        minutesLate: K,
        notCheckedIn: K,
      }),
      [],
    ),
  ),
  exams: coded(
    list(
      obj(keep('id', 'name', 'type', 'status', 'classId', 'className', 'sessionName', 'papers')),
    ),
  ),
  gradebook: coded(
    obj({
      exams: list(obj(keep('id', 'name', 'status'))),
      rows: list(
        obj({
          userId: ID,
          name: nameOf('userId'),
          cells: list(obj(keep('examId', 'total', 'max', 'percent', 'grade'))),
        }),
        [],
      ),
    }),
  ),
  broadsheet: coded(obj({ exam: EXAM, subjects: SUBJECTS, rows: list(RESULT, ['position']) })),
  report_card: coded(obj(CARD)),
  courses: coded(
    list(
      obj({
        ...keep('id', 'name', 'code', 'classId', 'className', 'students', 'campusId'),
        teacherUserId: ID,
        teacherName: nameOf('teacherUserId'),
      }),
    ),
  ),
  fee_vouchers: coded(list(VOUCHER, ['-dueOn'])),
  finance_overview: {
    level: 'totals',
    shape: obj({
      ...keep(
        'generatedMinor',
        'adjustmentsMinor',
        'dueMinor',
        'collectedMinor',
        'outstandingMinor',
        'overdueMinor',
        'vouchers',
        'netPositionMinor',
      ),
      monthly: list(obj(keep('month', 'collected'))),
      ledger: obj({
        ...keep('incomeMinor', 'expenseMinor'),
        byCategory: list(obj(keep('kind', 'category', 'totalMinor'))),
      }),
    }),
  },
  finance_ledger: coded(
    list(
      obj({
        ...keep('id', 'kind', 'category', 'amountMinor', 'onDate', 'voided'),
        reference: X,
        note: X,
        attachmentRef: X,
        recordedBy: NAME,
        voidReason: X,
      }),
    ),
    (rows) => {
      const live = rows.filter((r) => !r.voided);
      const sum = (kind: string) =>
        live.filter((r) => r.kind === kind).reduce((n, r) => n + Number(r.amountMinor ?? 0), 0);
      return {
        rows: rows.length,
        voided: rows.length - live.length,
        incomeMinor: sum('income'),
        expenseMinor: sum('expense'),
        note: 'Income and expense totals leave out voided entries.',
      };
    },
  ),
  library_loans: coded(
    list(
      obj({
        ...keep('id', 'title', 'issuedOn', 'dueOn', 'returnedOn', 'fineMinor', 'overdue'),
        borrowerUserId: ID,
        borrower: nameOf('borrowerUserId'),
      }),
    ),
  ),
  // Descriptions of what happened to a named child: summary only.
  incidents: {
    level: 'panel',
    shape: summary({
      byCategory: by('category'),
      bySeverity: by('severity'),
      byStatus: by('status'),
    }),
  },
  requisitions: coded(
    list(
      obj({
        ...keep('id', 'title', 'category', 'quantity', 'estimatedCostMinor', 'status', 'updatedAt'),
        requesterUserId: ID,
        requester: nameOf('requesterUserId'),
        reviewer: NAME,
        rejectionReason: X,
      }),
    ),
  ),
  members: {
    level: 'panel',
    shape: summary({
      byStatus: by('status'),
      byRole: (r) =>
        Array.isArray(r.roles) ? r.roles.map((x) => (x as { name?: string }).name) : [],
    }),
  },
  campuses: {
    level: 'totals',
    shape: list(
      obj({
        ...keep('id', 'name', 'code', 'address', 'status', 'students', 'staff'),
        administrators: count,
      }),
    ),
  },
  organization: {
    level: 'totals',
    shape: obj({
      ...keep('id', 'name', 'canAddInstitutes'),
      institutes: list(
        obj({
          ...keep(
            'id',
            'name',
            'slug',
            'type',
            'status',
            'current',
            'campuses',
            'students',
            'teachers',
          ),
          admins: count,
          // Where families pay: bank account numbers never leave for an AI app.
          paymentDetailId: X,
          campusPayments: X,
        }),
      ),
      superAdmins: count,
      paymentDetails: count,
    }),
  },
  alumni: {
    level: 'totals',
    shape: summary({
      byYear: by('year'),
      byYearAndClass: (r) => `${r.year ?? '(none)'} · ${r.lastClass ?? '(none)'}`,
    }),
  },
  learning_analytics: {
    level: 'totals',
    shape: obj({
      totals: obj(keep('courses', 'enrollments', 'activeThisWeek', 'averageResult')),
      courses: list(
        obj({
          ...keep(
            'id',
            'name',
            'campusId',
            'enrolled',
            'activeThisWeek',
            'lessonCompletion',
            'averageResult',
          ),
          teacher: X,
        }),
      ),
    }),
  },
};

const QUOTE = {
  ...keep(
    'id',
    'number',
    'label',
    'status',
    'campusId',
    'campus',
    'createdAt',
    'pricedOn',
    'students',
    'perStudentMinor',
    'totalMinor',
    'returnedReason',
    'decidedAt',
    'institutionId',
    'institution',
    'schoolCode',
  ),
  createdBy: X,
  returnedBy: X,
  paymentReference: X,
};

/** Portal endpoint (Edura staff, all schools): no codes; school people are dropped or counted. */
export const PORTAL_POLICIES: Record<string, Policy> = {
  quotes: coded(list(obj(QUOTE))),
  quote: coded(
    obj({ ...QUOTE, lines: summary({ byClass: by('className'), byStatus: by('status') }) }),
  ),
  plan_requests: coded(
    list(
      obj({
        ...keep('institutionId', 'institution', 'schoolCode', 'from', 'to', 'toKey', 'requestedAt'),
        headcount: obj(keep('students', 'teachers')),
      }),
    ),
  ),
  ai_usage: coded(
    list(
      obj(
        keep(
          'day',
          'feature',
          'model',
          'requests',
          'cacheHits',
          'errors',
          'blocked',
          'inputTokens',
          'outputTokens',
          'costUsd',
        ),
      ),
    ),
  ),
  settings: coded(
    obj({
      ...keep('paymentContact', 'paymentInstructions', 'updatedAt'),
      paymentQr: X,
      updatedBy: X,
    }),
  ),
};
