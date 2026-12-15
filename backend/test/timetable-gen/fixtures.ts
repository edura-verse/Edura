import type {
  GenClass,
  GenFixed,
  GenInput,
  GenInterval,
  GenPeriod,
  GenRequirement,
  GenRoom,
  GenTeacher,
  RoomType,
} from '../../src/modules/academics/timetable-gen/domain/types.js';

export const hm = (h: number, m = 0) => h * 60 + m;

/** 8 teaching periods and two breaks: P1-P3, break, P4-P6, break, P7-P8. */
export function schoolDay(startsAt = hm(8)): GenPeriod[] {
  const plan: [string, number, boolean][] = [
    ['P1', 40, false],
    ['P2', 40, false],
    ['P3', 40, false],
    ['Break', 20, true],
    ['P4', 40, false],
    ['P5', 40, false],
    ['P6', 40, false],
    ['Lunch', 20, true],
    ['P7', 40, false],
    ['P8', 40, false],
  ];
  let t = startsAt;
  let no = 0;
  return plan.map(([name, len, isBreak]) => {
    const p = { id: `per-${name}`, periodNo: ++no, startMin: t, endMin: t + len, isBreak };
    t += len;
    return p;
  });
}

interface Pool {
  subject: string;
  /** Periods per week for each grade band. */
  ppw: (grade: number) => number;
  teachers: number;
  room?: RoomType;
  allowDouble?: boolean;
}

/**
 * The spec's exit fixture: 20 classes (grades 6-10, sections A-D), 30 teachers, 12 rooms of which
 * 2 are labs, 6 days x 8 periods. Deterministic: no randomness in here.
 */
export function bigFixture(): GenInput {
  const grades = [6, 7, 8, 9, 10];
  const classes: GenClass[] = grades.flatMap((g) =>
    ['A', 'B', 'C', 'D'].map((s, i) => ({
      id: `c-${g}${s}`,
      name: `${g}-${s}`,
      size: 30 + ((g + i) % 6),
    })),
  );
  const upper = (g: number) => g >= 9;
  const pools: Pool[] = [
    { subject: 'English', ppw: () => 5, teachers: 4 },
    { subject: 'Urdu', ppw: () => 5, teachers: 4 },
    { subject: 'Mathematics', ppw: () => 6, teachers: 4 },
    { subject: 'Islamiat', ppw: () => 3, teachers: 2 },
    { subject: 'Social Studies', ppw: () => 3, teachers: 2 },
    { subject: 'General Science', ppw: (g) => (upper(g) ? 0 : 5), teachers: 3 },
    { subject: 'Physics', ppw: (g) => (upper(g) ? 3 : 0), teachers: 2 },
    { subject: 'Chemistry', ppw: (g) => (upper(g) ? 3 : 0), teachers: 2 },
    { subject: 'Biology', ppw: (g) => (upper(g) ? 3 : 0), teachers: 2 },
    { subject: 'Computer', ppw: () => 2, teachers: 2, room: 'computer' },
    { subject: 'Physical Education', ppw: () => 2, teachers: 2, room: 'hall' },
    { subject: 'Art', ppw: () => 1, teachers: 1, room: 'classroom' },
  ];
  const teachers: GenTeacher[] = [];
  const byPool = new Map<string, string[]>();
  for (const p of pools) {
    const ids: string[] = [];
    for (let i = 0; i < p.teachers; i++) {
      const id = `t-${p.subject.toLowerCase().replace(/\s+/g, '')}-${i + 1}`;
      ids.push(id);
      teachers.push({
        id,
        name: `${p.subject} Teacher ${i + 1}`,
        maxPerDay: null,
        maxPerWeek: null,
        maxConsecutive: null,
      });
    }
    byPool.set(p.subject, ids);
  }
  // 30 teachers: 4+4+4+2+2+3+2+2+2+2+2+1 = 30. Some limits, as a real staff room has.
  const limit = (id: string, patch: Partial<GenTeacher>) => {
    const t = teachers.find((x) => x.id === id);
    if (t) Object.assign(t, patch);
  };
  limit('t-english-1', { maxPerDay: 6 });
  limit('t-mathematics-1', { maxPerDay: 6, maxConsecutive: 4 });
  limit('t-urdu-2', { maxConsecutive: 4 });
  limit('t-islamiat-1', { maxPerWeek: 34 });

  const rooms: GenRoom[] = [
    { id: 'r-lab-1', name: 'Science Lab 1', type: 'lab', capacity: 40 },
    { id: 'r-lab-2', name: 'Science Lab 2', type: 'lab', capacity: 40 },
    { id: 'r-comp-1', name: 'Computer Lab 1', type: 'computer', capacity: 40 },
    { id: 'r-comp-2', name: 'Computer Lab 2', type: 'computer', capacity: 36 },
    { id: 'r-hall', name: 'Sports Hall', type: 'hall', capacity: 120 },
    ...Array.from({ length: 7 }, (_, i) => ({
      id: `r-class-${i + 1}`,
      name: `Room ${i + 1}`,
      type: 'classroom' as RoomType,
      capacity: 40,
    })),
  ];

  const requirements: GenRequirement[] = [];
  const counters = new Map<string, number>();
  for (const c of classes) {
    const g = Number(c.id.slice(2, -1));
    for (const p of pools) {
      const n = p.ppw(g);
      if (n === 0) continue;
      const ids = byPool.get(p.subject) as string[];
      const k = counters.get(p.subject) ?? 0;
      counters.set(p.subject, k + 1);
      requirements.push({
        id: `q-${c.id}-${p.subject}`,
        classId: c.id,
        subjectId: `s-${p.subject.toLowerCase().replace(/\s+/g, '')}`,
        subjectName: p.subject,
        teacherId: ids[k % ids.length] as string,
        periodsPerWeek: n,
        roomType: p.room ?? null,
        allowDouble: false,
      });
    }
    // The science practical: one period (two in grades 9-10) in a lab, taught by the class's chemistry
    // or general-science teacher.
    const sci = requirements.find(
      (r) =>
        r.classId === c.id &&
        (r.subjectName === 'Chemistry' || r.subjectName === 'General Science'),
    );
    requirements.push({
      id: `q-${c.id}-Practical`,
      classId: c.id,
      subjectId: 's-practical',
      subjectName: 'Science Practical',
      teacherId: sci?.teacherId ?? null,
      periodsPerWeek: upper(g) ? 2 : 1,
      roomType: 'lab',
      allowDouble: true,
    });
  }

  const day = (t: string, d: number, from: number, to: number): GenInterval => ({
    teacherId: t,
    day: d,
    startMin: from,
    endMin: to,
  });
  const unavailable: GenInterval[] = [
    day('t-art-1', 6, hm(8), hm(14)), // art teacher is part-time: no Saturdays
    day('t-computer-2', 5, hm(11), hm(14)), // Friday late
    day('t-physics-2', 1, hm(8), hm(10)), // Monday first hours elsewhere
  ];
  const preferred: GenInterval[] = [
    day('t-english-2', 1, hm(8), hm(10, 20)),
    day('t-english-2', 2, hm(8), hm(10, 20)),
    day('t-english-2', 3, hm(8), hm(10, 20)),
    day('t-english-2', 4, hm(8), hm(10, 20)),
    day('t-english-2', 5, hm(8), hm(10, 20)),
    day('t-english-2', 6, hm(8), hm(10, 20)),
  ];
  const fixed: GenFixed[] = [
    {
      classId: 'c-6A',
      subjectId: 's-physicaleducation',
      day: 1,
      periodId: 'per-P8',
      teacherId: 't-physicaleducation-1',
      roomId: 'r-hall',
    },
    {
      classId: 'c-10D',
      subjectId: 's-computer',
      day: 3,
      periodId: 'per-P4',
      teacherId: null,
      roomId: null,
    },
  ].map((f) => ({
    ...f,
    teacherId:
      f.teacherId ??
      requirements.find((r) => r.classId === f.classId && r.subjectId === f.subjectId)?.teacherId ??
      null,
  }));
  return {
    days: [1, 2, 3, 4, 5, 6],
    periods: schoolDay(),
    classes,
    teachers,
    rooms,
    requirements,
    unavailable,
    externalBusy: [],
    preferred,
    fixed,
  };
}

/** A small hand-checkable week: 3 days (Mon, Wed, Fri) x 4 periods, no breaks. */
export function tinyFixture(): GenInput {
  const periods: GenPeriod[] = [0, 1, 2, 3].map((i) => ({
    id: `p${i + 1}`,
    periodNo: i + 1,
    startMin: hm(8) + i * 45,
    endMin: hm(8) + i * 45 + 45,
    isBreak: false,
  }));
  return {
    days: [1, 3, 5],
    periods,
    classes: [
      { id: 'A', name: '1-A', size: 20 },
      { id: 'B', name: '1-B', size: 25 },
    ],
    teachers: [
      { id: 'tm', name: 'Mr Math', maxPerDay: null, maxPerWeek: null, maxConsecutive: null },
      { id: 'te', name: 'Ms English', maxPerDay: null, maxPerWeek: null, maxConsecutive: null },
    ],
    rooms: [{ id: 'lab', name: 'Lab', type: 'lab', capacity: 22 }],
    requirements: [
      {
        id: 'A-m',
        classId: 'A',
        subjectId: 'math',
        subjectName: 'Maths',
        teacherId: 'tm',
        periodsPerWeek: 3,
        roomType: null,
        allowDouble: false,
      },
      {
        id: 'A-e',
        classId: 'A',
        subjectId: 'eng',
        subjectName: 'English',
        teacherId: 'te',
        periodsPerWeek: 3,
        roomType: null,
        allowDouble: false,
      },
      {
        id: 'B-m',
        classId: 'B',
        subjectId: 'math',
        subjectName: 'Maths',
        teacherId: 'tm',
        periodsPerWeek: 3,
        roomType: null,
        allowDouble: false,
      },
      {
        id: 'B-e',
        classId: 'B',
        subjectId: 'eng',
        subjectName: 'English',
        teacherId: 'te',
        periodsPerWeek: 3,
        roomType: null,
        allowDouble: false,
      },
    ],
    unavailable: [],
    externalBusy: [],
    preferred: [],
    fixed: [],
  };
}

/** Planted impossibilities, each with the issue code a correct solver must report. */
export function infeasibleFixture(): {
  input: GenInput;
  expect: { code: string; teacherId?: string; classId?: string }[];
} {
  const base = tinyFixture();
  // 6 days x 8 periods = 48 slots.
  const periods = schoolDay().filter((p) => !p.isBreak);
  const days = [1, 2, 3, 4, 5, 6];
  const tid = 'mr-overload';
  const req = (
    id: string,
    classId: string,
    subject: string,
    teacherId: string | null,
    ppw: number,
    roomType: RoomType | null = null,
  ): GenRequirement => ({
    id,
    classId,
    subjectId: `s-${subject}`,
    subjectName: subject,
    teacherId,
    periodsPerWeek: ppw,
    roomType,
    allowDouble: true,
  });
  const input: GenInput = {
    ...base,
    days,
    periods,
    classes: [
      { id: 'c1', name: '9-A', size: 30 },
      { id: 'c2', name: '9-B', size: 30 },
      { id: 'c3', name: '9-Z', size: 30 },
      { id: 'c4', name: '10-A', size: 60 },
    ],
    teachers: [
      { id: tid, name: 'Mr Overload', maxPerDay: null, maxPerWeek: null, maxConsecutive: null },
      { id: 'ms-ok', name: 'Ms Fine', maxPerDay: null, maxPerWeek: null, maxConsecutive: null },
    ],
    rooms: [{ id: 'lab1', name: 'Lab 1', type: 'lab', capacity: 40 }],
    requirements: [
      // Mr Overload: 20 + 20 = 40 required periods...
      req('r1', 'c1', 'Maths', tid, 20),
      req('r2', 'c2', 'Maths', tid, 20),
      // 9-Z: 50 periods in a 48-slot week.
      req('r3', 'c3', 'English', 'ms-ok', 30),
      req('r4', 'c3', 'Urdu', 'ms-ok', 20),
      // 10-A has 60 students; the only lab seats 40.
      req('r5', 'c4', 'Physics', 'ms-ok', 2, 'lab'),
      // No hall on this campus.
      req('r6', 'c2', 'PE', 'ms-ok', 2, 'hall'),
      // A teacher that does not exist.
      req('r7', 'c1', 'History', 'ghost', 2),
    ],
    // ...but only 36 slots are open: Saturday is out (8 slots) and Friday from 11:00 (4 of 8 slots).
    unavailable: [
      { teacherId: tid, day: 6, startMin: hm(0), endMin: hm(23) },
      { teacherId: tid, day: 5, startMin: hm(11), endMin: hm(23) },
    ],
    externalBusy: [],
    preferred: [],
    fixed: [],
  };
  return {
    input,
    expect: [
      { code: 'teacher_overbooked', teacherId: tid },
      { code: 'class_overbooked', classId: 'c3' },
      { code: 'no_room_big_enough', classId: 'c4' },
      { code: 'no_room_of_type', classId: 'c2' },
      { code: 'teacher_missing', classId: 'c1' },
    ],
  };
}
