import { sql } from 'drizzle-orm';
import type { Tx } from '../../../../platform/db/db.js';
import { AppError } from '../../../../platform/errors/app-error.js';

/** The institute's working days (ISO weekdays); Monday to Saturday until it sets them. */
export async function workingDaysOf(tx: Tx): Promise<number[]> {
  const row = (
    await tx.execute<{ working_days: number[] }>(
      sql`select working_days from institution_settings limit 1`,
    )
  ).rows[0];
  return row?.working_days?.length ? row.working_days.map(Number) : [1, 2, 3, 4, 5, 6];
}

export async function assertWorkingDay(tx: Tx, day: number): Promise<void> {
  if (!(await workingDaysOf(tx)).includes(day)) throw new AppError('TIMETABLE_NOT_WORKING_DAY');
}

/**
 * Students in a class: those enrolled now, else the class's planned capacity, else unknown (null).
 * Unknown never refuses a room.
 */
export async function classSizeOf(tx: Tx, classId: string): Promise<number | null> {
  const row = (
    await tx.execute<{ size: number | null }>(sql`
      select coalesce(nullif((select count(*)::int from class_enrolments ce
                              where ce.class_id = c.id and ce.status = 'enrolled'), 0), c.capacity) as size
      from classes c where c.id = ${classId}`)
  ).rows[0];
  return row?.size ?? null;
}

/** A room with a known number of seats must seat the class; a room with no capacity set is never refused. */
export async function assertRoomFits(tx: Tx, roomId: string, classId: string): Promise<void> {
  const room = (
    await tx.execute<{ capacity: number | null }>(
      sql`select capacity from rooms where id = ${roomId}`,
    )
  ).rows[0];
  if (!room) throw new AppError('RESOURCE_NOT_FOUND');
  if (room.capacity === null) return;
  const size = await classSizeOf(tx, classId);
  if (size !== null && room.capacity < size) throw new AppError('TIMETABLE_ROOM_TOO_SMALL');
}
