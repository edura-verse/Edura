import { sql } from 'drizzle-orm';
import type { Tx } from '../../../../platform/db/db.js';
import type {
  GenClass,
  GenFixed,
  GenInput,
  GenInterval,
  GenPeriod,
  GenRequirement,
  GenRoom,
  GenRoomInterval,
  GenTeacher,
  RoomType,
} from '../domain/types.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A uuid[] literal; every id is checked first, so nothing but uuids is ever embedded in the SQL. */
export const uuidArray = (ids: string[]) => {
  for (const id of ids) if (!UUID.test(id)) throw new Error('not a uuid');
  return sql.raw(`'{${ids.join(',')}}'::uuid[]`);
};

/** "08:40:00" -> 520 */
export const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const fromMin = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export interface LoadedInput {
  input: GenInput;
  /** Classes that are being generated (the version's scope). */
  classIds: string[];
  /** id -> display name for classes, teachers, rooms, subjects (to turn ids in messages into names). */
  names: Map<string, string>;
}

/**
 * Everything the solver and the validator need for one campus, read inside the caller's tenant
 * transaction. The scope is the campus's classes of the current academic year (or the given
 * subset); lessons of every OTHER class, in this or any other campus, are not regenerated, so
 * they count as busy teachers and rooms.
 */
export async function loadGenInput(
  tx: Tx,
  args: { campusId: string; classIds?: string[] | null },
): Promise<LoadedInput> {
  const { campusId } = args;
  const names = new Map<string, string>();

  const settings = (
    await tx.execute<{ working_days: number[] }>(
      sql`select working_days from institution_settings limit 1`,
    )
  ).rows[0];
  const days = settings?.working_days?.length
    ? settings.working_days.map(Number)
    : [1, 2, 3, 4, 5, 6];

  const periods: GenPeriod[] = (
    await tx.execute<{
      id: string;
      period_no: number;
      starts_at: string;
      ends_at: string;
      is_break: boolean;
    }>(
      sql`select id, period_no, starts_at::text, ends_at::text, is_break from timetable_periods
          where campus_id = ${campusId} or campus_id is null order by starts_at`,
    )
  ).rows.map((p) => ({
    id: p.id,
    periodNo: p.period_no,
    startMin: toMin(p.starts_at),
    endMin: toMin(p.ends_at),
    isBreak: p.is_break,
  }));

  const wanted = args.classIds?.length ? args.classIds : null;
  const classRows = (
    await tx.execute<{ id: string; name: string; section: string | null; size: number | null }>(sql`
      select c.id, c.name, sec.name as section,
             coalesce(nullif((select count(*)::int from class_enrolments ce
                              where ce.class_id = c.id and ce.status = 'enrolled'), 0), c.capacity) as size
      from classes c left join sections sec on sec.id = c.section_id
      where c.campus_id = ${campusId}
        and (c.session_id is null or c.session_id in
             (select id from academic_sessions where is_current and (campus_id = ${campusId} or campus_id is null)))
        ${wanted ? sql`and c.id = any(${uuidArray(wanted)})` : sql``}
      order by c.name, sec.name`)
  ).rows;
  const classes: GenClass[] = classRows.map((c) => {
    const name = c.section ? `${c.name} (${c.section})` : c.name;
    names.set(c.id, name);
    return { id: c.id, name, size: c.size };
  });
  const classIds = classes.map((c) => c.id);
  const idList = uuidArray(classIds);

  const reqRows = classIds.length
    ? (
        await tx.execute<{
          class_id: string;
          subject_id: string;
          subject: string;
          teacher_user_id: string | null;
          periods_per_week: number;
          needs_room_type: RoomType | null;
          allow_double: boolean;
        }>(sql`
          select cs.class_id, cs.subject_id, s.name as subject, cs.teacher_user_id, cs.periods_per_week,
                 cs.needs_room_type, cs.allow_double
          from class_subjects cs join subjects s on s.id = cs.subject_id
          where cs.class_id = any(${idList}) and cs.periods_per_week > 0
          order by cs.class_id, s.name`)
      ).rows
    : [];
  const requirements: GenRequirement[] = reqRows.map((r) => {
    names.set(r.subject_id, r.subject);
    return {
      id: `${r.class_id}:${r.subject_id}`,
      classId: r.class_id,
      subjectId: r.subject_id,
      subjectName: r.subject,
      teacherId: r.teacher_user_id,
      periodsPerWeek: r.periods_per_week,
      roomType: r.needs_room_type,
      allowDouble: r.allow_double,
    };
  });

  const fixed: GenFixed[] = classIds.length
    ? (
        await tx.execute<{
          class_id: string;
          subject_id: string;
          day: number;
          period_id: string;
          teacher_user_id: string | null;
          room_id: string | null;
        }>(sql`select class_id, subject_id, day, period_id, teacher_user_id, room_id from fixed_lessons
               where campus_id = ${campusId} and class_id = any(${idList})`)
      ).rows.map((f) => ({
        classId: f.class_id,
        subjectId: f.subject_id,
        day: Number(f.day),
        periodId: f.period_id,
        teacherId: f.teacher_user_id,
        roomId: f.room_id,
      }))
    : [];
  // A pinned lesson of a subject the class has no requirement for still needs its subject's name.
  const known = new Set(requirements.map((r) => r.subjectId));
  const strays = [...new Set(fixed.map((f) => f.subjectId).filter((s) => !known.has(s)))];
  if (strays.length) {
    const rows = (
      await tx.execute<{ id: string; name: string }>(
        sql`select id, name from subjects where id = any(${uuidArray(strays)})`,
      )
    ).rows;
    for (const r of rows) names.set(r.id, r.name);
  }

  const teacherIds = [
    ...new Set(
      [...requirements.map((r) => r.teacherId), ...fixed.map((f) => f.teacherId)].filter(
        (t): t is string => Boolean(t),
      ),
    ),
  ];
  const teachers: GenTeacher[] = teacherIds.length
    ? (
        await tx.execute<{
          user_id: string;
          name: string;
          max_per_day: number | null;
          max_per_week: number | null;
          max_consecutive: number | null;
        }>(sql`
          select u.id as user_id, u.display_name as name, l.max_per_day, l.max_per_week, l.max_consecutive
          from users u
          join memberships m on m.user_id = u.id and m.status = 'active'
          left join teacher_load_limits l on l.staff_user_id = u.id and l.institution_id = m.institution_id
          where u.id = any(${uuidArray(teacherIds)})`)
      ).rows.map((t) => {
        names.set(t.user_id, t.name);
        return {
          id: t.user_id,
          name: t.name,
          maxPerDay: t.max_per_day === null ? null : Number(t.max_per_day),
          maxPerWeek: t.max_per_week === null ? null : Number(t.max_per_week),
          maxConsecutive: t.max_consecutive === null ? null : Number(t.max_consecutive),
        };
      })
    : [];
  // Names of teachers that are not active (they are reported as missing, by name).
  const lost = teacherIds.filter((t) => !teachers.some((x) => x.id === t));
  if (lost.length)
    for (const r of (
      await tx.execute<{ id: string; display_name: string }>(
        sql`select id, display_name from users where id = any(${uuidArray(lost)})`,
      )
    ).rows)
      names.set(r.id, r.display_name);

  const rooms: GenRoom[] = (
    await tx.execute<{ id: string; name: string; capacity: number | null; room_type: RoomType }>(
      sql`select id, name, capacity, room_type from rooms where campus_id = ${campusId} order by name`,
    )
  ).rows.map((r) => {
    names.set(r.id, r.name);
    return { id: r.id, name: r.name, type: r.room_type, capacity: r.capacity };
  });

  const avail = (
    await tx.execute<{
      staff_user_id: string;
      day: number;
      kind: string;
      starts_at: string;
      ends_at: string;
    }>(
      sql`select ta.staff_user_id, ta.day, ta.kind, p.starts_at::text, p.ends_at::text
          from teacher_availability ta join timetable_periods p on p.id = ta.period_id
          where ta.campus_id = ${campusId}`,
    )
  ).rows;
  const iv = (r: {
    staff_user_id: string;
    day: number;
    starts_at: string;
    ends_at: string;
  }): GenInterval => ({
    teacherId: r.staff_user_id,
    day: Number(r.day),
    startMin: toMin(r.starts_at),
    endMin: toMin(r.ends_at),
  });
  const unavailable = avail.filter((a) => a.kind === 'unavailable').map(iv);
  const preferred = avail.filter((a) => a.kind === 'preferred').map(iv);

  const teacherSet = new Set(teachers.map((t) => t.id));
  const externalBusy: GenInterval[] = (
    await tx.execute<{ teacher_user_id: string; day: number; starts_at: string; ends_at: string }>(
      sql`select teacher_user_id, day, starts_at::text, ends_at::text from timetable_busy_outside(${idList})`,
    )
  ).rows
    .filter((r) => teacherSet.has(r.teacher_user_id))
    .map((r) => ({
      teacherId: r.teacher_user_id,
      day: Number(r.day),
      startMin: toMin(r.starts_at),
      endMin: toMin(r.ends_at),
    }));

  const externalRoomBusy: GenRoomInterval[] = (
    await tx.execute<{ room_id: string; day: number; starts_at: string; ends_at: string }>(
      sql`select e.room_id, e.day, p.starts_at::text, p.ends_at::text
          from timetable_entries e join timetable_periods p on p.id = e.period_id
          where e.room_id is not null and e.campus_id = ${campusId} and not (e.class_id = any(${idList}))`,
    )
  ).rows.map((r) => ({
    roomId: r.room_id,
    day: Number(r.day),
    startMin: toMin(r.starts_at),
    endMin: toMin(r.ends_at),
  }));

  return {
    input: {
      days,
      periods,
      classes,
      teachers,
      rooms,
      requirements,
      unavailable,
      externalBusy,
      preferred,
      externalRoomBusy,
      fixed,
    },
    classIds,
    names,
  };
}

/** Replaces ids in a validator or solver message with the names they stand for. */
export function humanize(message: string, names: Map<string, string>): string {
  return message.replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g,
    (id) => names.get(id) ?? id,
  );
}
