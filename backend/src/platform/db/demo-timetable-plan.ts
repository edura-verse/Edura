/**
 * The demo school's weekly timetable (Ilmiya Public School & College) and the solver that gives
 * every lesson a qualified, free teacher. Pure data and logic, no database: the dev seed
 * (seed-demo-timetable-dev.ts) stores what this returns.
 *
 * The supplied plan puts the same subject in the same period for many classes at once (nine
 * English lessons in Monday P1), more than the school has teachers for. The solver keeps every
 * class's subjects for each day exactly as given and only reorders periods within that day when
 * no qualified teacher is free, moving as few lessons as possible.
 */

export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const PERIODS = 7;

export const SUBJECTS = {
  ENG: { name: 'English', code: 'CRS001' },
  URD: { name: 'Urdu', code: 'CRS002' },
  MAT: { name: 'Mathematics', code: 'CRS003' },
  ISL: { name: 'Islamiat', code: 'CRS004' },
  GK: { name: 'General Knowledge', code: 'CRS005' },
  RHY: { name: 'Rhymes & Phonics', code: 'CRS006' },
  SCI: { name: 'General Science', code: 'CRS007' },
  COMP: { name: 'Computer Science', code: 'CRS008' },
  SST: { name: 'Social Studies', code: 'CRS009' },
  PST: { name: 'Pakistan Studies', code: 'CRS010' },
  HIS: { name: 'History', code: 'CRS011' },
  GEO: { name: 'Geography', code: 'CRS012' },
  BIO: { name: 'Biology', code: 'CRS013' },
  PHY: { name: 'Physics', code: 'CRS014' },
  CHE: { name: 'Chemistry', code: 'CRS015' },
  ART: { name: 'Art & Drawing', code: 'CRS017' },
  PE: { name: 'Physical Education', code: 'CRS018' },
  LIB: { name: 'Library & Reading', code: 'CRS019' },
  MOR: { name: 'Moral Education', code: 'CRS020' },
} as const;
export type Sub = keyof typeof SUBJECTS;

/** The school's day: teaching periods plus the non-teaching slots, 08:00 to 13:00. */
export const SLOTS = [
  { name: 'Morning assembly', starts: '08:00', ends: '08:15', teaching: false },
  { name: 'Period 1', starts: '08:15', ends: '08:50', teaching: true },
  { name: 'Period 2', starts: '08:50', ends: '09:25', teaching: true },
  { name: 'Period 3', starts: '09:25', ends: '10:00', teaching: true },
  { name: 'Break', starts: '10:00', ends: '10:20', teaching: false },
  { name: 'Period 4', starts: '10:20', ends: '10:55', teaching: true },
  { name: 'Period 5', starts: '10:55', ends: '11:30', teaching: true },
  { name: 'Period 6', starts: '11:30', ends: '12:05', teaching: true },
  { name: 'Period 7', starts: '12:05', ends: '12:40', teaching: true },
  { name: 'Homework & dispersal', starts: '12:40', ends: '13:00', teaching: false },
] as const;

/** Classes in school order; `aka` is the name the school already uses for it. */
export const CLASSES = [
  { name: 'Playgroup', aka: ['PG', 'Playgroup'], early: true },
  { name: 'Nursery', aka: ['Nursery'], early: true },
  {
    name: 'Kindergarten (KG)',
    aka: ['Prep', 'KG', 'Kindergarten', 'Kindergarten (KG)'],
    early: true,
  },
  ...Array.from({ length: 10 }, (_, i) => ({
    name: `Class ${i + 1}`,
    aka: [`Class ${i + 1}`],
    early: false,
  })),
];

const P = (s: string) => s.split(',').map((x) => x.trim()) as Sub[];
/** PLAN[class][day] = seven subjects, P1..P7, exactly as supplied. */
export const PLAN: Record<string, Sub[][]> = {
  Playgroup: [
    P('ENG, RHY, MAT, ART, GK, PE, LIB'),
    P('URD, ENG, MAT, RHY, ART, GK, PE'),
    P('ENG, URD, GK, MAT, RHY, ART, LIB'),
    P('MAT, ENG, RHY, GK, URD, PE, ART'),
    P('ENG, MAT, ART, RHY, GK, URD, LIB'),
    P('URD, ENG, MAT, PE, ART, GK, RHY'),
  ],
  Nursery: [
    P('ENG, URD, MAT, RHY, GK, ART, PE'),
    P('MAT, ENG, GK, URD, ART, PE, LIB'),
    P('URD, MAT, ENG, RHY, GK, ART, MOR'),
    P('ENG, GK, MAT, ART, URD, PE, LIB'),
    P('MAT, URD, RHY, ENG, GK, ART, PE'),
    P('ENG, MAT, URD, GK, RHY, LIB, ART'),
  ],
  'Kindergarten (KG)': [
    P('ENG, MAT, URD, GK, RHY, ART, PE'),
    P('URD, ENG, MAT, RHY, GK, LIB, MOR'),
    P('MAT, URD, ENG, ART, GK, PE, RHY'),
    P('ENG, MAT, GK, URD, ART, LIB, PE'),
    P('URD, ENG, MAT, RHY, GK, ART, MOR'),
    P('MAT, ENG, URD, GK, PE, RHY, LIB'),
  ],
  'Class 1': [
    P('ENG, MAT, URD, SCI, ISL, ART, PE'),
    P('MAT, ENG, URD, COMP, SCI, GK, LIB'),
    P('URD, MAT, ENG, ISL, SCI, SST, ART'),
    P('ENG, SCI, MAT, URD, COMP, PE, MOR'),
    P('MAT, URD, ENG, SCI, ISL, GK, LIB'),
    P('ENG, MAT, URD, COMP, SST, ART, PE'),
  ],
  'Class 2': [
    P('MAT, ENG, URD, SCI, ISL, COMP, PE'),
    P('ENG, URD, MAT, SST, SCI, ART, GK'),
    P('URD, MAT, ENG, COMP, ISL, SCI, LIB'),
    P('ENG, MAT, SCI, URD, PE, GK, ART'),
    P('URD, ENG, MAT, SCI, ISL, SST, MOR'),
    P('MAT, URD, ENG, COMP, ART, PE, LIB'),
  ],
  'Class 3': [
    P('ENG, MAT, SCI, URD, ISL, COMP, SST'),
    P('MAT, URD, ENG, SCI, GK, ART, PE'),
    P('URD, ENG, MAT, COMP, SCI, ISL, LIB'),
    P('SCI, MAT, ENG, URD, SST, PE, MOR'),
    P('ENG, URD, MAT, SCI, COMP, ISL, ART'),
    P('MAT, ENG, URD, GK, SCI, LIB, PE'),
  ],
  'Class 4': [
    P('MAT, ENG, URD, SCI, COMP, ISL, SST'),
    P('ENG, SCI, MAT, URD, ISL, ART, PE'),
    P('URD, MAT, ENG, SCI, COMP, GK, LIB'),
    P('ENG, MAT, SCI, URD, SST, PE, MOR'),
    P('SCI, URD, ENG, MAT, ISL, COMP, ART'),
    P('MAT, ENG, URD, SCI, GK, LIB, PE'),
  ],
  'Class 5': [
    P('ENG, SCI, MAT, URD, ISL, COMP, SST'),
    P('MAT, ENG, URD, SCI, SST, ART, PE'),
    P('URD, MAT, ENG, COMP, SCI, ISL, LIB'),
    P('SCI, ENG, MAT, URD, COMP, PE, MOR'),
    P('MAT, URD, SCI, ENG, ISL, SST, ART'),
    P('ENG, MAT, URD, SCI, COMP, LIB, PE'),
  ],
  'Class 6': [
    P('ENG, MAT, SCI, URD, ISL, COMP, PST'),
    P('MAT, ENG, URD, SCI, GEO, HIS, PE'),
    P('URD, SCI, MAT, ENG, COMP, ISL, LIB'),
    P('ENG, MAT, SCI, PST, URD, PE, MOR'),
    P('SCI, URD, ENG, MAT, ISL, GEO, ART'),
    P('MAT, ENG, URD, SCI, COMP, HIS, LIB'),
  ],
  'Class 7': [
    P('MAT, ENG, URD, SCI, PST, COMP, ISL'),
    P('ENG, SCI, MAT, URD, GEO, PE, HIS'),
    P('URD, MAT, ENG, SCI, COMP, ISL, LIB'),
    P('SCI, ENG, MAT, PST, URD, PE, MOR'),
    P('ENG, URD, SCI, MAT, GEO, COMP, ART'),
    P('MAT, SCI, ENG, URD, ISL, HIS, LIB'),
  ],
  'Class 8': [
    P('ENG, SCI, MAT, URD, COMP, PST, ISL'),
    P('MAT, URD, ENG, SCI, HIS, GEO, PE'),
    P('SCI, MAT, URD, ENG, COMP, ISL, LIB'),
    P('ENG, MAT, SCI, PST, URD, PE, MOR'),
    P('URD, ENG, MAT, SCI, GEO, COMP, ART'),
    P('MAT, SCI, ENG, URD, ISL, HIS, LIB'),
  ],
  'Class 9': [
    P('ENG, MAT, PHY, CHE, URD, ISL, COMP'),
    P('BIO, ENG, MAT, PHY, CHE, PST, PE'),
    P('MAT, BIO, ENG, URD, PHY, CHE, LIB'),
    P('PHY, MAT, BIO, ENG, ISL, COMP, PST'),
    P('CHE, URD, MAT, BIO, ENG, PHY, PE'),
    P('ENG, MAT, BIO, CHE, URD, ISL, COMP'),
  ],
  'Class 10': [
    P('MAT, ENG, CHE, PHY, BIO, URD, ISL'),
    P('PHY, MAT, ENG, BIO, CHE, PST, COMP'),
    P('ENG, BIO, MAT, CHE, PHY, URD, LIB'),
    P('BIO, PHY, MAT, ENG, CHE, ISL, PE'),
    P('MAT, CHE, ENG, BIO, PST, PHY, COMP'),
    P('ENG, MAT, PHY, BIO, CHE, URD, ISL'),
  ],
};

/** The 24 demo teachers (fictional), with the specialization each was added with. */
export const TEACHERS = [
  ['TCH001', 'Muhammad Ahmed', 'English'],
  ['TCH002', 'Ayesha Khalid', 'English'],
  ['TCH003', 'Muhammad Usman', 'Urdu'],
  ['TCH004', 'Sana Fatima', 'Urdu'],
  ['TCH005', 'Ali Raza', 'Mathematics'],
  ['TCH006', 'Maryam Iqbal', 'Mathematics'],
  ['TCH007', 'Bilal Hussain', 'General Science'],
  ['TCH008', 'Hira Aslam', 'General Science'],
  ['TCH009', 'Muhammad Hamza', 'Physics'],
  ['TCH010', 'Sara Malik', 'Chemistry'],
  ['TCH011', 'Adeel Akhtar', 'Biology'],
  ['TCH012', 'Hafsa Noor', 'Islamiat'],
  ['TCH013', 'Imran Yousaf', 'Pakistan Studies'],
  ['TCH014', 'Zainab Tariq', 'Computer Science'],
  ['TCH015', 'Fahad Mahmood', 'Social Studies'],
  ['TCH016', 'Rabia Bibi', 'General Knowledge'],
  ['TCH017', 'Kashif Mehmood', 'Physical Education'],
  ['TCH018', 'Nida Fatima', 'Art & Drawing'],
  ['TCH019', 'Usman Javed', 'English Grammar'],
  ['TCH020', 'Amna Sheikh', 'Mathematics'],
  ['TCH021', 'Saad Ahmed', 'Computer Science'],
  ['TCH022', 'Mahnoor Ali', 'Montessori'],
  ['TCH023', 'Farhan Ilyas', 'History & Geography'],
  ['TCH024', 'Komal Shah', 'Montessori'],
] as const;

/**
 * Who may teach what, in order of preference: the supplied primary and backup, then anyone whose
 * specialization is that subject (Amna Sheikh, Mathematics; Usman Javed, English Grammar, for
 * English). In Playgroup to KG the two Montessori teachers may also take English, Urdu and Maths:
 * early-years classes are their specialization.
 */
const BASE: Record<Sub, string[]> = {
  ENG: ['TCH001', 'TCH002', 'TCH019'],
  URD: ['TCH003', 'TCH004'],
  MAT: ['TCH005', 'TCH006', 'TCH020'],
  SCI: ['TCH007', 'TCH008'],
  PHY: ['TCH009', 'TCH007'],
  CHE: ['TCH010', 'TCH008'],
  BIO: ['TCH011', 'TCH007'],
  ISL: ['TCH012', 'TCH003'],
  PST: ['TCH013', 'TCH023'],
  COMP: ['TCH014', 'TCH021'],
  SST: ['TCH015', 'TCH023'],
  GK: ['TCH016', 'TCH022'],
  PE: ['TCH017', 'TCH024'],
  ART: ['TCH018', 'TCH024'],
  RHY: ['TCH022', 'TCH024'],
  HIS: ['TCH023', 'TCH015'],
  GEO: ['TCH023', 'TCH015'],
  LIB: ['TCH016', 'TCH022'],
  MOR: ['TCH012', 'TCH022'],
};
export function qualified(sub: Sub, early: boolean): string[] {
  const base = BASE[sub];
  return early && (sub === 'ENG' || sub === 'URD' || sub === 'MAT')
    ? [...base, 'TCH022', 'TCH024']
    : base;
}

export interface Lesson {
  cls: string;
  day: number; // 0 = Monday
  period: number; // 0 = P1
  sub: Sub;
  teacher: string;
  moved: boolean; // not in the period it was supplied for
}

/** Deterministic pseudo-random numbers, so the same plan always comes out the same. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Max matching of one period's lessons to free qualified teachers (Kuhn's algorithm, preference order). */
function matchPeriod(
  lessons: { cls: string; sub: Sub; early: boolean }[],
  prefer: (cls: string, sub: Sub) => string | undefined,
) {
  const owner = new Map<string, number>(); // teacher -> lesson index
  const opts = lessons.map((l) => {
    const q = qualified(l.sub, l.early);
    const p = prefer(l.cls, l.sub);
    return p && q.includes(p) ? [p, ...q.filter((t) => t !== p)] : q;
  });
  const tryAssign = (i: number, seen: Set<string>): boolean => {
    for (const t of opts[i] ?? []) {
      if (seen.has(t)) continue;
      seen.add(t);
      const j = owner.get(t);
      if (j === undefined || tryAssign(j, seen)) {
        owner.set(t, i);
        return true;
      }
    }
    return false;
  };
  for (let i = 0; i < lessons.length; i++) tryAssign(i, new Set());
  const teacherOf: (string | undefined)[] = lessons.map(() => undefined);
  for (const [t, i] of owner) teacherOf[i] = t;
  return teacherOf;
}

/** Solves one day: an order of each class's seven subjects in which every lesson gets a teacher. */
function solveDay(day: number, prefer: (cls: string, sub: Sub) => string | undefined) {
  const classes = CLASSES.map((c) => c.name);
  const early = new Map(CLASSES.map((c) => [c.name, c.early]));
  const given = classes.map((c) => PLAN[c]?.[day] ?? []);
  const order = given.map((subs) => [...subs]);
  const rand = rng(1000 + day);

  const evaluate = () => {
    let unmatched = 0;
    let moved = 0;
    const teachers: (string | undefined)[][] = classes.map(() => []);
    for (let p = 0; p < PERIODS; p++) {
      const ls = classes.map((c, i) => ({
        cls: c,
        sub: order[i]?.[p] as Sub,
        early: early.get(c) ?? false,
      }));
      const t = matchPeriod(ls, prefer);
      t.forEach((x, i) => {
        if (!x) unmatched++;
        (teachers[i] as (string | undefined)[])[p] = x;
      });
    }
    order.forEach((o, i) => {
      o.forEach((s, p) => {
        if (given[i]?.[p] !== s) moved++;
      });
    });
    return { cost: unmatched * 1000 + moved, unmatched, teachers };
  };

  // Simulated annealing over swaps of two periods within one class's day. Cost: 1000 per lesson
  // without a teacher, 1 per lesson moved from its supplied period. The best order seen is kept.
  // ponytail: a few seconds per day; a real constraint solver if plans ever get much bigger.
  const STEPS = 60000;
  let cur = evaluate();
  let best = { cost: cur.cost, order: order.map((o) => [...o]) };
  for (let step = 0, temp = 6; step < STEPS && best.cost > 0; step++, temp *= 0.99992) {
    const i = Math.floor(rand() * classes.length);
    const a = Math.floor(rand() * PERIODS);
    const b = Math.floor(rand() * PERIODS);
    const o = order[i] as Sub[];
    if (a === b || o[a] === o[b]) continue;
    [o[a], o[b]] = [o[b] as Sub, o[a] as Sub];
    const next = evaluate();
    if (next.cost <= cur.cost || rand() < Math.exp((cur.cost - next.cost) / Math.max(temp, 0.01)))
      cur = next;
    else [o[a], o[b]] = [o[b] as Sub, o[a] as Sub];
    if (cur.cost < best.cost) best = { cost: cur.cost, order: order.map((x) => [...x]) };
  }
  best.order.forEach((o, i) => {
    order[i] = o;
  });
  return { order, given, ...evaluate() };
}

/**
 * The whole week. Each class keeps one teacher per subject where it can (the teacher it got on
 * the first day it had that subject), so a class meets the same English teacher all week.
 */
export function solveWeek() {
  const usual = new Map<string, string>();
  const prefer = (cls: string, sub: Sub) => usual.get(`${cls}|${sub}`);
  const lessons: Lesson[] = [];
  let unmatched = 0;
  for (let d = 0; d < DAYS.length; d++) {
    const r = solveDay(d, prefer);
    unmatched += r.unmatched;
    CLASSES.forEach((c, i) => {
      for (let p = 0; p < PERIODS; p++) {
        const sub = r.order[i]?.[p] as Sub;
        const teacher = r.teachers[i]?.[p] ?? '';
        const key = `${c.name}|${sub}`;
        if (teacher && !usual.has(key)) usual.set(key, teacher);
        lessons.push({
          cls: c.name,
          day: d,
          period: p,
          sub,
          teacher,
          moved: r.given[i]?.[p] !== sub,
        });
      }
    });
  }
  return { lessons, unmatched };
}

/** Every rule the stored timetable must meet; returns the problems found (none = valid). */
export function validate(lessons: Lesson[]): string[] {
  const out: string[] = [];
  const early = new Map(CLASSES.map((c) => [c.name, c.early]));
  const seenClass = new Set<string>();
  const seenTeacher = new Map<string, string>();
  for (const l of lessons) {
    const k = `${l.cls}|${l.day}|${l.period}`;
    if (seenClass.has(k)) out.push(`class clash: ${k}`);
    seenClass.add(k);
    if (!l.teacher) out.push(`no teacher: ${l.cls} ${DAYS[l.day]} P${l.period + 1} ${l.sub}`);
    else {
      const tk = `${l.teacher}|${l.day}|${l.period}`;
      const other = seenTeacher.get(tk);
      if (other)
        out.push(
          `teacher clash: ${l.teacher} ${DAYS[l.day]} P${l.period + 1} (${other}, ${l.cls})`,
        );
      seenTeacher.set(tk, l.cls);
      if (!qualified(l.sub, early.get(l.cls) ?? false).includes(l.teacher))
        out.push(`not qualified: ${l.teacher} for ${l.sub} in ${l.cls}`);
    }
  }
  for (const c of CLASSES)
    for (let d = 0; d < DAYS.length; d++) {
      const day = lessons.filter((l) => l.cls === c.name && l.day === d);
      if (day.length !== PERIODS) out.push(`${c.name} ${DAYS[d]}: ${day.length} periods, not 7`);
      // Same subjects as supplied, only perhaps in another order.
      const a = [...day.map((l) => l.sub)].sort().join();
      const b = [...(PLAN[c.name]?.[d] ?? [])].sort().join();
      if (a !== b) out.push(`${c.name} ${DAYS[d]}: subjects differ from the plan`);
    }
  const senior = lessons.filter((l) => l.cls === 'Class 9' || l.cls === 'Class 10');
  for (const s of ['BIO', 'PHY', 'CHE'] as Sub[])
    if (!senior.some((l) => l.sub === s)) out.push(`Classes 9-10 have no ${s}`);
  if (senior.some((l) => l.sub === 'SCI')) out.push('Classes 9-10 should not have General Science');
  // Slots back to back from 08:00 to 13:00, none overlapping, break 10:00-10:20.
  for (let i = 1; i < SLOTS.length; i++)
    if ((SLOTS[i - 1] as { ends: string }).ends !== (SLOTS[i] as { starts: string }).starts)
      out.push(`slots ${i - 1} and ${i} do not meet`);
  if (SLOTS[0]?.starts !== '08:00' || SLOTS[SLOTS.length - 1]?.ends !== '13:00')
    out.push('the day must run 08:00 to 13:00');
  const br = SLOTS.find((s) => s.name === 'Break');
  if (br?.starts !== '10:00' || br?.ends !== '10:20') out.push('break must be 10:00-10:20');
  return out;
}
