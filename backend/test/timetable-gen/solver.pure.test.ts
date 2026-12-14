import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { preflight } from '../../src/modules/academics/timetable-gen/domain/preflight.js';
import {
  scoreOf,
  solve,
  solveAsync,
} from '../../src/modules/academics/timetable-gen/domain/solver.js';
import type {
  GenInput,
  PlacedLesson,
} from '../../src/modules/academics/timetable-gen/domain/types.js';
import { validateTimetable } from '../../src/modules/academics/timetable-gen/domain/validator.js';
import { bigFixture, hm, infeasibleFixture, tinyFixture } from './fixtures.js';

const lesson = (
  classId: string,
  subjectId: string,
  day: number,
  periodId: string,
  teacherId: string | null,
  roomId: string | null = null,
): PlacedLesson => ({ classId, subjectId, day, periodId, teacherId, roomId, fixed: false });

/** Brute-force restatement of the soft rules, written separately from the solver's incremental one. */
function penaltyByHand(input: GenInput, placed: PlacedLesson[]) {
  const W = { gap: 3, repeat: 5, pref: 1, cons: 2, bal: 1 };
  const order = [...input.periods].sort((a, b) => a.startMin - b.startMin);
  const pos = new Map(order.map((p, i) => [p.id, i]));
  const teaching = order.filter((p) => !p.isBreak);
  const tpos = new Map(teaching.map((p, i) => [p.id, i]));
  let gaps = 0;
  let over = 0;
  let notPref = 0;
  let repeats = 0;
  let dev = 0;
  const days = input.days;
  for (const t of input.teachers) {
    const mine = placed.filter((l) => l.teacherId === t.id);
    const prefs = input.preferred.filter((p) => p.teacherId === t.id);
    const perDay = days.map((d) => mine.filter((l) => l.day === d));
    for (const list of perDay) {
      const idx = list.map((l) => tpos.get(l.periodId) as number).sort((a, b) => a - b);
      if (idx.length) gaps += (idx[idx.length - 1] as number) - (idx[0] as number) + 1 - idx.length;
      const full = list.map((l) => pos.get(l.periodId) as number).sort((a, b) => a - b);
      let run = 0;
      let prev = -9;
      for (const x of full) {
        run = x === prev + 1 ? run + 1 : 1;
        prev = x;
        if (run > 3) over++;
      }
      if (prefs.length)
        for (const l of list) {
          const p = input.periods.find((x) => x.id === l.periodId);
          if (!p) continue;
          const ok = prefs.some(
            (v) => v.day === l.day && v.startMin < p.endMin && p.startMin < v.endMin,
          );
          if (!ok) notPref++;
        }
    }
    const avg = mine.length / days.length;
    for (const list of perDay) dev += Math.abs(list.length - avg);
  }
  for (const c of input.classes) {
    const mine = placed.filter((l) => l.classId === c.id);
    const avg = mine.length / days.length;
    for (const d of days) {
      const today = mine.filter((l) => l.day === d);
      dev += Math.abs(today.length - avg);
      const bySubject = new Map<string, number>();
      for (const l of today) bySubject.set(l.subjectId, (bySubject.get(l.subjectId) ?? 0) + 1);
      for (const [s, n] of bySubject) {
        const r = input.requirements.find((x) => x.classId === c.id && x.subjectId === s);
        if (n > 1 && !r?.allowDouble) repeats += n - 1;
      }
    }
  }
  return {
    penalty: W.gap * gaps + W.repeat * repeats + W.pref * notPref + W.cons * over + W.bal * dev,
    gaps,
    repeats,
    notPref,
    over,
  };
}

describe('independent validator', () => {
  it('shares no code with the solver: it imports types only', () => {
    const src = readFileSync(
      new URL('../../src/modules/academics/timetable-gen/domain/validator.ts', import.meta.url),
      'utf8',
    );
    const imports = src.split('\n').filter((l) => /^\s*import\b/.test(l));
    expect(imports.length).toBeGreaterThan(0);
    for (const l of imports) expect(l).toMatch(/^import type .* from '\.\/types\.js';$/);
  });

  const good = () => {
    const input = tinyFixture();
    const r = solve(input, { timeBudgetMs: 2000, maxMoves: 2000, seed: 3 });
    return { input, r };
  };

  it('accepts a correct timetable and flags every planted fault', () => {
    const { input, r } = good();
    expect(r.status).toBe('complete');
    expect(validateTimetable(input, r.placed, r.unplaced)).toEqual([]);
    const codes = (l: PlacedLesson[], inp = input) =>
      new Set(validateTimetable(inp, l, null).map((v) => v.code));
    const [a, ...rest] = r.placed as [PlacedLesson, ...PlacedLesson[]];
    // class clash: same class, same slot, other subject
    expect(codes([...r.placed, { ...a, subjectId: 'other', teacherId: null }])).toContain(
      'class_clash',
    );
    // teacher clash: another class's lesson at a's slot with the same teacher
    expect(codes([...r.placed, { ...a, classId: 'B', subjectId: 'zzz' }])).toContain(
      'teacher_clash',
    );
    // room clash + type + capacity: the lab seats 22, class B has 25
    const inLab = input.requirements.map((q) => ({
      ...q,
      roomType: q.subjectId === 'math' ? ('lab' as const) : null,
    }));
    const labInput: GenInput = { ...input, requirements: inLab };
    const noRoom = r.placed.map((l) => ({ ...l, roomId: null }));
    expect(codes(noRoom, labInput)).toContain('room_missing');
    const bInLab = r.placed.map((l) => (l.subjectId === 'math' ? { ...l, roomId: 'lab' } : l));
    expect(codes(bInLab, labInput)).toContain('room_capacity');
    const sameSlot: PlacedLesson[] = [
      lesson('A', 'math', 1, 'p1', 'tm', 'lab'),
      lesson('B', 'eng', 1, 'p1', 'te', 'lab'),
    ];
    expect(codes(sameSlot)).toContain('room_clash');
    const wrongType = r.placed.map((l) => ({ ...l, roomId: 'lab' }));
    expect(
      codes(wrongType, {
        ...input,
        requirements: input.requirements.map((q) => ({ ...q, roomType: 'hall' as const })),
      }),
    ).toContain('room_type');
    // non-working day, unknown period
    expect(codes([{ ...a, day: 2 }, ...rest])).toContain('non_working_day');
    expect(codes([{ ...a, periodId: 'nope' }, ...rest])).toContain('unknown_reference');
    // availability and other campus
    const t = a.teacherId as string;
    const slot = input.periods.find((p) => p.id === a.periodId);
    const iv = {
      teacherId: t,
      day: a.day,
      startMin: (slot?.startMin ?? 0) + 5,
      endMin: (slot?.endMin ?? 0) - 5,
    };
    expect(codes(r.placed, { ...input, unavailable: [iv] })).toContain('teacher_unavailable');
    expect(codes(r.placed, { ...input, externalBusy: [iv] })).toContain('teacher_external_clash');
    // limits
    const strict = {
      ...input,
      teachers: input.teachers.map((x) => ({
        ...x,
        maxPerDay: 1,
        maxPerWeek: 2,
        maxConsecutive: 1,
      })),
    };
    const lim = codes(r.placed, strict);
    expect(lim).toContain('teacher_max_day');
    expect(lim).toContain('teacher_max_week');
    // counts
    expect(codes(rest)).toContain('count_mismatch');
    expect(codes([...r.placed, { ...a, day: 3, periodId: 'p4', classId: 'A' }])).toContain(
      'count_mismatch',
    );
  });

  it('a break period is refused', () => {
    const input = bigFixture();
    const brk = input.periods.find((p) => p.isBreak);
    const v = validateTimetable(
      input,
      [lesson('c-6A', 's-english', 1, brk?.id as string, null)],
      null,
    );
    expect(v.map((x) => x.code)).toContain('break_period');
  });
});

describe('preflight and reasons', () => {
  it('reports the planted impossible demand with the right reasons', () => {
    const { input, expect: want } = infeasibleFixture();
    const pre = preflight(input);
    for (const w of want) {
      const hit = pre.issues.find(
        (i) =>
          i.code === w.code &&
          (!w.teacherId || i.teacherId === w.teacherId) &&
          (!w.classId || i.classId === w.classId),
      );
      expect(
        hit,
        `${w.code} missing from ${JSON.stringify(pre.issues.map((i) => i.code))}`,
      ).toBeTruthy();
    }
    const overload = pre.issues.find((i) => i.code === 'teacher_overbooked');
    expect(overload?.message).toContain(
      'Mr Overload has 40 required periods but only 36 available',
    );
    const over = pre.issues.find((i) => i.code === 'class_overbooked');
    expect(over?.message).toContain('9-Z needs 50 periods a week but has only 48');
  });

  it('solves what it can and lists the rest as unplaced with reasons', () => {
    const { input } = infeasibleFixture();
    const r = solve(input, { timeBudgetMs: 4000, maxMoves: 5000, seed: 1 });
    expect(r.status).toBe('partial');
    const reasons = r.unplaced.map((u) => u.reason).join(' | ');
    expect(reasons).toContain('no lab is big enough for 60 students');
    expect(reasons).toContain('the campus has no hall');
    expect(reasons).toContain('its teacher is not an active teacher');
    // Whatever was placed still honours every hard rule.
    expect(validateTimetable(input, r.placed, r.unplaced)).toEqual([]);
    // 9-Z asked for 50 periods in 48 slots: 48 fit, so exactly 2 are reported.
    const z = r.unplaced.filter((u) => u.classId === 'c3').reduce((n, u) => n + u.count, 0);
    expect(z).toBe(2);
    // Mr Overload needs 40 periods and has 36 open slots: at least 4 maths lessons are reported.
    const maths = r.unplaced
      .filter((u) => u.reason.startsWith('Maths'))
      .reduce((n, u) => n + u.count, 0);
    expect(maths).toBeGreaterThanOrEqual(4);
  });

  it('says which room is missing when the teacher and class are both free', () => {
    const input = tinyFixture();
    // Ms English may only teach Monday P1; the only lab is pinned by class B's lesson then.
    input.teachers = input.teachers.map((t) => ({ ...t }));
    input.unavailable = [
      { teacherId: 'te', day: 1, startMin: hm(8) + 45, endMin: hm(23) },
      { teacherId: 'te', day: 3, startMin: hm(0), endMin: hm(23) },
      { teacherId: 'te', day: 5, startMin: hm(0), endMin: hm(23) },
    ];
    input.requirements = [
      {
        id: 'A-e',
        classId: 'A',
        subjectId: 'phy',
        subjectName: 'Physics',
        teacherId: 'te',
        periodsPerWeek: 1,
        roomType: 'lab',
        allowDouble: false,
      },
      {
        id: 'B-x',
        classId: 'B',
        subjectId: 'chem',
        subjectName: 'Chemistry',
        teacherId: 'tm',
        periodsPerWeek: 1,
        roomType: 'lab',
        allowDouble: false,
      },
    ];
    input.classes = [
      { id: 'A', name: '9-A', size: 20 },
      { id: 'B', name: '9-B', size: 20 },
    ];
    input.fixed = [
      { classId: 'B', subjectId: 'chem', day: 1, periodId: 'p1', teacherId: 'tm', roomId: 'lab' },
    ];
    const r = solve(input, { timeBudgetMs: 2000, maxMoves: 1000, seed: 2 });
    expect(r.unplaced).toHaveLength(1);
    expect(r.unplaced[0]?.code).toBe('no_room');
    expect(r.unplaced[0]?.reason).toBe(
      'Physics 9-A: no lab free when Ms English and 9-A are both free',
    );
    expect(validateTimetable(input, r.placed, r.unplaced)).toEqual([]);
  });
});

describe('rules the solver must honour', () => {
  it('places only on working days', () => {
    const r = solve(tinyFixture(), { timeBudgetMs: 2000, maxMoves: 3000, seed: 1 });
    expect(r.status).toBe('complete');
    expect(new Set(r.placed.map((l) => l.day))).toEqual(new Set([1, 3, 5]));
  });

  it('compares clock time, not period ids, across campuses', () => {
    const input = tinyFixture();
    // This campus runs 08:30-09:15 as "p1"; the teacher teaches elsewhere 08:00-08:45 on Monday.
    input.periods = input.periods.map((p, i) => ({
      ...p,
      startMin: hm(8, 30) + i * 45,
      endMin: hm(8, 30) + i * 45 + 45,
    }));
    input.externalBusy = [{ teacherId: 'tm', day: 1, startMin: hm(8), endMin: hm(8, 45) }];
    const r = solve(input, { timeBudgetMs: 2000, maxMoves: 3000, seed: 1 });
    expect(r.status).toBe('complete');
    expect(
      r.placed.filter((l) => l.teacherId === 'tm' && l.day === 1 && l.periodId === 'p1'),
    ).toHaveLength(0);
    expect(validateTimetable(input, r.placed, r.unplaced)).toEqual([]);
  });

  it('checks room capacity against class size', () => {
    const input = tinyFixture();
    input.requirements = [
      {
        id: 'q1',
        classId: 'A',
        subjectId: 'phy',
        subjectName: 'Physics',
        teacherId: 'tm',
        periodsPerWeek: 2,
        roomType: 'lab',
        allowDouble: false,
      },
      {
        id: 'q2',
        classId: 'B',
        subjectId: 'phy',
        subjectName: 'Physics',
        teacherId: 'te',
        periodsPerWeek: 2,
        roomType: 'lab',
        allowDouble: false,
      },
    ];
    const r = solve(input, { timeBudgetMs: 2000, maxMoves: 2000, seed: 1 });
    // The lab seats 22: class A (20) fits, class B (25) does not.
    expect(r.placed.filter((l) => l.classId === 'A')).toHaveLength(2);
    expect(r.placed.filter((l) => l.classId === 'B')).toHaveLength(0);
    expect(r.unplaced[0]?.reason).toContain('no lab is big enough for 25 students');
  });

  it('respects a teacher daily limit', () => {
    const input = tinyFixture();
    input.teachers = input.teachers.map((t) => (t.id === 'tm' ? { ...t, maxPerDay: 2 } : t));
    const r = solve(input, { timeBudgetMs: 2000, maxMoves: 4000, seed: 5 });
    expect(r.status).toBe('complete');
    const perDay = new Map<number, number>();
    for (const l of r.placed.filter((x) => x.teacherId === 'tm'))
      perDay.set(l.day, (perDay.get(l.day) ?? 0) + 1);
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(2);
    expect(validateTimetable(input, r.placed, r.unplaced)).toEqual([]);
  });

  it('is repeatable with the same seed and move limit', () => {
    const a = solve(tinyFixture(), { timeBudgetMs: 5000, maxMoves: 3000, seed: 9 });
    const b = solve(tinyFixture(), { timeBudgetMs: 5000, maxMoves: 3000, seed: 9 });
    expect(b.placed).toEqual(a.placed);
    expect(b.score).toEqual(a.score);
  });

  it('pins a fixed lesson and counts it toward the periods per week', () => {
    const input = tinyFixture();
    input.fixed = [
      { classId: 'A', subjectId: 'math', day: 3, periodId: 'p2', teacherId: 'tm', roomId: null },
    ];
    const r = solve(input, { timeBudgetMs: 2000, maxMoves: 3000, seed: 4 });
    expect(r.status).toBe('complete');
    const pinned = r.placed.find((l) => l.fixed);
    expect(pinned).toMatchObject({ classId: 'A', subjectId: 'math', day: 3, periodId: 'p2' });
    expect(r.placed.filter((l) => l.classId === 'A' && l.subjectId === 'math')).toHaveLength(3);
    expect(validateTimetable(input, r.placed, r.unplaced)).toEqual([]);
  });

  it('reports a pinned lesson that clashes instead of dropping it silently', () => {
    const input = tinyFixture();
    input.fixed = [
      { classId: 'A', subjectId: 'math', day: 1, periodId: 'p1', teacherId: 'tm', roomId: null },
      { classId: 'B', subjectId: 'math', day: 1, periodId: 'p1', teacherId: 'tm', roomId: null },
    ];
    const r = solve(input, { timeBudgetMs: 2000, maxMoves: 1000, seed: 1 });
    expect(r.issues.some((i) => i.code === 'fixed_clash')).toBe(true);
    expect(r.unplaced.some((u) => u.code === 'conflict' && u.classId === 'B')).toBe(true);
    expect(validateTimetable(input, r.placed, r.unplaced)).toEqual([]);
  });
});

describe('soft score', () => {
  const mk = (rows: [string, string, number, string, string][]) =>
    rows.map(([c, s, d, p, t]) => lesson(c, s, d, p, t));

  it('a gap-free timetable scores 100 and a hand-worked one with gaps scores 63', () => {
    const input = tinyFixture();
    const tight = mk([
      ['A', 'math', 1, 'p1', 'tm'],
      ['B', 'math', 1, 'p2', 'tm'],
      ['B', 'eng', 1, 'p1', 'te'],
      ['A', 'eng', 1, 'p2', 'te'],
      ['A', 'math', 3, 'p1', 'tm'],
      ['B', 'math', 3, 'p2', 'tm'],
      ['B', 'eng', 3, 'p1', 'te'],
      ['A', 'eng', 3, 'p2', 'te'],
      ['A', 'math', 5, 'p1', 'tm'],
      ['B', 'math', 5, 'p2', 'tm'],
      ['B', 'eng', 5, 'p1', 'te'],
      ['A', 'eng', 5, 'p2', 'te'],
    ]);
    expect(validateTimetable(input, tight, null)).toEqual([]);
    expect(scoreOf(input, tight)).toMatchObject({ penalty: 0, quality: 100 });
    // Mr Math teaches p1 and p3, Ms English p2 and p4, every day: 6 gaps x weight 3 = 18.
    const gappy = mk([
      ['A', 'math', 1, 'p1', 'tm'],
      ['B', 'math', 1, 'p3', 'tm'],
      ['A', 'eng', 1, 'p2', 'te'],
      ['B', 'eng', 1, 'p4', 'te'],
      ['A', 'math', 3, 'p1', 'tm'],
      ['B', 'math', 3, 'p3', 'tm'],
      ['A', 'eng', 3, 'p2', 'te'],
      ['B', 'eng', 3, 'p4', 'te'],
      ['A', 'math', 5, 'p1', 'tm'],
      ['B', 'math', 5, 'p3', 'tm'],
      ['A', 'eng', 5, 'p2', 'te'],
      ['B', 'eng', 5, 'p4', 'te'],
    ]);
    expect(validateTimetable(input, gappy, null)).toEqual([]);
    const s = scoreOf(input, gappy);
    expect(s.breakdown.teacherGaps).toBe(6);
    expect(s.penalty).toBe(18);
    expect(s.quality).toBe(63); // round(100 - 100 * 18 / (12 lessons * 4)) = round(62.5)
  });

  it('counts a repeated subject in one day, a preferred-hours miss and a long run', () => {
    const input = tinyFixture();
    input.preferred = [{ teacherId: 'te', day: 1, startMin: hm(8), endMin: hm(8) + 45 }];
    input.teachers = input.teachers.map((t) => ({ ...t }));
    // Class A: maths twice on Monday (p1, p2). Ms English teaches Monday p3 (outside her preferred p1).
    const rows = mk([
      ['A', 'math', 1, 'p1', 'tm'],
      ['A', 'math', 1, 'p2', 'tm'],
      ['A', 'math', 3, 'p1', 'tm'],
      ['A', 'eng', 1, 'p3', 'te'],
    ]);
    const s = scoreOf(input, rows);
    expect(s.breakdown.subjectRepeats).toBe(1);
    expect(s.breakdown.notPreferred).toBe(1);
    expect(s.breakdown.consecutive).toBe(0);
    // Four lessons in a row for a teacher: 1 period beyond the comfortable 3.
    const long = mk([
      ['A', 'math', 1, 'p1', 'tm'],
      ['B', 'math', 1, 'p2', 'tm'],
      ['A', 'eng', 1, 'p3', 'tm'],
      ['B', 'eng', 1, 'p4', 'tm'],
    ]);
    expect(scoreOf(input, long).breakdown.consecutive).toBe(1);
  });
});

describe('the 20 class / 30 teacher / 12 room fixture', () => {
  it('generates with zero hard violations, checked independently', () => {
    const input = bigFixture();
    expect(input.classes).toHaveLength(20);
    expect(input.teachers).toHaveLength(30);
    expect(input.rooms).toHaveLength(12);
    expect(input.rooms.filter((r) => r.type === 'lab')).toHaveLength(2);
    expect(input.days).toHaveLength(6);
    expect(input.periods.filter((p) => !p.isBreak)).toHaveLength(8);
    const pre = preflight(input);
    expect(pre.issues.filter((i) => i.severity === 'error')).toEqual([]);

    const progress: number[] = [];
    const r = solve(input, {
      timeBudgetMs: 25_000,
      maxMoves: 250_000,
      seed: 7,
      onProgress: (p) => progress.push(p),
    });
    const need = input.requirements.reduce((n, q) => n + q.periodsPerWeek, 0);
    expect(r.unplaced).toEqual([]);
    expect(r.status).toBe('complete');
    expect(r.placed).toHaveLength(need);
    expect(validateTimetable(input, r.placed, r.unplaced)).toEqual([]);
    // the two pinned lessons are where they were pinned
    for (const f of input.fixed)
      expect(
        r.placed.some(
          (l) => l.fixed && l.classId === f.classId && l.day === f.day && l.periodId === f.periodId,
        ),
      ).toBe(true);
    // the reported score is what an independent recount gives
    const hand = penaltyByHand(input, r.placed);
    expect(r.score.penalty).toBeCloseTo(hand.penalty, 0);
    expect(r.score.breakdown.teacherGaps).toBe(hand.gaps);
    expect(r.score.breakdown.subjectRepeats).toBe(hand.repeats);
    expect(r.score.breakdown.notPreferred).toBe(hand.notPref);
    expect(r.score.breakdown.consecutive).toBe(hand.over);
    expect(r.score.quality).toBeGreaterThan(50);
    expect(progress.at(-1)).toBe(100);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    console.log(
      `big fixture: ${r.stats.placed} lessons, ${r.stats.attempts} attempt(s), ${r.stats.backtracks} backtracks, ${r.stats.moves} moves, ${r.stats.ms} ms, penalty ${r.score.penalty}, quality ${r.score.quality}`,
    );
  });

  it('local search improves on the first feasible timetable', () => {
    const input = bigFixture();
    const first = solve(input, { timeBudgetMs: 20_000, maxMoves: 0, seed: 7 });
    const better = solve(input, { timeBudgetMs: 20_000, maxMoves: 250_000, seed: 7 });
    expect(first.unplaced).toEqual([]);
    expect(better.unplaced).toEqual([]);
    expect(better.score.penalty).toBeLessThan(first.score.penalty);
    expect(validateTimetable(input, better.placed, better.unplaced)).toEqual([]);
  });
});

describe('async driver and busy rooms', () => {
  it('solveAsync lets the event loop run and finds the same kind of timetable', async () => {
    const input = bigFixture();
    let ticks = 0;
    const timer = setInterval(() => ticks++, 5);
    const seen: number[] = [];
    const r = await solveAsync(input, {
      timeBudgetMs: 6000,
      maxMoves: 300_000,
      seed: 11,
      onProgress: (p) => seen.push(p),
    });
    clearInterval(timer);
    expect(r.unplaced).toEqual([]);
    expect(validateTimetable(input, r.placed, r.unplaced)).toEqual([]);
    expect(ticks).toBeGreaterThan(0); // timers fired while it was solving
    expect(seen.at(-1)).toBe(100);
  });

  it('keeps out of rooms that other classes use', () => {
    const input = tinyFixture();
    input.requirements = [
      {
        id: 'q',
        classId: 'A',
        subjectId: 'phy',
        subjectName: 'Physics',
        teacherId: 'tm',
        periodsPerWeek: 3,
        roomType: 'lab',
        allowDouble: false,
      },
    ];
    // The only lab is taken by another class on Monday and Wednesday all morning.
    input.externalRoomBusy = [
      { roomId: 'lab', day: 1, startMin: hm(0), endMin: hm(23) },
      { roomId: 'lab', day: 3, startMin: hm(0), endMin: hm(23) },
    ];
    const r = solve(input, { timeBudgetMs: 2000, maxMoves: 2000, seed: 1 });
    expect(r.status).toBe('complete');
    expect(new Set(r.placed.map((l) => l.day))).toEqual(new Set([5]));
    expect(validateTimetable(input, r.placed, r.unplaced)).toEqual([]);
    const clash = validateTimetable(input, [lesson('A', 'phy', 1, 'p1', 'tm', 'lab')], null).map(
      (v) => v.code,
    );
    expect(clash).toContain('room_clash');
  });
});
