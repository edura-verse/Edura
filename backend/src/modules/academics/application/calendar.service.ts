import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { guardiansOf, notifyUsers } from '../../communications/application/notify.js';
import { calendarEvents } from '../infrastructure/schema.js';

export type Audience = 'staff' | 'students' | 'guardians';
export interface EventInput {
  title: string;
  category: 'event' | 'holiday' | 'exam' | 'meeting' | 'deadline' | 'other';
  startsOn: string;
  endsOn: string;
  description?: string | null;
  audience: Audience[];
}

/** Which audiences a person belongs to, from their role keys. Staff is anyone who is not family. */
export function audiencesOf(roles: string[]): Audience[] {
  const out = new Set<Audience>();
  for (const r of roles)
    out.add(r === 'student' ? 'students' : r === 'guardian' ? 'guardians' : 'staff');
  return [...out];
}

const day = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * Tells the event's audience about a newly published event (in-app). Per campus: staff with a role
 * there or an organization-wide one, its active students, and their guardians. A campus event
 * reaches its campus; a shared one (no campus) every active campus, each person once. The
 * notifications are filed under that campus (they must have one, even when published at
 * organization level). The publisher is not notified.
 */
export async function notifyEvent(
  tx: Tx,
  institutionId: string,
  publisherId: string,
  ev: {
    id: string;
    title: string;
    category: string;
    startsOn: string;
    endsOn: string;
    description: string | null;
    audience: string[];
    campusId: string | null;
  },
): Promise<number> {
  const when =
    ev.startsOn === ev.endsOn ? day(ev.startsOn) : `${day(ev.startsOn)} to ${day(ev.endsOn)}`;
  const about = ev.description?.trim();
  const payload = {
    kind: 'calendar_event',
    title: `${ev.category === 'event' ? 'New event' : `New ${ev.category}`}: ${ev.title}`,
    body: about ? `${when}. ${about.length > 200 ? `${about.slice(0, 200)}…` : about}` : `${when}.`,
    link: `/academics/calendar?event=${ev.id}`,
  };
  const campuses = ev.campusId
    ? [ev.campusId]
    : (
        await tx.execute<{ id: string }>(sql`select id from campuses where status = 'active'`)
      ).rows.map((c) => c.id);
  const seen = new Set([publisherId]);
  let sent = 0;
  for (const campus of campuses) {
    const staff = ev.audience.includes('staff')
      ? (
          await tx.execute<{ u: string }>(sql`
            select distinct m.user_id as u from memberships m
            join membership_roles mr on mr.membership_id = m.id
            join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
            where m.status = 'active' and r.key not in ('student', 'guardian')
              and (mr.campus_id is null or mr.campus_id = ${campus}::uuid)`)
        ).rows.map((r) => r.u)
      : [];
    const kids =
      ev.audience.includes('students') || ev.audience.includes('guardians')
        ? (
            await tx.execute<{ u: string }>(sql`
              select s.user_id as u from students s
              join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id
                and m.status = 'active'
              where s.archived_at is null and s.campus_id = ${campus}::uuid`)
          ).rows.map((r) => r.u)
        : [];
    const to = [
      ...staff,
      ...(ev.audience.includes('students') ? kids : []),
      ...(ev.audience.includes('guardians') ? await guardiansOf(tx, kids) : []),
    ].filter((u) => !seen.has(u));
    for (const u of to) seen.add(u);
    sent += await notifyUsers(tx, institutionId, to, { ...payload, campusId: campus });
  }
  return sent;
}

@Injectable()
export class CalendarService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** Managers see drafts too; everyone else only published events addressed to them. */
  list(
    a: Actor,
    scope: {
      manager: boolean;
      audiences: Audience[];
      from?: string;
      to?: string;
      category?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute<{
        id: string;
        title: string;
        category: string;
        starts_on: string;
        ends_on: string;
        description: string | null;
        audience: string[];
        status: string;
      }>(sql`
        select id, title, category, starts_on::text, ends_on::text, description, audience, status
        from calendar_events
        where true
          ${
            scope.manager
              ? sql``
              : sql`and status = 'published' and audience && array[${sql.join(
                  scope.audiences.map((x) => sql`${x}`),
                  sql`, `,
                )}]::text[]`
          }
          ${scope.from ? sql`and ends_on >= ${scope.from}::date` : sql``}
          ${scope.to ? sql`and starts_on <= ${scope.to}::date` : sql``}
          ${scope.category ? sql`and category = ${scope.category}` : sql``}
        order by starts_on, title`);
      return r.rows.map((x) => ({
        id: x.id,
        title: x.title,
        category: x.category,
        startsOn: x.starts_on,
        endsOn: x.ends_on,
        description: x.description,
        audience: x.audience,
        status: x.status,
      }));
    });
  }

  create(a: Actor, input: EventInput & { publish?: boolean }) {
    return this.tenant(a, async (tx) => {
      const { publish, ...rest } = input;
      const [row] = await tx
        .insert(calendarEvents)
        .values({
          institutionId: a.institutionId,
          ...rest,
          createdBy: a.userId,
          status: publish ? 'published' : 'draft',
        })
        .returning({ id: calendarEvents.id, campusId: calendarEvents.campusId });
      const notified = publish
        ? await notifyEvent(tx, a.institutionId, a.userId, {
            ...rest,
            id: row?.id as string,
            description: rest.description ?? null,
            campusId: row?.campusId ?? null,
          })
        : 0;
      await this.audit(tx, a, 'calendar.event_created', 'calendar_event', row?.id, {
        published: Boolean(publish),
        notified,
      });
      return { id: row?.id as string };
    });
  }

  update(a: Actor, id: string, input: Partial<EventInput>) {
    return this.tenant(a, async (tx) => {
      if (!Object.keys(input).length) return;
      const r = await tx
        .update(calendarEvents)
        .set(input)
        .where(eq(calendarEvents.id, id))
        .returning({ id: calendarEvents.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'calendar.event_updated', 'calendar_event', id);
    });
  }

  /** Publishing a draft notifies its audience; re-publishing or unpublishing notifies nobody. */
  setStatus(a: Actor, id: string, status: 'draft' | 'published') {
    return this.tenant(a, async (tx) => {
      const [before] = await tx
        .select({ status: calendarEvents.status })
        .from(calendarEvents)
        .where(eq(calendarEvents.id, id));
      const r = await tx
        .update(calendarEvents)
        .set({ status })
        .where(eq(calendarEvents.id, id))
        .returning();
      const ev = r[0];
      if (!ev || !before) throw new AppError('RESOURCE_NOT_FOUND');
      if (status === 'published' && before.status !== 'published')
        await notifyEvent(tx, a.institutionId, a.userId, ev);
      await this.audit(
        tx,
        a,
        `calendar.event_${status === 'published' ? 'published' : 'unpublished'}`,
        'calendar_event',
        id,
      );
    });
  }

  remove(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx
        .delete(calendarEvents)
        .where(eq(calendarEvents.id, id))
        .returning({ id: calendarEvents.id, title: calendarEvents.title });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'calendar.event_deleted', 'calendar_event', id, {
        title: r[0]?.title,
      });
    });
  }
}
