import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { guardiansOf, notifyUsers } from '../../communications/application/notify.js';
import { emitEvent } from '../../integrations/application/webhooks.js';
import type { Actor } from '../../people/application/people.service.js';
import { feeVouchers } from '../infrastructure/schema.js';
import { applyStandingConcessions } from './concessions.service.js'; // os-s2
import { accrueLateFees, type LateFeeMode, MAX_MINOR } from './late-fees.js';
import { recordPayments } from './payments.js'; // os-s2
import { money, renderVouchers, type VoucherDoc, type VoucherPayment } from './voucher-pdf.js';

export type FeeStatus = 'paid' | 'overdue' | 'partial' | 'unpaid';

/** A voucher's status from fee_voucher_balances as `b` (also used by the public API). */
export const VOUCHER_STATUS = sql`case
      when b.paid_minor >= b.net_minor then 'paid'
      when b.due_on < (now() at time zone 'Asia/Karachi')::date then 'overdue'
      when b.paid_minor > 0 then 'partial'
      else 'unpaid'
    end`;

// Voucher rows from the fee_voucher_balances view (price + adjustments - payments) with a derived
// status. Status is never stored: it follows from the append-only records and today's date.
const VOUCHERS = sql`
  select b.id, v.voucher_no, (v.created_at at time zone 'Asia/Karachi')::date::text as issued_on,
    b.title, b.net_minor as amount_minor, b.gross_minor, b.adjustments_minor, b.due_on::text as due_on,
    b.student_user_id, su.display_name as student_name, b.paid_minor as paid,
    v.charges, v.late_fee_mode, v.late_fee_minor,
    v.fee_head_id, v.installment_no, v.installment_count, v.split_at is not null as is_split, b.refunded_minor,
    (select coalesce(sum(j.amount_minor), 0)::int from fee_adjustments j where j.voucher_id = b.id and j.kind = 'late_fee') as late_minor,
    ${VOUCHER_STATUS} as status
  from fee_voucher_balances b
  join fee_vouchers v on v.id = b.id
  join users su on su.id = b.student_user_id`;

type VoucherRow = {
  id: string;
  voucher_no: number;
  issued_on: string;
  title: string;
  amount_minor: number;
  gross_minor: number;
  adjustments_minor: number;
  due_on: string;
  student_user_id: string;
  student_name: string;
  paid: number;
  status: FeeStatus;
  charges: Charge[];
  late_fee_mode: LateFeeMode | null;
  late_fee_minor: number | null;
  late_minor: number;
  fee_head_id: string | null; // os-s2
  installment_no: number | null;
  installment_count: number | null;
  is_split: boolean;
  refunded_minor: number;
};
type Charge = { label: string; amountMinor: number };
const shape = (x: VoucherRow) => ({
  id: x.id,
  voucherNo: x.voucher_no,
  issuedOn: x.issued_on,
  title: x.title,
  amountMinor: x.amount_minor,
  grossMinor: x.gross_minor,
  adjustmentsMinor: x.adjustments_minor,
  paidMinor: x.paid,
  balanceMinor: x.amount_minor - x.paid,
  dueOn: x.due_on,
  studentUserId: x.student_user_id,
  studentName: x.student_name,
  status: x.status,
  // The voucher's own amount, before the itemised extra charges.
  baseMinor: x.gross_minor - x.charges.reduce((n, c) => n + c.amountMinor, 0),
  charges: x.charges,
  lateFee: x.late_fee_mode ? { mode: x.late_fee_mode, amountMinor: x.late_fee_minor } : null,
  lateFeeChargedMinor: x.late_minor,
  // os-s2
  feeHeadId: x.fee_head_id,
  refundedMinor: x.refunded_minor,
  installment: x.installment_no ? { no: x.installment_no, of: x.installment_count } : null,
  isSplit: x.is_split,
});

// A student's class, section and roll number this year (or their placement), admission number and
// first guardian (a father first). Needs the students table as `s`.
export const STUDENT = sql`
  coalesce(
    (select c.name from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current
       join classes c on c.id = e.class_id where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1),
    (select c.name from classes c where c.id = s.placement_class_id)) as class_name,
  coalesce(
    (select sec.name from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current
       join classes c on c.id = e.class_id join sections sec on sec.id = c.section_id
       where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1),
    (select sec.name from classes c join sections sec on sec.id = c.section_id where c.id = s.placement_class_id)) as section_name,
  coalesce(
    (select e.roll_no from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current
       where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1),
    s.placement_roll_no) as roll_no,
  s.admission_no,
  (select gu.display_name from guardian_links gl join users gu on gu.id = gl.guardian_user_id
     where gl.student_user_id = s.user_id order by (gl.relationship = 'father') desc, gu.display_name limit 1) as guardian`;
export type StudentRow = {
  user_id: string;
  name: string;
  class_name: string | null;
  section_name: string | null;
  roll_no: string | null;
  admission_no: string | null;
  guardian: string | null;
};
export const student = (x: StudentRow) => ({
  userId: x.user_id,
  name: x.name,
  className: x.class_name,
  sectionName: x.section_name,
  rollNo: x.roll_no,
  admissionNo: x.admission_no,
  guardian: x.guardian,
});

const lateRule = (mode: LateFeeMode, minor: number) =>
  mode === 'once'
    ? `${money(minor)} once, if paid after the due date`
    : `${money(minor)} per ${mode} late`;

const dayMonth = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** Tells each billed student and their active guardians that a voucher is waiting in Fees. */
export async function notifyVouchersIssued(
  tx: Tx,
  institutionId: string,
  studentIds: string[],
  v: { title: string; amountMinor: number; dueOn: string },
) {
  if (!studentIds.length) return;
  await notifyUsers(tx, institutionId, [...studentIds, ...(await guardiansOf(tx, studentIds))], {
    kind: 'fee_voucher',
    title: 'New fee voucher',
    body: `${v.title}: ${money(v.amountMinor)}, due ${dayMonth(v.dueOn)}. Download it from Fees.`,
    link: '/fees',
  });
}

@Injectable()
export class FeesService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  list(a: Actor) {
    return this.tenant(a, async (tx) => {
      await accrueLateFees(tx);
      return (
        await tx.execute<VoucherRow>(sql`${VOUCHERS} order by b.due_on desc, su.display_name`)
      ).rows.map(shape);
    });
  }

  /** One voucher per student. Only active students can be billed. */
  create(
    a: Actor,
    input: {
      feeHeadId?: string; // os-s2
      title: string;
      amountMinor: number;
      dueOn: string;
      studentUserIds?: string[];
      allActive?: boolean;
      charges?: Charge[];
      lateFee?: { mode: LateFeeMode; amountMinor: number };
    },
  ) {
    const charges = input.charges ?? [];
    const total = input.amountMinor + charges.reduce((n, c) => n + c.amountMinor, 0);
    if (total > MAX_MINOR)
      throw new AppError('VALIDATION_FAILED', [
        { path: 'charges', message: 'the voucher would be above PKR 21,474,836.47' },
      ]);
    return this.tenant(a, async (tx) => {
      const active = (
        await tx.execute<{ user_id: string }>(sql`
          select s.user_id from students s
          join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'`)
      ).rows.map((r) => r.user_id);
      const ids = input.allActive ? active : [...new Set(input.studentUserIds ?? [])];
      if (!ids.length) throw new AppError('STUDENT_NOT_ACTIVE');
      const activeSet = new Set(active);
      if (ids.some((i) => !activeSet.has(i))) throw new AppError('STUDENT_NOT_ACTIVE');
      const made = await tx
        .insert(feeVouchers)
        .values(
          ids.map((studentUserId) => ({
            institutionId: a.institutionId,
            studentUserId,
            title: input.title,
            amountMinor: total,
            dueOn: input.dueOn,
            charges,
            feeHeadId: input.feeHeadId ?? null, // os-s2
            lateFeeMode: input.lateFee?.mode ?? null,
            lateFeeMinor: input.lateFee?.amountMinor ?? null,
            createdBy: a.userId,
          })),
        )
        .returning({ id: feeVouchers.id });
      // os-s2: standing concessions and the sibling rule take their share off the new vouchers.
      await applyStandingConcessions(
        this.db,
        tx,
        a,
        made.map((v) => v.id),
      );
      await recordAudit(tx, {
        institutionId: a.institutionId,
        actorUserId: a.userId,
        action: 'fees.vouchers_created',
        meta: { count: ids.length, title: input.title, amountMinor: total, lateFee: input.lateFee },
      });
      await emitEvent(tx, a.institutionId, 'fee_voucher.created', {
        voucherIds: made.map((v) => v.id),
        studentIds: ids,
        count: ids.length,
      });
      await notifyVouchersIssued(tx, a.institutionId, ids, {
        title: input.title,
        amountMinor: total,
        dueOn: input.dueOn,
      });
      return { created: ids.length };
    });
  }

  get(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      await accrueLateFees(tx, sql`and v.id = ${id}`);
      const [v] = (await tx.execute<VoucherRow>(sql`${VOUCHERS} where b.id = ${id}`)).rows;
      if (!v) throw new AppError('RESOURCE_NOT_FOUND');
      const p = await tx.execute<{
        id: string;
        amount_minor: number;
        received_on: string;
        method: string;
        reference: string | null;
        recorded_by: string;
        receipt_no: number;
      }>(sql`
        select p.id, p.amount_minor, p.received_on::text as received_on, p.method, p.reference, u.display_name as recorded_by,
          r.receipt_no
        from fee_payments p join users u on u.id = p.recorded_by join fee_receipts r on r.id = p.receipt_id
        where p.voucher_id = ${id} order by p.received_on, p.recorded_at`);
      // os-s2: the installments of a split voucher, and refunds handed back.
      const kids = (
        await tx.execute<{
          id: string;
          voucher_no: number;
          installment_no: number;
          due_on: string;
        }>(sql`
          select id, voucher_no, installment_no, due_on::text as due_on from fee_vouchers
          where parent_voucher_id = ${id} order by installment_no`)
      ).rows;
      const parent = v.installment_no
        ? (
            await tx.execute<{ id: string; voucher_no: number }>(sql`
              select p.id, p.voucher_no from fee_vouchers p join fee_vouchers c on c.parent_voucher_id = p.id where c.id = ${id}`)
          ).rows[0]
        : undefined;
      const refunds = (
        await tx.execute<{
          id: string;
          amount_minor: number;
          refunded_on: string;
          method: string;
          reference: string | null;
          reason: string;
        }>(sql`
          select id, amount_minor, refunded_on::text as refunded_on, method, reference, reason
          from fee_refunds where voucher_id = ${id} order by refunded_on, created_at`)
      ).rows;
      const [st] = (
        await tx.execute<StudentRow>(sql`
          select s.user_id, u.display_name as name, ${STUDENT}
          from students s join users u on u.id = s.user_id where s.user_id = ${v.student_user_id}`)
      ).rows;
      return {
        ...shape(v),
        student: st ? student(st) : null,
        payments: p.rows.map((x) => ({
          id: x.id,
          amountMinor: x.amount_minor,
          receivedOn: x.received_on,
          method: x.method,
          reference: x.reference,
          recordedBy: x.recorded_by,
          receiptNo: x.receipt_no,
        })),
        installments: kids.map((k) => ({
          id: k.id,
          voucherNo: k.voucher_no,
          no: k.installment_no,
          dueOn: k.due_on,
        })),
        parent: parent ? { id: parent.id, voucherNo: parent.voucher_no } : null,
        refunds: refunds.map((x) => ({
          id: x.id,
          amountMinor: x.amount_minor,
          refundedOn: x.refunded_on,
          method: x.method,
          reference: x.reference,
          reason: x.reason,
        })),
      };
    });
  }

  /**
   * Deletes vouchers made by mistake. Only those with nothing recorded against them: payments and
   * adjustments are permanent, so a voucher with either is kept (settle it with a waiver instead).
   */
  removeMany(a: Actor, ids: string[]) {
    const list = sql.join(
      ids.map((i) => sql`${i}`),
      sql`, `,
    );
    return this.tenant(a, async (tx) => {
      // Same lock as payments and adjustments, so neither can land on a voucher being deleted.
      const found = (
        await tx.execute(sql`select 1 from fee_vouchers where id in (${list}) for update`)
      ).rows.length;
      const gone = (
        await tx.execute<{
          id: string;
          title: string;
          student_user_id: string;
          amount_minor: number;
        }>(sql`
          delete from fee_vouchers v where v.id in (${list})
            and not exists (select 1 from fee_payments p where p.voucher_id = v.id)
            and not exists (select 1 from fee_adjustments j where j.voucher_id = v.id)
            and not exists (select 1 from fee_refunds f where f.voucher_id = v.id)
            and v.parent_voucher_id is null
          returning v.id, v.title, v.student_user_id, v.amount_minor`)
      ).rows;
      if (gone.length)
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'fees.vouchers_deleted',
          ...(gone.length === 1 && { entityType: 'fee_voucher', entityId: gone[0]?.id }),
          meta: {
            count: gone.length,
            vouchers: gone.map((v) => ({
              id: v.id,
              title: v.title,
              studentUserId: v.student_user_id,
              amountMinor: v.amount_minor,
            })),
          },
        });
      return { deleted: gone.length, kept: found - gone.length };
    });
  }

  async remove(a: Actor, id: string) {
    const r = await this.removeMany(a, [id]);
    if (r.kept) throw new AppError('VOUCHER_HAS_RECORDS');
    if (!r.deleted) throw new AppError('RESOURCE_NOT_FOUND');
  }

  /**
   * Records money received for one voucher, with a receipt. Append-only: a mistake is corrected by the
   * school (a refund or an adjustment), never edited away. A repeat of the same idempotencyKey returns
   * the first payment instead of recording another.
   */
  pay(
    a: Actor,
    id: string,
    input: {
      amountMinor: number;
      receivedOn: string;
      method: string;
      reference?: string;
      idempotencyKey?: string;
    },
  ) {
    return this.tenant(a, async (tx) => {
      const [v] = (
        await tx.execute<{ student_user_id: string }>(
          sql`select student_user_id from fee_vouchers where id = ${id}`,
        )
      ).rows;
      if (!v) throw new AppError('RESOURCE_NOT_FOUND');
      const r = await recordPayments(tx, a, {
        studentUserId: v.student_user_id,
        allocations: [{ voucherId: id, amountMinor: input.amountMinor }],
        receivedOn: input.receivedOn,
        method: input.method,
        reference: input.reference,
        source: 'counter',
        idempotencyKey: input.idempotencyKey,
      });
      const [b] = (
        await tx.execute<{ balance_minor: number }>(
          sql`select balance_minor from fee_voucher_balances where id = ${id}`,
        )
      ).rows;
      return {
        id: r.payments[0]?.id,
        receiptId: r.receiptId,
        receiptNo: r.receiptNo,
        balanceMinor: b?.balance_minor ?? 0,
      };
    });
  }

  /** The voucher a family reads out at the counter. */
  async byNumber(a: Actor, no: number) {
    const [row] = await this.tenant(
      a,
      async (tx) =>
        (
          await tx.execute<{ id: string }>(
            sql`select id from fee_vouchers where voucher_no = ${no}`,
          )
        ).rows,
    );
    if (!row) throw new AppError('RESOURCE_NOT_FOUND');
    return this.get(a, row.id);
  }

  /** Students matching a roll number, admission number or part of a name (a roll number repeats across classes). */
  findStudents(a: Actor, q: string) {
    const needle = q.trim().toLowerCase();
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<StudentRow>(sql`
          select * from (
            select s.user_id, u.display_name as name, ${STUDENT}
            from students s join users u on u.id = s.user_id) x
          where lower(x.roll_no) = ${needle} or lower(x.admission_no) = ${needle}
            or position(${needle} in lower(x.name)) > 0
          order by (lower(x.roll_no) = ${needle}) desc nulls last, x.name limit 50`)
      ).rows.map(student),
    );
  }

  /** Everything a student was billed, paid and allowed, for the Student Fee Record. */
  studentRecord(a: Actor, userId: string) {
    return this.tenant(a, async (tx) => {
      const [st] = (
        await tx.execute<StudentRow>(sql`
          select s.user_id, u.display_name as name, ${STUDENT}
          from students s join users u on u.id = s.user_id where s.user_id = ${userId}`)
      ).rows;
      if (!st) throw new AppError('RESOURCE_NOT_FOUND');
      await accrueLateFees(tx, sql`and v.student_user_id = ${userId}`);
      const vouchers = (
        await tx.execute<VoucherRow>(
          sql`${VOUCHERS} where b.student_user_id = ${userId} order by b.due_on desc, v.voucher_no desc`,
        )
      ).rows.map(shape);
      const payments = (
        await tx.execute<{
          id: string;
          voucher_id: string;
          voucher_no: number;
          title: string;
          amount_minor: number;
          received_on: string;
          method: string;
          reference: string | null;
          recorded_by: string;
          receipt_no: number;
        }>(sql`
          select p.id, v.id as voucher_id, v.voucher_no, v.title, p.amount_minor, p.received_on::text as received_on,
            p.method, p.reference, u.display_name as recorded_by, r.receipt_no
          from fee_payments p join fee_vouchers v on v.id = p.voucher_id join users u on u.id = p.recorded_by
          join fee_receipts r on r.id = p.receipt_id
          where v.student_user_id = ${userId} order by p.received_on desc, p.recorded_at desc`)
      ).rows.map((x) => ({
        receiptNo: x.receipt_no,
        id: x.id,
        voucherId: x.voucher_id,
        voucherNo: x.voucher_no,
        voucherTitle: x.title,
        amountMinor: x.amount_minor,
        receivedOn: x.received_on,
        method: x.method,
        reference: x.reference,
        recordedBy: x.recorded_by,
      }));
      const adjustments = (
        await tx.execute<{
          id: string;
          voucher_id: string;
          voucher_no: number;
          kind: string;
          amount_minor: number;
          reason: string;
          authorized_by: string;
          on_date: string;
        }>(sql`
          select j.id, v.id as voucher_id, v.voucher_no, j.kind, j.amount_minor, j.reason,
            u.display_name as authorized_by, (j.created_at at time zone 'Asia/Karachi')::date::text as on_date
          from fee_adjustments j join fee_vouchers v on v.id = j.voucher_id join users u on u.id = j.authorized_by
          where v.student_user_id = ${userId} order by j.created_at desc`)
      ).rows.map((x) => ({
        id: x.id,
        voucherId: x.voucher_id,
        voucherNo: x.voucher_no,
        kind: x.kind,
        amountMinor: x.amount_minor,
        reason: x.reason,
        authorizedBy: x.authorized_by,
        onDate: x.on_date,
      }));
      return {
        student: student(st),
        totals: {
          billedMinor: vouchers.reduce((n, v) => n + v.amountMinor, 0),
          paidMinor: vouchers.reduce((n, v) => n + v.paidMinor, 0),
          dueMinor: vouchers.reduce((n, v) => n + v.balanceMinor, 0),
          overdue: vouchers.filter((v) => v.status === 'overdue').length,
        },
        vouchers,
        payments,
        adjustments,
      };
    });
  }

  /**
   * The printable voucher: one A4 page per voucher, three copies each. `onlyStudents` limits a
   * family to their own children's vouchers.
   */
  pdf(a: Actor, ids: string[], onlyStudents?: string[]) {
    if (onlyStudents && !onlyStudents.length) throw new AppError('RESOURCE_NOT_FOUND');
    const join = (xs: string[]) =>
      sql.join(
        xs.map((i) => sql`${i}`),
        sql`, `,
      );
    return this.tenant(a, async (tx) => {
      const own = onlyStudents ? sql`and v.student_user_id in (${join(onlyStudents)})` : sql``;
      await accrueLateFees(tx, sql`and v.id in (${join(ids)}) ${own}`);
      const rows = (
        await tx.execute<VoucherRow & StudentRow>(sql`
          select x.*, ${STUDENT} from (${VOUCHERS} where b.id in (${join(ids)}) ${own}) x
          join students s on s.user_id = x.student_user_id order by x.voucher_no`)
      ).rows;
      if (!rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      const [set] = (
        await tx.execute<{
          name: string;
          address: string | null;
          phone: string | null;
          email: string | null;
          brand_color: string | null;
          logo: Buffer | null;
        }>(sql`
          select coalesce(st.display_name, i.legal_name) as name, st.address, st.phone, st.email, st.brand_color,
            st.logo
          from institutions i left join institution_settings st on st.institution_id = i.id
          where i.id = ${a.institutionId}`)
      ).rows;
      // Where to pay, per voucher: its campus's entry, else its institute's, else the default.
      const pay = new Map(
        (
          await tx.execute<{ id: string } & VoucherPayment>(sql`
            select v.id, d.kind, d.bank_name as "bankName", d.branch_name as "branchName",
              d.branch_code as "branchCode", d.account_title as "accountTitle",
              d.account_no as "accountNo", d.iban, d.note
            from fee_vouchers v
            join campuses c on c.id = v.campus_id
            left join institution_settings st on st.institution_id = v.institution_id
            join org_payment_details d on d.id = coalesce(c.payment_detail_id, st.payment_detail_id,
              (select id from org_payment_details where is_default))
            where v.id in (${join(ids)})`)
        ).rows.map(({ id, ...p }) => [id, p]),
      );
      const docs: VoucherDoc[] = rows.map((r) => {
        const v = shape(r);
        const other = v.adjustmentsMinor - v.lateFeeChargedMinor;
        return {
          voucherNo: v.voucherNo,
          issuedOn: v.issuedOn,
          dueOn: v.dueOn,
          student: { ...student(r), name: v.studentName },
          lines: [
            [v.title, v.baseMinor] as [string, number],
            ...v.charges.map((c) => [c.label, c.amountMinor] as [string, number]),
            ...(v.lateFeeChargedMinor
              ? [['Late fee', v.lateFeeChargedMinor] as [string, number]]
              : []),
            ...(other
              ? [['Scholarships, discounts and adjustments', other] as [string, number]]
              : []),
          ],
          totalMinor: v.amountMinor,
          paidMinor: v.paidMinor,
          balanceMinor: v.balanceMinor,
          lateRule: v.lateFee?.amountMinor ? lateRule(v.lateFee.mode, v.lateFee.amountMinor) : null,
          payment: pay.get(v.id) ?? null,
        };
      });
      const file = await renderVouchers(
        {
          name: set?.name ?? 'Organization',
          address: set?.address ?? null,
          phone: set?.phone ?? null,
          email: set?.email ?? null,
          brandColor: set?.brand_color ?? null,
          logo: set?.logo ?? null,
        },
        docs,
      );
      return {
        file,
        name: docs.length === 1 ? `voucher-${docs[0]?.voucherNo}.pdf` : 'vouchers.pdf',
      };
    });
  }

  forStudents(a: Actor, studentIds: string[]) {
    if (!studentIds.length) return Promise.resolve([]);
    const ids = sql.join(
      studentIds.map((i) => sql`${i}`),
      sql`, `,
    );
    return this.tenant(a, async (tx) => {
      await accrueLateFees(tx, sql`and v.student_user_id in (${ids})`);
      return (
        await tx.execute<VoucherRow>(sql`
          ${VOUCHERS} where b.student_user_id in (${ids}) order by b.due_on desc`)
      ).rows.map(shape);
    });
  }
}
