import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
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
        .returning({ id: calendarEvents.id });
      await this.audit(tx, a, 'calendar.event_created', 'calendar_event', row?.id, {
        published: Boolean(publish),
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

  setStatus(a: Actor, id: string, status: 'draft' | 'published') {
    return this.tenant(a, async (tx) => {
      const r = await tx
        .update(calendarEvents)
        .set({ status })
        .where(eq(calendarEvents.id, id))
        .returning({ id: calendarEvents.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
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
        .returning({ id: calendarEvents.id });
      if (!r.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'calendar.event_deleted', 'calendar_event', id);
    });
  }
}
