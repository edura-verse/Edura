import { buildSlots, overlapMatrix } from './slots.js';
import type { GenInput, GenRoom, Issue, Unplaced } from './types.js';

export interface Blocked {
  reason: string;
  code: Unplaced['code'];
}
export interface Preflight {
  issues: Issue[];
  /** Requirements that cannot be placed at all (no such teacher, no suitable room). Keyed by requirement id. */
  blocked: Map<string, Blocked>;
}

const TYPE_LABEL = { classroom: 'classroom', lab: 'lab', computer: 'computer room', hall: 'hall' };

/**
 * Checks the input before solving and reports impossible demand: a class with more required
 * periods than slots, a teacher with more required periods than hours available, a subject that
 * needs a room type nobody has. The solver still runs on whatever can be placed.
 */
export function preflight(input: GenInput): Preflight {
  const issues: Issue[] = [];
  const blocked = new Map<string, Blocked>();
  const sl = buildSlots(input);
  const cName = (id: string) => input.classes.find((c) => c.id === id)?.name ?? id;
  const tName = (id: string) => input.teachers.find((t) => t.id === id)?.name ?? id;
  const teacherIndex = new Map(input.teachers.map((t, i) => [t.id, i]));

  if (sl.D === 0) {
    issues.push({
      severity: 'error',
      code: 'no_working_days',
      message: 'The institute has no working days set, so no lesson can be placed.',
    });
  }
  if (sl.P === 0) {
    issues.push({
      severity: 'error',
      code: 'no_teaching_periods',
      message: 'There are no teaching periods (only breaks, or none defined) for this campus.',
    });
  }
  if (sl.S === 0) {
    for (const r of input.requirements)
      if (r.periodsPerWeek > 0)
        blocked.set(r.id, {
          reason: `${r.subjectName} ${cName(r.classId)}: there are no teaching slots in the week`,
          code: 'impossible_demand',
        });
    return { issues, blocked };
  }

  // Class demand against the week's slots.
  const demandByClass = new Map<string, number>();
  for (const r of input.requirements)
    demandByClass.set(r.classId, (demandByClass.get(r.classId) ?? 0) + r.periodsPerWeek);
  for (const [classId, need] of demandByClass)
    if (need > sl.S)
      issues.push({
        severity: 'error',
        code: 'class_overbooked',
        classId,
        message: `${cName(classId)} needs ${need} periods a week but has only ${sl.S} teaching slots (${sl.D} days x ${sl.P} periods).`,
      });

  // Teacher demand against availability and limits.
  const blockedMatrix = overlapMatrix(
    sl,
    [...input.unavailable, ...input.externalBusy],
    teacherIndex,
    input.teachers.length,
  );
  const demandByTeacher = new Map<string, number>();
  for (const r of input.requirements) {
    if (!r.teacherId) {
      if (r.periodsPerWeek > 0)
        issues.push({
          severity: 'warning',
          code: 'teacher_unassigned',
          classId: r.classId,
          subjectId: r.subjectId,
          message: `${r.subjectName} ${cName(r.classId)} has no teacher assigned; its lessons are placed without a teacher.`,
        });
      continue;
    }
    if (!teacherIndex.has(r.teacherId)) {
      issues.push({
        severity: 'error',
        code: 'teacher_missing',
        classId: r.classId,
        subjectId: r.subjectId,
        teacherId: r.teacherId,
        message: `${r.subjectName} ${cName(r.classId)}: its teacher is not an active teacher of this campus.`,
      });
      blocked.set(r.id, {
        reason: `${r.subjectName} ${cName(r.classId)}: its teacher is not an active teacher of this campus`,
        code: 'impossible_demand',
      });
      continue;
    }
    demandByTeacher.set(r.teacherId, (demandByTeacher.get(r.teacherId) ?? 0) + r.periodsPerWeek);
  }
  for (const [teacherId, need] of demandByTeacher) {
    const t = input.teachers[teacherIndex.get(teacherId) as number];
    if (!t) continue;
    const ti = teacherIndex.get(teacherId) as number;
    let available = 0;
    let byDay = 0;
    for (let d = 0; d < sl.D; d++) {
      let free = 0;
      for (let p = 0; p < sl.P; p++) if (!blockedMatrix[ti * sl.S + d * sl.P + p]) free++;
      available += free;
      byDay += t.maxPerDay === null ? free : Math.min(free, t.maxPerDay);
    }
    if (need > available)
      issues.push({
        severity: 'error',
        code: 'teacher_overbooked',
        teacherId,
        message: `${t.name} has ${need} required periods but only ${available} available slots (after availability and lessons in other campuses).`,
      });
    else if (t.maxPerWeek !== null && need > t.maxPerWeek)
      issues.push({
        severity: 'error',
        code: 'teacher_overbooked',
        teacherId,
        message: `${t.name} has ${need} required periods but a weekly limit of ${t.maxPerWeek}.`,
      });
    else if (need > byDay)
      issues.push({
        severity: 'error',
        code: 'teacher_day_capacity',
        teacherId,
        message: `${t.name} has ${need} required periods but at most ${byDay} fit under the daily limit of ${t.maxPerDay ?? 'none'} and the available hours.`,
      });
  }

  // Rooms: every requirement that needs a type must have a room of it that seats the class.
  const sizeOf = (id: string) => input.classes.find((c) => c.id === id)?.size ?? null;
  const fits = (room: GenRoom, size: number | null) =>
    room.capacity === null || size === null || room.capacity >= size;
  const needByType = new Map<string, number>();
  for (const r of input.requirements) {
    if (!r.roomType || r.periodsPerWeek <= 0 || blocked.has(r.id)) continue;
    const ofType = input.rooms.filter((x) => x.type === r.roomType);
    const size = sizeOf(r.classId);
    if (ofType.length === 0) {
      issues.push({
        severity: 'error',
        code: 'no_room_of_type',
        classId: r.classId,
        subjectId: r.subjectId,
        message: `${r.subjectName} ${cName(r.classId)} needs a ${TYPE_LABEL[r.roomType]} but the campus has none.`,
      });
      blocked.set(r.id, {
        reason: `${r.subjectName} ${cName(r.classId)}: the campus has no ${TYPE_LABEL[r.roomType]}`,
        code: 'impossible_demand',
      });
    } else if (!ofType.some((x) => fits(x, size))) {
      issues.push({
        severity: 'error',
        code: 'no_room_big_enough',
        classId: r.classId,
        subjectId: r.subjectId,
        message: `${r.subjectName} ${cName(r.classId)} needs a ${TYPE_LABEL[r.roomType]} for ${size} students but the biggest seats ${Math.max(...ofType.map((x) => x.capacity ?? 0))}.`,
      });
      blocked.set(r.id, {
        reason: `${r.subjectName} ${cName(r.classId)}: no ${TYPE_LABEL[r.roomType]} is big enough for ${size} students`,
        code: 'impossible_demand',
      });
    } else needByType.set(r.roomType, (needByType.get(r.roomType) ?? 0) + r.periodsPerWeek);
  }
  for (const [type, need] of needByType) {
    const supply = input.rooms.filter((x) => x.type === type).length * sl.S;
    if (need > supply)
      issues.push({
        severity: 'error',
        code: 'room_type_overbooked',
        message: `Lessons that need a ${TYPE_LABEL[type as keyof typeof TYPE_LABEL]} add up to ${need} periods a week but the campus's ${TYPE_LABEL[type as keyof typeof TYPE_LABEL]}s give only ${supply}.`,
      });
  }
  return { issues, blocked };
}
