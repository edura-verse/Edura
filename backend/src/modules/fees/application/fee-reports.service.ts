import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { AGING_BUCKETS } from '../domain/allocation.js';
import { type Cell, rupees } from '../domain/export.js';
import { accrueLateFees } from './late-fees.js';
import { inList } from './payments.js';

const CLASS_OF = (alias: string) =>
  sql.raw(`coalesce(
  (select e.class_id from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current
     where e.student_user_id = ${alias}.student_user_id and e.status = 'enrolled' limit 1),
  (select s.placement_class_id from students s where s.user_id = ${alias}.student_user_id))`);

export interface DefaulterFilter {
  classId?: string;
  campusId?: string;
  headId?: string;
  minDays?: number;
  page: number;
  pageSize: number;
}
const n = (x: string | number | null | undefined) => Number(x ?? 0);

@Injectable()
export class FeeReportsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /**
   * Students with overdue balances, with the amount in each aging bucket (days past the due date:
   * 1-30, 31-60, 61-90, 90+), biggest debt first. Filters by class, campus, fee head and days late.
   */
  defaulters(a: Actor, f: DefaulterFilter, all = false) {
    return this.tenant(a, async (tx) => {
      await accrueLateFees(tx);
      const today = await todayFor(tx);
      const where: SQL[] = [
        sql`b.balance_minor > 0 and b.due_on < ${today}::date`,
        ...(f.classId ? [sql`${CLASS_OF('b')} = ${f.classId}`] : []),
        ...(f.campusId ? [sql`v.campus_id = ${f.campusId}`] : []),
        ...(f.headId ? [sql`v.fee_head_id = ${f.headId}`] : []),
        ...(f.minDays ? [sql`${today}::date - b.due_on >= ${f.minDays}`] : []),
      ];
      const base = sql`
        select b.student_user_id, b.balance_minor, (${today}::date - b.due_on) as days, ${CLASS_OF('b')} as class_id
        from fee_voucher_balances b join fee_vouchers v on v.id = b.id
        where ${sql.join(where, sql` and `)}`;
      const rows = (
        await tx.execute<{
          student_user_id: string;
          name: string;
          class_name: string | null;
          guardian: string | null;
          vouchers: number;
          total: string;
          b1: string;
          b2: string;
          b3: string;
          b4: string;
          days: number;
        }>(sql`
          select d.student_user_id, u.display_name as name, c.name as class_name,
            (select gu.display_name from guardian_links gl join users gu on gu.id = gl.guardian_user_id
               where gl.student_user_id = d.student_user_id order by (gl.relationship = 'father') desc, gu.display_name limit 1) as guardian,
            count(*)::int as vouchers, sum(d.balance_minor)::bigint as total,
            coalesce(sum(d.balance_minor) filter (where d.days <= 30), 0)::bigint as b1,
            coalesce(sum(d.balance_minor) filter (where d.days between 31 and 60), 0)::bigint as b2,
            coalesce(sum(d.balance_minor) filter (where d.days between 61 and 90), 0)::bigint as b3,
            coalesce(sum(d.balance_minor) filter (where d.days > 90), 0)::bigint as b4,
            max(d.days)::int as days
          from (${base}) d join users u on u.id = d.student_user_id left join classes c on c.id = d.class_id
          group by d.student_user_id, u.display_name, c.name
          order by sum(d.balance_minor) desc, u.display_name
          ${all ? sql`limit 5000` : sql`limit ${f.pageSize} offset ${(f.page - 1) * f.pageSize}`}`)
      ).rows;
      const [t] = (
        await tx.execute<{
          students: number;
          total: string;
          b1: string;
          b2: string;
          b3: string;
          b4: string;
        }>(sql`
          select count(distinct d.student_user_id)::int as students, coalesce(sum(d.balance_minor), 0)::bigint as total,
            coalesce(sum(d.balance_minor) filter (where d.days <= 30), 0)::bigint as b1,
            coalesce(sum(d.balance_minor) filter (where d.days between 31 and 60), 0)::bigint as b2,
            coalesce(sum(d.balance_minor) filter (where d.days between 61 and 90), 0)::bigint as b3,
            coalesce(sum(d.balance_minor) filter (where d.days > 90), 0)::bigint as b4
          from (${base}) d`)
      ).rows;
      return {
        total: t?.students ?? 0,
        page: f.page,
        pageSize: f.pageSize,
        totals: {
          overdueMinor: n(t?.total),
          buckets: Object.fromEntries(
            AGING_BUCKETS.map((k, i) => [k, n(t?.[`b${i + 1}` as 'b1'])]),
          ) as Record<string, number>,
        },
        rows: rows.map((r) => ({
          studentUserId: r.student_user_id,
          studentName: r.name,
          className: r.class_name,
          guardian: r.guardian,
          vouchers: r.vouchers,
          overdueMinor: n(r.total),
          oldestDays: r.days,
          buckets: { '0-30': n(r.b1), '31-60': n(r.b2), '61-90': n(r.b3), '90+': n(r.b4) },
        })),
      };
    });
  }

  async defaultersTable(a: Actor, f: DefaulterFilter): Promise<Cell[][]> {
    const r = await this.defaulters(a, f, true);
    return [
      [
        'Student',
        'Class',
        'Guardian',
        'Overdue vouchers',
        'Days overdue (oldest)',
        'Overdue (PKR)',
        '1-30 days',
        '31-60 days',
        '61-90 days',
        '90+ days',
      ],
      ...r.rows.map((x) => [
        x.studentName,
        x.className,
        x.guardian,
        x.vouchers,
        x.oldestDays,
        rupees(x.overdueMinor),
        rupees(x.buckets['0-30'] as number),
        rupees(x.buckets['31-60'] as number),
        rupees(x.buckets['61-90'] as number),
        rupees(x.buckets['90+'] as number),
      ]),
    ];
  }

  /**
   * Billed, collected, refunded and outstanding per class, campus or fee head. Billed and outstanding
   * count vouchers due inside the dates; collected and refunded count money moved inside the dates.
   */
  collection(a: Actor, f: { by: 'class' | 'campus' | 'head'; from: string; to: string }) {
    return this.tenant(a, async (tx) => {
      await accrueLateFees(tx);
      const keys =
        f.by === 'class'
          ? sql`select v.id as voucher_id, coalesce(c.id::text, 'none') as gid, coalesce(c.name, 'No class') as gname
              from fee_vouchers v left join classes c on c.id = ${CLASS_OF('v')}`
          : f.by === 'campus'
            ? sql`select v.id as voucher_id, ca.id::text as gid, ca.name as gname
              from fee_vouchers v join campuses ca on ca.id = v.campus_id`
            : sql`select v.id as voucher_id, coalesce(h.id::text, 'none') as gid, coalesce(h.name, 'No fee head') as gname
              from fee_vouchers v left join fee_heads h on h.id = v.fee_head_id`;
      const billed = await tx.execute<{
        gid: string;
        gname: string;
        billed: string;
        outstanding: string;
      }>(sql`
        with vk as (${keys})
        select vk.gid, vk.gname, coalesce(sum(b.net_minor), 0)::bigint as billed, coalesce(sum(b.balance_minor), 0)::bigint as outstanding
        from vk join fee_voucher_balances b on b.id = vk.voucher_id
        where b.due_on between ${f.from}::date and ${f.to}::date group by 1, 2`);
      const paid = await tx.execute<{ gid: string; gname: string; amount: string }>(sql`
        with vk as (${keys})
        select vk.gid, vk.gname, sum(p.amount_minor)::bigint as amount from fee_payments p join vk on vk.voucher_id = p.voucher_id
        where p.received_on between ${f.from}::date and ${f.to}::date group by 1, 2`);
      const back = await tx.execute<{ gid: string; gname: string; amount: string }>(sql`
        with vk as (${keys})
        select vk.gid, vk.gname, sum(r.amount_minor)::bigint as amount from fee_refunds r join vk on vk.voucher_id = r.voucher_id
        where r.refunded_on between ${f.from}::date and ${f.to}::date group by 1, 2`);
      const m = new Map<
        string,
        {
          name: string;
          billedMinor: number;
          collectedMinor: number;
          refundedMinor: number;
          outstandingMinor: number;
        }
      >();
      const row = (gid: string, name: string) => {
        const r = m.get(gid) ?? {
          name,
          billedMinor: 0,
          collectedMinor: 0,
          refundedMinor: 0,
          outstandingMinor: 0,
        };
        m.set(gid, r);
        return r;
      };
      for (const x of billed.rows) {
        const r = row(x.gid, x.gname);
        r.billedMinor = n(x.billed);
        r.outstandingMinor = n(x.outstanding);
      }
      for (const x of paid.rows) row(x.gid, x.gname).collectedMinor = n(x.amount);
      for (const x of back.rows) row(x.gid, x.gname).refundedMinor = n(x.amount);
      const rows = [...m.entries()]
        .map(([id, r]) => ({ id, ...r, netCollectedMinor: r.collectedMinor - r.refundedMinor }))
        .sort((x, y) => y.collectedMinor - x.collectedMinor || x.name.localeCompare(y.name));
      const sum = (k: 'billedMinor' | 'collectedMinor' | 'refundedMinor' | 'outstandingMinor') =>
        rows.reduce((s, r) => s + r[k], 0);
      return {
        by: f.by,
        from: f.from,
        to: f.to,
        rows,
        totals: {
          billedMinor: sum('billedMinor'),
          collectedMinor: sum('collectedMinor'),
          refundedMinor: sum('refundedMinor'),
          netCollectedMinor: sum('collectedMinor') - sum('refundedMinor'),
          outstandingMinor: sum('outstandingMinor'),
        },
      };
    });
  }

  async collectionTable(
    a: Actor,
    f: { by: 'class' | 'campus' | 'head'; from: string; to: string },
  ): Promise<Cell[][]> {
    const r = await this.collection(a, f);
    return [
      [
        f.by === 'class' ? 'Class' : f.by === 'campus' ? 'Campus' : 'Fee head',
        'Billed (PKR)',
        'Collected (PKR)',
        'Refunded (PKR)',
        'Net collected (PKR)',
        'Outstanding (PKR)',
      ],
      ...r.rows.map((x) => [
        x.name,
        rupees(x.billedMinor),
        rupees(x.collectedMinor),
        rupees(x.refundedMinor),
        rupees(x.netCollectedMinor),
        rupees(x.outstandingMinor),
      ]),
      [
        'Total',
        rupees(r.totals.billedMinor),
        rupees(r.totals.collectedMinor),
        rupees(r.totals.refundedMinor),
        rupees(r.totals.netCollectedMinor),
        rupees(r.totals.outstandingMinor),
      ],
    ];
  }

  /** Every payment received and refund given between two dates, with totals per method. */
  dayBook(a: Actor, f: { from: string; to: string }) {
    return this.tenant(a, async (tx) => {
      const rows = (
        await tx.execute<{
          type: string;
          receipt_no: number | null;
          on_date: string;
          student: string;
          voucher_no: number;
          amount_minor: number;
          method: string;
          reference: string | null;
          by: string;
        }>(sql`
          select * from (
            select 'payment' as type, r.receipt_no, p.received_on::text as on_date, su.display_name as student, v.voucher_no,
              p.amount_minor, p.method, p.reference, u.display_name as by, p.recorded_at as at
            from fee_payments p join fee_receipts r on r.id = p.receipt_id join fee_vouchers v on v.id = p.voucher_id
            join users su on su.id = v.student_user_id join users u on u.id = p.recorded_by
            where p.received_on between ${f.from}::date and ${f.to}::date
            union all
            select 'refund', null, f.refunded_on::text, su.display_name, v.voucher_no, f.amount_minor, f.method, f.reference, u.display_name, f.created_at
            from fee_refunds f join fee_vouchers v on v.id = f.voucher_id join users su on su.id = v.student_user_id
            join users u on u.id = f.recorded_by
            where f.refunded_on between ${f.from}::date and ${f.to}::date
          ) x order by x.on_date, x.at limit 5000`)
      ).rows;
      const byMethod = new Map<string, number>();
      let collected = 0;
      let refunded = 0;
      for (const r of rows) {
        const v = r.type === 'payment' ? r.amount_minor : -r.amount_minor;
        byMethod.set(r.method, (byMethod.get(r.method) ?? 0) + v);
        if (r.type === 'payment') collected += r.amount_minor;
        else refunded += r.amount_minor;
      }
      return {
        from: f.from,
        to: f.to,
        rows: rows.map((r) => ({
          type: r.type,
          receiptNo: r.receipt_no,
          onDate: r.on_date,
          studentName: r.student,
          voucherNo: r.voucher_no,
          amountMinor: r.amount_minor,
          method: r.method,
          reference: r.reference,
          recordedBy: r.by,
        })),
        totals: {
          collectedMinor: collected,
          refundedMinor: refunded,
          netMinor: collected - refunded,
          byMethod: [...byMethod.entries()].map(([method, amountMinor]) => ({
            method,
            amountMinor,
          })),
        },
      };
    });
  }

  async dayBookTable(a: Actor, f: { from: string; to: string }): Promise<Cell[][]> {
    const r = await this.dayBook(a, f);
    return [
      [
        'Date',
        'Type',
        'Receipt no.',
        'Voucher no.',
        'Student',
        'Method',
        'Reference',
        'Amount (PKR)',
        'Recorded by',
      ],
      ...r.rows.map((x) => [
        x.onDate,
        x.type,
        x.receiptNo,
        x.voucherNo,
        x.studentName,
        x.method,
        x.reference,
        rupees(x.type === 'refund' ? -x.amountMinor : x.amountMinor),
        x.recordedBy,
      ]),
      ['', '', '', '', '', '', 'Net', rupees(r.totals.netMinor), ''],
    ];
  }

  /** The students behind a Defaulters selection that this person may see (ids outside their campus drop out). */
  visibleStudents(a: Actor, ids: string[]) {
    if (!ids.length) return Promise.resolve([] as string[]);
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{ user_id: string }>(
          sql`select user_id from students where user_id in (${inList(ids)})`,
        )
      ).rows.map((r) => r.user_id),
    );
  }
}
