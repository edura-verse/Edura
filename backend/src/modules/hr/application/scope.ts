import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { notifyUsers, type Payload } from '../../communications/application/notify.js';

/**
 * The staff role (`mr`) applies where the session is: an organization-wide role (no campus), or a
 * role in the campus the person is signed in to. At organization level (no campus set) every role counts.
 */
export const HERE = sql`(mr.campus_id is null or nullif(current_setting('app.campus_id', true), '') is null
  or mr.campus_id = nullif(current_setting('app.campus_id', true), '')::uuid)`;

/** Staff = an active member with any role but student and guardian, working here. */
const STAFF = sql`m.status = 'active' and exists (
  select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
  where mr.membership_id = m.id and r.key not in ('student', 'guardian') and ${HERE})`;

/** Everyone currently on staff. */
export async function staffIds(tx: Tx): Promise<string[]> {
  const r = await tx.execute<{ user_id: string }>(
    sql`select m.user_id from memberships m where ${STAFF}`,
  );
  return r.rows.map((x) => x.user_id);
}

/** 404 unless this person is on staff here (or was: `includeLeft` also accepts a suspended member, for exits and history). */
export async function assertStaff(tx: Tx, userId: string, includeLeft = false) {
  const r = await tx.execute(sql`
    select 1 from memberships m
    where m.user_id = ${userId}
      and (${includeLeft ? sql`m.status in ('active', 'suspended')` : sql`m.status = 'active'`})
      and exists (select 1 from membership_roles mr join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
                  where mr.membership_id = m.id and r.key not in ('student', 'guardian') and ${HERE})`);
  if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
}

/**
 * The campus a person's records belong to: where the actor is signed in, else the person's first
 * campus role, else the organization's first active campus (so a record always has a campus).
 */
export async function campusOf(tx: Tx, a: Actor, userId: string): Promise<string> {
  if ('campusId' in a.campus) return a.campus.campusId;
  const r = await tx.execute<{ id: string | null }>(sql`
    select coalesce(
      (select mr.campus_id from membership_roles mr join memberships m on m.id = mr.membership_id
        where m.user_id = ${userId} and mr.campus_id is not null order by mr.campus_id limit 1),
      (select id from campuses where status = 'active' order by created_at, id limit 1)) as id`);
  const id = r.rows[0]?.id;
  if (!id) throw new AppError('CAMPUS_NOT_SELECTED');
  return id;
}

/**
 * In-app notifications for staff. A notification belongs to a campus: inside a campus that is the
 * campus, at organization level each person's own (first campus role, else the first campus).
 */
export async function notifyStaff(
  tx: Tx,
  a: Actor,
  userIds: string[],
  p: Omit<Payload, 'campusId'>,
): Promise<void> {
  if (!userIds.length) return;
  if ('campusId' in a.campus) {
    await notifyUsers(tx, a.institutionId, userIds, { ...p, campusId: a.campus.campusId });
    return;
  }
  const rows = await tx.execute<{ user_id: string; campus_id: string | null }>(sql`
    select s.u as user_id, coalesce(
      (select mr.campus_id from membership_roles mr join memberships m on m.id = mr.membership_id
        where m.user_id = s.u and mr.campus_id is not null order by mr.campus_id limit 1),
      (select id from campuses where status = 'active' order by created_at, id limit 1)) as campus_id
    from unnest(array[${inList(userIds)}]::uuid[]) as s(u)`);
  const byCampus = new Map<string, string[]>();
  for (const r of rows.rows)
    if (r.campus_id) byCampus.set(r.campus_id, [...(byCampus.get(r.campus_id) ?? []), r.user_id]);
  for (const [campusId, ids] of byCampus)
    await notifyUsers(tx, a.institutionId, ids, { ...p, campusId });
}
