import type { GenInput, PlacedLesson, Violation } from './types.js';

/**
 * INDEPENDENT hard-constraint checker for a generated timetable. It deliberately shares no code
 * with solver.ts, preflight.ts or slots.ts (a test enforces that it imports nothing but types) and
 * works from first principles: clock intervals per lesson, nested loops, string-keyed maps.
 * Returns every violation it finds; an empty array means the timetable honours every hard rule.
 */
export function validateTimetable(
  input: GenInput,
  lessons: PlacedLesson[],
  unplaced: { classId: string; subjectId: string; count: number }[] | null = null,
): Violation[] {
  const out: Violation[] = [];
  const bad = (code: Violation['code'], message: string) => out.push({ code, message });

  const period = new Map(input.periods.map((p) => [p.id, p]));
  const klass = new Map(input.classes.map((c) => [c.id, c]));
  const teacher = new Map(input.teachers.map((t) => [t.id, t]));
  const room = new Map(input.rooms.map((r) => [r.id, r]));
  const need = new Map<string, (typeof input.requirements)[number]>();
  for (const r of input.requirements) need.set(`${r.classId}/${r.subjectId}`, r);
  const overlap = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 && b0 < a1;

  // Each lesson as a clock interval.
  const iv: { l: PlacedLesson; day: number; from: number; to: number }[] = [];
  for (const l of lessons) {
    const p = period.get(l.periodId);
    if (!p) {
      bad('unknown_reference', `period ${l.periodId} does not exist`);
      continue;
    }
    if (!klass.has(l.classId)) bad('unknown_reference', `class ${l.classId} does not exist`);
    if (l.teacherId && !teacher.has(l.teacherId))
      bad('unknown_reference', `teacher ${l.teacherId} does not exist`);
    if (l.roomId && !room.has(l.roomId))
      bad('unknown_reference', `room ${l.roomId} does not exist`);
    if (p.isBreak) bad('break_period', `a lesson of class ${l.classId} sits in a break period`);
    if (!input.days.includes(l.day))
      bad('non_working_day', `a lesson of class ${l.classId} is on non-working day ${l.day}`);
    iv.push({ l, day: l.day, from: p.startMin, to: p.endMin });
  }

  // Pairwise clashes.
  for (let i = 0; i < iv.length; i++) {
    const a = iv[i];
    if (!a) continue;
    for (let j = i + 1; j < iv.length; j++) {
      const b = iv[j];
      if (!b || a.day !== b.day || !overlap(a.from, a.to, b.from, b.to)) continue;
      if (a.l.classId === b.l.classId)
        bad('class_clash', `class ${a.l.classId} has two lessons at the same time on day ${a.day}`);
      if (a.l.teacherId && a.l.teacherId === b.l.teacherId)
        bad(
          'teacher_clash',
          `teacher ${a.l.teacherId} has two lessons at the same time on day ${a.day}`,
        );
      if (a.l.roomId && a.l.roomId === b.l.roomId)
        bad('room_clash', `room ${a.l.roomId} holds two lessons at the same time on day ${a.day}`);
    }
  }

  // Teacher availability and lessons elsewhere.
  for (const x of iv) {
    if (!x.l.teacherId) continue;
    for (const u of input.unavailable)
      if (
        u.teacherId === x.l.teacherId &&
        u.day === x.day &&
        overlap(x.from, x.to, u.startMin, u.endMin)
      )
        bad(
          'teacher_unavailable',
          `teacher ${x.l.teacherId} is unavailable on day ${x.day} ${u.startMin}-${u.endMin}`,
        );
    for (const u of input.externalBusy)
      if (
        u.teacherId === x.l.teacherId &&
        u.day === x.day &&
        overlap(x.from, x.to, u.startMin, u.endMin)
      )
        bad(
          'teacher_external_clash',
          `teacher ${x.l.teacherId} teaches elsewhere on day ${x.day} ${u.startMin}-${u.endMin}`,
        );
  }

  for (const x of iv) {
    if (!x.l.roomId) continue;
    for (const u of input.externalRoomBusy ?? [])
      if (u.roomId === x.l.roomId && u.day === x.day && overlap(x.from, x.to, u.startMin, u.endMin))
        bad(
          'room_clash',
          `room ${x.l.roomId} is in use by another class on day ${x.day} ${u.startMin}-${u.endMin}`,
        );
  }

  // Rooms: required type, seats.
  for (const l of lessons) {
    const r = need.get(`${l.classId}/${l.subjectId}`);
    const rm = l.roomId ? room.get(l.roomId) : undefined;
    if (r?.roomType && !l.roomId)
      bad(
        'room_missing',
        `${r.subjectName} of class ${l.classId} needs a ${r.roomType} but has no room`,
      );
    if (r?.roomType && rm && rm.type !== r.roomType)
      bad(
        'room_type',
        `${r.subjectName} of class ${l.classId} needs a ${r.roomType}, got a ${rm.type}`,
      );
    const size = klass.get(l.classId)?.size ?? null;
    if (rm && rm.capacity !== null && size !== null && rm.capacity < size)
      bad(
        'room_capacity',
        `room ${rm.name} seats ${rm.capacity} but class ${l.classId} has ${size}`,
      );
  }

  // Teacher load limits.
  const ordered = [...input.periods].sort(
    (a, b) => a.startMin - b.startMin || a.periodNo - b.periodNo,
  );
  const position = new Map(ordered.map((p, i) => [p.id, i]));
  for (const t of input.teachers) {
    const mine = iv.filter((x) => x.l.teacherId === t.id);
    if (t.maxPerWeek !== null && mine.length > t.maxPerWeek)
      bad('teacher_max_week', `${t.name} has ${mine.length} lessons, weekly limit ${t.maxPerWeek}`);
    for (const day of new Set(mine.map((x) => x.day))) {
      const today = mine.filter((x) => x.day === day).sort((a, b) => a.from - b.from);
      if (t.maxPerDay !== null && today.length > t.maxPerDay)
        bad(
          'teacher_max_day',
          `${t.name} has ${today.length} lessons on day ${day}, limit ${t.maxPerDay}`,
        );
      if (t.maxConsecutive !== null) {
        let run = 0;
        let prev = -10;
        for (const x of today) {
          const at = position.get(x.l.periodId) ?? -99;
          run = at === prev + 1 ? run + 1 : 1;
          prev = at;
          if (run > t.maxConsecutive) {
            bad(
              'teacher_max_consecutive',
              `${t.name} teaches ${run} periods in a row on day ${day}, limit ${t.maxConsecutive}`,
            );
            break;
          }
        }
      }
    }
  }

  // Every requirement's lessons are accounted for; pinned lessons are present.
  const placedBy = new Map<string, number>();
  for (const l of lessons) {
    const k = `${l.classId}/${l.subjectId}`;
    placedBy.set(k, (placedBy.get(k) ?? 0) + 1);
  }
  const fixedBy = new Map<string, number>();
  for (const f of input.fixed)
    fixedBy.set(
      `${f.classId}/${f.subjectId}`,
      (fixedBy.get(`${f.classId}/${f.subjectId}`) ?? 0) + 1,
    );
  for (const r of input.requirements) {
    const k = `${r.classId}/${r.subjectId}`;
    const have = placedBy.get(k) ?? 0;
    const missing = (unplaced ?? [])
      .filter((u) => `${u.classId}/${u.subjectId}` === k)
      .reduce((n, u) => n + u.count, 0);
    const limit = Math.max(r.periodsPerWeek, fixedBy.get(k) ?? 0);
    if (have > limit)
      bad(
        'count_mismatch',
        `${r.subjectName} of class ${r.classId} has ${have} lessons, needs ${r.periodsPerWeek}`,
      );
    if (unplaced === null ? have < r.periodsPerWeek : have + missing < r.periodsPerWeek)
      bad(
        'count_mismatch',
        `${r.subjectName} of class ${r.classId} has ${have}+${missing} of ${r.periodsPerWeek} lessons accounted for`,
      );
  }
  for (const f of input.fixed) {
    const there = lessons.some(
      (l) =>
        l.classId === f.classId &&
        l.day === f.day &&
        l.periodId === f.periodId &&
        l.subjectId === f.subjectId,
    );
    const reported = (unplaced ?? []).some(
      (u) => u.classId === f.classId && u.subjectId === f.subjectId,
    );
    if (!there && !reported)
      bad(
        'fixed_missing',
        `pinned lesson of class ${f.classId} on day ${f.day} is neither placed nor reported`,
      );
  }
  return out;
}
