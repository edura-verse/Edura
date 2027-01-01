import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { type Channel, classRecipients, guardiansOf, notifyUsers } from './notify.js';

const ROLE_OF: Record<string, string[]> = {
  staff: [],
  students: ['student'],
  guardians: ['guardian'],
};

@Injectable()
export class CommunicationsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** Publishes a message and creates one in-app notification per recipient (plus requested external channels). */
  send(
    a: Actor,
    input: {
      kind: string;
      title: string;
      body: string;
      audience: string[];
      classId?: string;
      channels?: Channel[];
    },
  ) {
    return this.tenant(a, async (tx) => {
      const ids = new Set<string>();
      if (input.classId) {
        // A message to a class reaches only the audiences chosen: its students, their guardians,
        // and (for staff) the teachers of that class.
        for (const u of await classRecipients(
          tx,
          input.classId,
          input.audience.includes('guardians'),
          input.audience.includes('students'),
        ))
          ids.add(u);
        if (input.audience.includes('staff')) {
          const t = await tx.execute<{ u: string }>(sql`
            select class_teacher_user_id as u from classes where id = ${input.classId} and class_teacher_user_id is not null
            union select teacher_user_id from class_subjects where class_id = ${input.classId} and teacher_user_id is not null`);
          for (const x of t.rows) ids.add(x.u);
        }
      } else {
        for (const aud of input.audience) {
          const roles = ROLE_OF[aud];
          if (!roles) continue;
          const r = await tx.execute<{ u: string }>(
            aud === 'staff'
              ? sql`select distinct m.user_id as u from memberships m join membership_roles mr on mr.membership_id = m.id
                    join roles r on r.id = mr.role_id and r.institution_id = m.institution_id where m.status = 'active' and r.key not in ('student', 'guardian')`
              : sql`select distinct m.user_id as u from memberships m join membership_roles mr on mr.membership_id = m.id
                    join roles r on r.id = mr.role_id and r.institution_id = m.institution_id where m.status = 'active' and r.key = ${roles[0]}`,
          );
          for (const x of r.rows) ids.add(x.u);
        }
      }
      const ann = (
        await tx.execute<{ id: string }>(sql`
          insert into announcements (institution_id, kind, title, body, audience, class_id, created_by)
          values (${a.institutionId}, ${input.kind}, ${input.title}, ${input.body}, ${sql`array[${sql.join(
            input.audience.map((x) => sql`${x}`),
            sql`, `,
          )}]::text[]`}, ${input.classId ?? null}, ${a.userId}) returning id`)
      ).rows[0];
      const sent = await notifyUsers(tx, a.institutionId, [...ids], {
        kind: input.kind,
        title: input.title,
        body: input.body,
        announcementId: ann?.id,
        channels: input.channels,
      });
      await this.audit(tx, a, 'comms.sent', 'announcement', ann?.id, {
        recipients: sent,
        kind: input.kind,
      });
      return { id: ann?.id as string, recipients: sent };
    });
  }

  /** Message history with how many people it reached and the delivery state per channel. */
  history(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          kind: string;
          title: string;
          body: string;
          audience: string[];
          class_name: string | null;
          by: string;
          at: string;
          recipients: number;
          deliveries: { channel: string; status: string; n: number }[];
        }>(sql`
          select an.id, an.kind, an.title, an.body, an.audience, c.name as class_name, u.display_name as by, an.created_at::text as at,
            (select count(*)::int from notifications n where n.announcement_id = an.id) as recipients,
            coalesce((select json_agg(json_build_object('channel', d.channel, 'status', d.status, 'n', d.n)) from (
              select nd.channel, nd.status, count(*)::int as n from notification_deliveries nd join notifications n on n.id = nd.notification_id
              where n.announcement_id = an.id group by 1, 2) d), '[]') as deliveries
          from announcements an join users u on u.id = an.created_by left join classes c on c.id = an.class_id
          order by an.created_at desc limit 200`)
      ).rows.map((x) => ({
        id: x.id,
        kind: x.kind,
        title: x.title,
        body: x.body,
        audience: x.audience,
        className: x.class_name,
        sentBy: x.by,
        at: x.at,
        recipients: x.recipients,
        deliveries: x.deliveries,
      })),
    );
  }

  mine(a: Actor) {
    return this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{
            id: string;
            kind: string;
            title: string;
            body: string;
            link: string | null;
            read: boolean;
            at: string;
            emergency: boolean;
          }>(sql`
          select id, kind, title, body, link, read_at is not null as read, created_at::text as at, emergency from notifications
          where recipient_user_id = ${a.userId} order by created_at desc limit 100`)
        ).rows,
    );
  }

  unread(a: Actor) {
    return this.tenant(a, async (tx) => ({
      unread:
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from notifications where recipient_user_id = ${a.userId} and read_at is null`,
          )
        ).rows[0]?.n ?? 0,
    }));
  }

  /** Only your own notifications can be marked read. */
  markRead(a: Actor, id?: string) {
    return this.tenant(a, async (tx) => {
      await tx.execute(
        sql`update notifications set read_at = now() where recipient_user_id = ${a.userId} and read_at is null ${id ? sql`and id = ${id}` : sql``}`,
      );
    });
  }

  /** Tells the guardians of every student with an overdue balance. One reminder per voucher per day at most. */
  feeReminders(a: Actor, channels?: Channel[], onlyStudentIds?: string[]) {
    // os-s2: onlyStudentIds narrows it to a Defaulters selection
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const rows = (
        await tx.execute<{
          student_user_id: string;
          name: string;
          title: string;
          balance: number;
          id: string;
        }>(sql`
          select b.student_user_id, u.display_name as name, b.title, b.balance_minor as balance, b.id
          from fee_voucher_balances b join users u on u.id = b.student_user_id
          where b.balance_minor > 0 and b.due_on < ${today}::date
            ${
              onlyStudentIds
                ? sql`and b.student_user_id in (${sql.join(
                    onlyStudentIds.map((i) => sql`${i}`),
                    sql`, `,
                  )})`
                : sql``
            }
            and not exists (select 1 from notifications n where n.kind = 'fee_reminder' and n.link = ${sql`'/fees/' || b.id::text`} and n.created_at::date = ${today}::date)`)
      ).rows;
      let sent = 0;
      for (const r of rows) {
        const g = await guardiansOf(tx, [r.student_user_id]);
        sent += await notifyUsers(tx, a.institutionId, g, {
          kind: 'fee_reminder',
          title: `Fee reminder for ${r.name}`,
          body: `${r.title}: PKR ${(r.balance / 100).toLocaleString('en-PK')} is overdue.`,
          link: `/fees/${r.id}`,
          channels,
        });
      }
      await this.audit(tx, a, 'comms.fee_reminders', undefined, undefined, {
        vouchers: rows.length,
        sent,
      });
      return { vouchers: rows.length, sent };
    });
  }

  assertKind(kind: string) {
    if (!['announcement', 'notice', 'class_message', 'event', 'exam'].includes(kind))
      throw new AppError('VALIDATION_FAILED');
  }
}
