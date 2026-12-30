import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { type Channel, guardiansOf, notifyUsers } from './notify.js';

@Injectable()
export class CommunicationsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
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
}
