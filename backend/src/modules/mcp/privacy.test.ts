import { describe, expect, it } from 'vitest';
import { ROUTE_TOOLS } from './allowlist.js';
import { TOOL_NAMES as PORTAL_TOOL_NAMES } from './portal-tools.js';
import {
  CODE,
  coder,
  countBy,
  MAX_ROWS,
  POLICIES,
  PORTAL_POLICIES,
  protect,
  render,
} from './privacy.js';
import { BUILT_IN_NAMES } from './school-tools.js';

const SECRET = 'test-secret';
const scope = { connection: 'conn-1', institutionId: 'inst-1', day: '2026-12-02' };
const code = coder(SECRET, scope);

// Representative broadsheet, as the route returns it (sorted by position, then name).
const ALI = '0193a000-0000-7000-8000-000000000001';
const BINA = '0193a000-0000-7000-8000-000000000002';
const CHAND = '0193a000-0000-7000-8000-000000000003';
const DANI = '0193a000-0000-7000-8000-000000000004';
const row = (userId: string, name: string, total: number, position: number, rollNo: string) => ({
  userId,
  name,
  rollNo,
  marks: { 'subj-maths': { marks: total, absent: false } },
  total,
  max: 100,
  percent: total,
  grade: 'A',
  position,
  passed: true,
});
const broadsheet = {
  exam: {
    id: 'e1',
    name: 'Mid-term',
    type: 'term',
    status: 'published',
    className: 'Grade 5',
    sessionName: '2026',
  },
  subjects: [{ id: 'subj-maths', name: 'Mathematics', maxMarks: 100, passMarks: 33 }],
  rows: [
    row(ALI, 'Ali Raza', 90, 1, '1'),
    row(BINA, 'Bina Khan', 85, 2, '2'),
    row(DANI, 'Dani Shah', 85, 2, '4'),
    row(CHAND, 'Chand Ahmed', 70, 4, '3'),
  ],
};
const PII = ['Ali Raza', 'Bina Khan', 'Chand Ahmed', 'Dani Shah', ALI, BINA, CHAND, DANI];
const leaks = (s: string) => PII.filter((p) => s.includes(p));

describe('every tool has a privacy level', () => {
  it('route tools, built-ins and portal tools', () => {
    for (const n of [...ROUTE_TOOLS.map((t) => t.name), ...BUILT_IN_NAMES])
      expect(POLICIES[n]?.level, n).toMatch(/^(totals|coded|panel)$/);
    for (const n of PORTAL_TOOL_NAMES)
      expect(PORTAL_POLICIES[n]?.level, n).toMatch(/^(totals|coded|panel)$/);
    expect(Object.keys(POLICIES).sort()).toEqual(
      [...ROUTE_TOOLS.map((t) => t.name), ...BUILT_IN_NAMES].sort(),
    );
  });

  it('fails closed without a policy', () => {
    expect(() => protect(undefined, [{ name: 'Ali Raza' }], code)).toThrow(/privacy policy/);
    expect(() => protect({ level: 'open' as never, shape: 'keep' }, 1, code)).toThrow();
  });
});

describe('coded', () => {
  const out = protect(POLICIES.broadsheet, broadsheet, code);
  const text = render(out);
  const rows = (out.data as { rows: Record<string, unknown>[] }).rows;

  it('sends no names, ids or roll numbers', () => {
    expect(leaks(text)).toEqual([]);
    expect(text).not.toContain('rollNo');
    for (const r of rows) {
      expect(r.name).toMatch(CODE);
      expect(r.userId).toBe(r.name); // a name and its id carry the same code
    }
  });

  it('keeps every number exact and the tie visible', () => {
    expect(rows.map((r) => [r.total, r.position])).toEqual([
      [90, 1],
      [85, 2],
      [85, 2],
      [70, 4],
    ]);
    expect(
      rows.map((r) => (r.marks as Record<string, { marks: number }>)['subj-maths']?.marks),
    ).toEqual([90, 85, 85, 70]);
  });

  it('orders tied rows by code, not by name', () => {
    const tied = rows.filter((r) => r.position === 2).map((r) => r.name as string);
    expect(tied).toEqual([...tied].sort());
  });

  it('the decline example: the same person keeps one code across answers', () => {
    const before = protect(
      POLICIES.class_attendance_report,
      [
        {
          studentUserId: ALI,
          name: 'Ali Raza',
          present: 90,
          absent: 10,
          late: 0,
          leave: 0,
          percent: 90,
        },
      ],
      code,
    );
    const ali = (before.data as { name: string }[])[0]?.name;
    expect(ali).toBe(rows[0]?.name);
  });

  it('codes differ per connection, institute and day, and are not reversible', () => {
    const a = code('id', ALI);
    expect(coder(SECRET, { ...scope, connection: 'conn-2' })('id', ALI)).not.toBe(a);
    expect(coder(SECRET, { ...scope, institutionId: 'inst-2' })('id', ALI)).not.toBe(a);
    expect(coder(SECRET, { ...scope, day: '2026-12-03' })('id', ALI)).not.toBe(a);
    expect(coder('other-secret', scope)('id', ALI)).not.toBe(a);
    expect(code('id', ALI)).toBe(a);
    expect(a).toMatch(CODE);
  });

  it('keeps null apart from 0 and from a missing record', () => {
    const out2 = protect(
      POLICIES.gradebook,
      {
        exams: [{ id: 'e1', name: 'T1', status: 'published' }],
        rows: [
          { userId: ALI, name: 'Ali Raza', cells: [null] },
          {
            userId: BINA,
            name: 'Bina Khan',
            cells: [{ examId: 'e1', total: 0, max: 50, percent: 0, grade: 'F' }],
          },
        ],
      },
      code,
    );
    const cells = (out2.data as { rows: { cells: unknown[] }[] }).rows.map((r) => r.cells[0]);
    expect(cells).toContainEqual(null);
    expect(cells).toContainEqual({ examId: 'e1', total: 0, max: 50, percent: 0, grade: 'F' });
    const att = protect(
      POLICIES.class_attendance_report,
      [
        {
          studentUserId: ALI,
          name: 'Ali Raza',
          present: 0,
          absent: 0,
          late: 0,
          leave: 0,
          percent: null,
        },
      ],
      code,
    );
    expect((att.data as { percent: unknown }[])[0]?.percent).toBeNull();
  });

  it('withholds fields nobody declared, and says so', () => {
    const r = protect(
      POLICIES.my_children,
      [{ userId: ALI, name: 'Ali Raza', cnic: '35202-1234567-1' }],
      code,
    );
    expect(JSON.stringify(r.data)).not.toContain('35202');
    expect(r.withheld).toEqual(['[].cnic']);
  });

  it('drops free text and contact details', () => {
    const card = protect(
      POLICIES.report_card,
      {
        school: { name: 'Alpha School', address: '1 Mall Road', phone: '042-111' },
        exam: broadsheet.exam,
        subjects: broadsheet.subjects,
        result: broadsheet.rows[0],
        classSize: 4,
        attendance: { present: 90, total: 100, percent: 90 },
        remarks: [{ category: 'conduct', remark: 'Ali was rude to Bina', author: 'Mr Teacher' }],
        skills: [{ name: 'Reading', rating: 4, maxRating: 5, comment: 'Ali reads well' }],
      },
      code,
    );
    const s = JSON.stringify(card);
    for (const x of ['1 Mall Road', '042-111', 'rude', 'Mr Teacher', 'reads well', 'Ali'])
      expect(s, x).not.toContain(x);
    expect(card.withheld).toBeUndefined();
    expect(s).toContain('"classSize":4');
  });
});

describe('totals and panel', () => {
  it('dashboard keeps totals, drops the lists of named people', () => {
    const r = protect(
      POLICIES.my_dashboard,
      {
        stats: { activeStudents: 3, feeCollectedThisMonthMinor: 1234567, outstandingMinor: 5 },
        recentPayments: [
          { id: 'p', student: 'Ali Raza', amountMinor: 500, receivedOn: 'x', method: 'cash' },
        ],
        recentStudents: [{ userId: ALI, name: 'Ali Raza', addedAt: 'x', className: 'G5' }],
      },
      code,
    );
    expect(leaks(JSON.stringify(r))).toEqual([]);
    expect(r).toMatchObject({
      privacy: 'totals',
      data: { stats: { feeCollectedThisMonthMinor: 1234567 } },
    });
    expect(r.units).toMatch(/paisa/);
  });

  it('students list sends counts only', () => {
    const students = [
      {
        userId: ALI,
        name: 'Ali Raza',
        phone: '0300',
        className: 'Grade 5',
        sectionName: 'A',
        status: 'active',
        gender: 'male',
      },
      {
        userId: BINA,
        name: 'Bina Khan',
        phone: '0301',
        className: 'Grade 5',
        sectionName: 'A',
        status: 'active',
        gender: 'female',
      },
      {
        userId: CHAND,
        name: 'Chand Ahmed',
        phone: '0302',
        className: null,
        sectionName: null,
        status: 'pending',
        gender: null,
      },
    ];
    const r = protect(POLICIES.list_students, students, code);
    const s = render(r);
    expect(leaks(s)).toEqual([]);
    expect(s).not.toContain('0300');
    expect(r.privacy).toBe('panel');
    expect(r.data).toMatchObject({
      total: 3,
      byClass: { 'Grade 5 · A': 2, '(none)': 1 },
      byStatus: { active: 2, pending: 1 },
    });
  });

  it('notifications, messages and incidents never send their text', () => {
    const n = render(
      protect(
        POLICIES.notifications,
        [
          {
            id: '1',
            kind: 'message',
            title: 'New message from Ali Raza',
            body: 'secret',
            read: false,
            at: 'x',
          },
        ],
        code,
      ),
    );
    const m = render(
      protect(
        POLICIES.message_threads,
        [{ id: 't', with: { id: ALI, name: 'Ali Raza' }, last: 'secret', lastAt: 'x', unread: 2 }],
        code,
      ),
    );
    const i = render(
      protect(
        POLICIES.incidents,
        [
          {
            id: 'i',
            category: 'bullying',
            severity: 'high',
            status: 'open',
            description: 'secret',
            subject: 'Ali Raza',
            reporter: 'Bina Khan',
          },
        ],
        code,
      ),
    );
    for (const s of [n, m, i]) {
      expect(leaks(s)).toEqual([]);
      expect(s).not.toContain('secret');
    }
    expect(JSON.parse(m).data).toEqual({ threads: 1, threadsWithUnread: 1, unreadMessages: 2 });
  });

  it('countBy counts every row, including list values and missing ones', () => {
    expect(countBy([{ r: ['a', 'b'] }, { r: ['a'] }, {}], { byR: (x) => x.r })).toEqual({
      total: 3,
      byR: { a: 2, b: 1, '(none)': 1 },
    });
  });
});

describe('large answers', () => {
  const vouchers = Array.from({ length: 1000 }, (_, i) => ({
    id: `v${i}`,
    title: 'Tuition',
    amountMinor: 123_45 + i,
    grossMinor: 123_45 + i,
    adjustmentsMinor: 0,
    paidMinor: i % 2 ? 123_45 + i : 0,
    balanceMinor: i % 2 ? 0 : 123_45 + i,
    dueOn: `2026-${String((i % 12) + 1).padStart(2, '0')}-10`,
    studentUserId: `0193a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
    studentName: `Student ${i}`,
    status: i % 2 ? 'paid' : 'unpaid',
  }));

  it('cuts whole rows, says so, and totals cover every row exactly', () => {
    const s = render(protect(POLICIES.fee_vouchers, vouchers, code));
    const j = JSON.parse(s);
    expect(j.data.length).toBeLessThanOrEqual(MAX_ROWS);
    expect(j.shown).toMatch(/of 1000 rows/);
    const exact = vouchers.reduce((n, v) => n + v.balanceMinor, 0);
    expect(j.totals.rows).toBe(1000);
    expect(j.totals.sums.balanceMinor).toBe(exact);
    expect(j.totals.byStatus).toEqual({ paid: 500, unpaid: 500 });
    expect(s).not.toMatch(/Student \d/);
  });

  it('ledger totals leave out voided entries', () => {
    const r = protect(
      POLICIES.finance_ledger,
      [
        {
          id: '1',
          kind: 'income',
          category: 'x',
          amountMinor: 100,
          onDate: 'd',
          voided: false,
          note: 'n',
          recordedBy: 'Ali Raza',
        },
        {
          id: '2',
          kind: 'income',
          category: 'x',
          amountMinor: 999,
          onDate: 'd',
          voided: true,
          voidReason: 'oops',
          recordedBy: 'Ali Raza',
        },
        {
          id: '3',
          kind: 'expense',
          category: 'y',
          amountMinor: 40,
          onDate: 'd',
          voided: false,
          recordedBy: 'Bina Khan',
        },
      ],
      code,
    );
    expect(r.totals).toMatchObject({ rows: 3, voided: 1, incomeMinor: 100, expenseMinor: 40 });
    expect(leaks(JSON.stringify(r))).toEqual([]);
  });
});
