import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { STUDENT, type StudentRow, student } from './fees.service.js';
import { inList } from './payments.js';
import { type ReceiptDoc, renderReceipt } from './receipt-pdf.js';

type ReceiptRow = {
  id: string;
  receipt_no: number;
  student_user_id: string;
  total_minor: number;
  received_on: string;
  method: string;
  reference: string | null;
  source: string;
  recorded_by: string;
  created_at: string;
};
const COLS = sql`r.id, r.receipt_no, r.student_user_id, r.total_minor, r.received_on::text as received_on, r.method, r.reference, r.source,
  u.display_name as recorded_by, r.created_at::text as created_at`;

/** Receipts: staff see their campus's, a family only its own children's (`onlyStudents`). */
@Injectable()
export class ReceiptsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  list(
    a: Actor,
    f: { studentUserId?: string; from?: string; to?: string; onlyStudents?: string[] },
  ) {
    if (f.onlyStudents && !f.onlyStudents.length) return Promise.resolve([]);
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<ReceiptRow & { student: string }>(sql`
          select ${COLS}, su.display_name as student
          from fee_receipts r join users u on u.id = r.recorded_by join users su on su.id = r.student_user_id
          where true
            ${f.studentUserId ? sql`and r.student_user_id = ${f.studentUserId}` : sql``}
            ${f.from ? sql`and r.received_on >= ${f.from}::date` : sql``} ${f.to ? sql`and r.received_on <= ${f.to}::date` : sql``}
            ${f.onlyStudents ? sql`and r.student_user_id in (${inList(f.onlyStudents)})` : sql``}
          order by r.receipt_no desc limit 500`)
      ).rows.map((x) => ({
        id: x.id,
        receiptNo: x.receipt_no,
        studentUserId: x.student_user_id,
        studentName: x.student,
        totalMinor: x.total_minor,
        receivedOn: x.received_on,
        method: x.method,
        reference: x.reference,
        source: x.source,
        recordedBy: x.recorded_by,
      })),
    );
  }

  /** One receipt with its lines. `onlyStudents` limits a family to its own children (else 404). */
  byNo(a: Actor, no: number, onlyStudents?: string[]) {
    if (onlyStudents && !onlyStudents.length) throw new AppError('RESOURCE_NOT_FOUND');
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<ReceiptRow>(sql`
          select ${COLS} from fee_receipts r join users u on u.id = r.recorded_by where r.receipt_no = ${no}
          ${onlyStudents ? sql`and r.student_user_id in (${inList(onlyStudents)})` : sql``}`)
      ).rows;
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      const [st] = (
        await tx.execute<StudentRow>(sql`
          select s.user_id, u.display_name as name, ${STUDENT} from students s join users u on u.id = s.user_id where s.user_id = ${r.student_user_id}`)
      ).rows;
      const lines = (
        await tx.execute<{
          voucher_id: string;
          voucher_no: number;
          title: string;
          amount_minor: number;
          balance_minor: number;
        }>(sql`
          select p.voucher_id, v.voucher_no, v.title, p.amount_minor, b.balance_minor
          from fee_payments p join fee_vouchers v on v.id = p.voucher_id join fee_voucher_balances b on b.id = v.id
          where p.receipt_id = ${r.id} order by v.voucher_no`)
      ).rows;
      return {
        id: r.id,
        receiptNo: r.receipt_no,
        receivedOn: r.received_on,
        method: r.method,
        reference: r.reference,
        source: r.source,
        receivedBy: r.recorded_by,
        totalMinor: r.total_minor,
        student: st ? student(st) : null,
        lines: lines.map((l) => ({
          voucherId: l.voucher_id,
          voucherNo: l.voucher_no,
          title: l.title,
          amountMinor: l.amount_minor,
          balanceMinor: l.balance_minor,
        })),
      };
    });
  }

  async pdf(a: Actor, no: number, onlyStudents?: string[]) {
    const r = await this.byNo(a, no, onlyStudents);
    const school = await this.tenant(a, async (tx) => {
      const [s] = (
        await tx.execute<{
          name: string;
          address: string | null;
          phone: string | null;
          email: string | null;
          brand_color: string | null;
          logo: Buffer | null;
        }>(sql`
          select coalesce(st.display_name, i.legal_name) as name, st.address, st.phone, st.email, st.brand_color, st.logo
          from institutions i left join institution_settings st on st.institution_id = i.id where i.id = ${a.institutionId}`)
      ).rows;
      return s;
    });
    const doc: ReceiptDoc = {
      receiptNo: r.receiptNo,
      receivedOn: r.receivedOn,
      method: r.method,
      reference: r.reference,
      source: r.source,
      receivedBy: r.receivedBy,
      student: {
        name: r.student?.name ?? '',
        className: r.student?.className ?? null,
        sectionName: r.student?.sectionName ?? null,
        rollNo: r.student?.rollNo ?? null,
        admissionNo: r.student?.admissionNo ?? null,
        guardian: r.student?.guardian ?? null,
      },
      lines: r.lines,
      totalMinor: r.totalMinor,
    };
    const file = await renderReceipt(
      {
        name: school?.name ?? 'Organization',
        address: school?.address ?? null,
        phone: school?.phone ?? null,
        email: school?.email ?? null,
        brandColor: school?.brand_color ?? null,
        logo: school?.logo ?? null,
      },
      doc,
    );
    return { file, name: `receipt-${r.receiptNo}.pdf` };
  }

  /** The payments on one voucher (a family sees them for its own children's vouchers only). */
  paymentsOfVoucher(a: Actor, voucherId: string, onlyStudents?: string[]) {
    if (onlyStudents && !onlyStudents.length) throw new AppError('RESOURCE_NOT_FOUND');
    return this.tenant(a, async (tx) => {
      const [v] = (
        await tx.execute<{ id: string }>(sql`
          select id from fee_vouchers where id = ${voucherId}
          ${onlyStudents ? sql`and student_user_id in (${inList(onlyStudents)})` : sql``}`)
      ).rows;
      if (!v) throw new AppError('RESOURCE_NOT_FOUND');
      const rows = (
        await tx.execute<{
          id: string;
          amount_minor: number;
          received_on: string;
          method: string;
          reference: string | null;
          receipt_no: number;
        }>(sql`
          select p.id, p.amount_minor, p.received_on::text as received_on, p.method, p.reference, r.receipt_no
          from fee_payments p join fee_receipts r on r.id = p.receipt_id where p.voucher_id = ${voucherId}
          order by p.received_on, p.recorded_at`)
      ).rows;
      return rows.map((p) => ({
        id: p.id,
        amountMinor: p.amount_minor,
        receivedOn: p.received_on,
        method: p.method,
        reference: p.reference,
        receiptNo: p.receipt_no,
      }));
    });
  }
}
