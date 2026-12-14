import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { pgConstraint, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import {
  type Candidate,
  MAX_STATEMENT_LINES,
  matchLines,
  parseCsv,
  readStatement,
  type StatementMapping,
  WINDOW_DAYS,
} from '../domain/statement.js';

/**
 * Bank statement matching. A person uploads a statement CSV; money-in lines are matched to recorded
 * payments (voucher number first, then amount within two days) and shown as matched, ambiguous or
 * unmatched. A person confirms each match. Nothing here ever creates or changes a payment.
 */
@Injectable()
export class ReconciliationService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  mapping(a: Actor) {
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<{ m: StatementMapping | null }>(
          sql`select statement_mapping as m from fee_settings`,
        )
      ).rows;
      return r?.m ?? null;
    });
  }

  upload(
    a: Actor,
    i: { filename: string; csv: string; mapping?: StatementMapping; saveMapping?: boolean },
  ) {
    return this.tenant(a, async (tx) => {
      const saved = (
        await tx.execute<{ m: StatementMapping | null }>(
          sql`select statement_mapping as m from fee_settings`,
        )
      ).rows[0]?.m;
      const mapping = i.mapping ?? saved;
      if (!mapping)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'mapping', message: 'say which columns hold the date, description and credit' },
        ]);
      const rows = parseCsv(i.csv);
      if (rows.length - 1 > MAX_STATEMENT_LINES)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'csv', message: `a statement may have at most ${MAX_STATEMENT_LINES} lines` },
        ]);
      const read = readStatement(rows, mapping);
      if (!read.lines.length)
        throw new AppError(
          'VALIDATION_FAILED',
          read.errors.length
            ? read.errors.slice(0, 5).map((e) => ({ path: `line ${e.line}`, message: e.message }))
            : [{ path: 'csv', message: 'the file has no money-in lines' }],
        );
      const dates = read.lines.map((l) => l.postedOn).sort();
      const cands = (
        await tx.execute<{
          id: string;
          voucher_no: number;
          amount_minor: number;
          received_on: string;
        }>(sql`
          select p.id, v.voucher_no, p.amount_minor, p.received_on::text as received_on
          from fee_payments p join fee_vouchers v on v.id = p.voucher_id
          where p.received_on between (${dates[0]}::date - ${WINDOW_DAYS + 30}::int) and (${dates[dates.length - 1]}::date + ${WINDOW_DAYS}::int)
            and not exists (select 1 from bank_statement_lines l where l.payment_id = p.id and l.status = 'confirmed')`)
      ).rows;
      const payments: Candidate[] = cands.map((c) => ({
        paymentId: c.id,
        voucherNo: c.voucher_no,
        amountMinor: c.amount_minor,
        receivedOn: c.received_on,
      }));
      const matched = matchLines(read.lines, payments);
      const [st] = (
        await tx.execute<{ id: string }>(sql`
          insert into bank_statements (institution_id, filename, line_count, imported_by)
          values (${a.institutionId}, ${i.filename.slice(0, 200)}, ${read.lines.length}, ${a.userId}) returning id`)
      ).rows;
      const out = read.lines.map((l, k) => ({
        line_no: l.lineNo,
        posted_on: l.postedOn,
        description: l.description,
        reference: l.reference,
        credit_minor: l.creditMinor,
        status: matched[k]?.status,
        payment_id: matched[k]?.paymentId,
        candidates: matched[k]?.candidates,
        matched_by: matched[k]?.matchedBy,
      }));
      await tx.execute(sql`
        insert into bank_statement_lines (institution_id, statement_id, line_no, posted_on, description, reference, credit_minor,
          status, payment_id, candidates, matched_by)
        select ${a.institutionId}, ${st?.id}, x.line_no, x.posted_on, x.description, x.reference, x.credit_minor, x.status,
          x.payment_id, x.candidates, x.matched_by
        from jsonb_to_recordset(${JSON.stringify(out)}::jsonb) as x(line_no int, posted_on date, description text, reference text,
          credit_minor int, status text, payment_id uuid, candidates jsonb, matched_by text)`);
      if (i.saveMapping && i.mapping)
        await tx.execute(sql`
          insert into fee_settings (institution_id, statement_mapping) values (${a.institutionId}, ${JSON.stringify(i.mapping)}::jsonb)
          on conflict (institution_id) do update set statement_mapping = excluded.statement_mapping, updated_at = now()`);
      const count = (s: string) => matched.filter((m) => m.status === s).length;
      await this.audit(tx, a, 'fees.statement_uploaded', 'bank_statement', st?.id, {
        filename: i.filename,
        lines: read.lines.length,
        skipped: read.skipped,
        errors: read.errors.length,
      });
      return {
        id: st?.id as string,
        lines: read.lines.length,
        skipped: read.skipped,
        errors: read.errors,
        suggested: count('suggested'),
        ambiguous: count('ambiguous'),
        unmatched: count('unmatched'),
      };
    });
  }

  statements(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          filename: string;
          line_count: number;
          by: string;
          created_at: string;
          confirmed: number;
          open: number;
        }>(sql`
          select s.id, s.filename, s.line_count, u.display_name as by, s.created_at::text as created_at,
            count(*) filter (where l.status = 'confirmed')::int as confirmed,
            count(*) filter (where l.status in ('unmatched', 'suggested', 'ambiguous'))::int as open
          from bank_statements s join users u on u.id = s.imported_by left join bank_statement_lines l on l.statement_id = s.id
          group by s.id, u.display_name order by s.created_at desc limit 200`)
      ).rows.map((s) => ({
        id: s.id,
        filename: s.filename,
        lineCount: s.line_count,
        importedBy: s.by,
        createdAt: s.created_at,
        confirmed: s.confirmed,
        open: s.open,
      })),
    );
  }

  /** One statement's lines, a page at a time, with the suggested payment's details beside each. */
  lines(a: Actor, statementId: string, f: { status?: string; page: number; pageSize: number }) {
    return this.tenant(a, async (tx) => {
      const [st] = (
        await tx.execute<{ id: string; filename: string }>(
          sql`select id, filename from bank_statements where id = ${statementId}`,
        )
      ).rows;
      if (!st) throw new AppError('RESOURCE_NOT_FOUND');
      const counts = (
        await tx.execute<{ status: string; n: number }>(
          sql`select status, count(*)::int as n from bank_statement_lines where statement_id = ${statementId} group by 1`,
        )
      ).rows;
      const rows = (
        await tx.execute<{
          id: string;
          line_no: number;
          posted_on: string;
          description: string;
          reference: string | null;
          credit_minor: number;
          status: string;
          payment_id: string | null;
          matched_by: string | null;
          candidates: string[];
          voucher_no: number | null;
          student: string | null;
          received_on: string | null;
          receipt_no: number | null;
        }>(sql`
          select l.id, l.line_no, l.posted_on::text as posted_on, l.description, l.reference, l.credit_minor, l.status, l.payment_id,
            l.matched_by, l.candidates, v.voucher_no, su.display_name as student, p.received_on::text as received_on, r.receipt_no
          from bank_statement_lines l
          left join fee_payments p on p.id = l.payment_id left join fee_vouchers v on v.id = p.voucher_id
          left join users su on su.id = v.student_user_id left join fee_receipts r on r.id = p.receipt_id
          where l.statement_id = ${statementId} ${f.status ? sql`and l.status = ${f.status}` : sql``}
          order by l.line_no limit ${f.pageSize} offset ${(f.page - 1) * f.pageSize}`)
      ).rows;
      return {
        id: st.id,
        filename: st.filename,
        counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
        page: f.page,
        pageSize: f.pageSize,
        rows: rows.map((l) => ({
          id: l.id,
          lineNo: l.line_no,
          postedOn: l.posted_on,
          description: l.description,
          reference: l.reference,
          creditMinor: l.credit_minor,
          status: l.status,
          matchedBy: l.matched_by,
          candidateCount: l.candidates.length,
          payment: l.payment_id
            ? {
                id: l.payment_id,
                voucherNo: l.voucher_no,
                studentName: l.student,
                receivedOn: l.received_on,
                receiptNo: l.receipt_no,
              }
            : null,
        })),
      };
    });
  }

  /** Payments that could be behind this line: same amount, within two weeks, not matched to another line. */
  candidates(a: Actor, lineId: string) {
    return this.tenant(a, async (tx) => {
      const [l] = (
        await tx.execute<{ credit_minor: number; posted_on: string }>(
          sql`select credit_minor, posted_on::text as posted_on from bank_statement_lines where id = ${lineId}`,
        )
      ).rows;
      if (!l) throw new AppError('RESOURCE_NOT_FOUND');
      return (
        await tx.execute<{
          id: string;
          voucher_no: number;
          student: string;
          received_on: string;
          method: string;
          receipt_no: number;
        }>(sql`
          select p.id, v.voucher_no, su.display_name as student, p.received_on::text as received_on, p.method, r.receipt_no
          from fee_payments p join fee_vouchers v on v.id = p.voucher_id join users su on su.id = v.student_user_id
          join fee_receipts r on r.id = p.receipt_id
          where p.amount_minor = ${l.credit_minor} and p.received_on between ${l.posted_on}::date - 14 and ${l.posted_on}::date + 14
            and not exists (select 1 from bank_statement_lines x where x.payment_id = p.id and x.status = 'confirmed')
          order by abs(p.received_on - ${l.posted_on}::date), v.voucher_no limit 50`)
      ).rows.map((p) => ({
        paymentId: p.id,
        voucherNo: p.voucher_no,
        studentName: p.student,
        receivedOn: p.received_on,
        method: p.method,
        receiptNo: p.receipt_no,
      }));
    });
  }

  /** A person confirms a line's payment: the suggested one, or one chosen from the candidates. */
  async confirm(a: Actor, lineId: string, paymentId?: string) {
    try {
      return await this.tenant(a, async (tx) => {
        const [l] = (
          await tx.execute<{ status: string; payment_id: string | null; credit_minor: number }>(
            sql`select status, payment_id, credit_minor from bank_statement_lines where id = ${lineId} for update`,
          )
        ).rows;
        if (!l) throw new AppError('RESOURCE_NOT_FOUND');
        if (!['unmatched', 'suggested', 'ambiguous'].includes(l.status))
          throw new AppError('RESOURCE_CONFLICT');
        const pid = paymentId ?? l.payment_id;
        if (!pid)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'paymentId', message: 'choose the payment this line belongs to' },
          ]);
        const [p] = (
          await tx.execute<{ amount_minor: number }>(
            sql`select amount_minor from fee_payments where id = ${pid}`,
          )
        ).rows;
        if (!p) throw new AppError('RESOURCE_NOT_FOUND');
        if (p.amount_minor !== l.credit_minor)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'paymentId', message: 'the payment is for a different amount than the line' },
          ]);
        await tx.execute(sql`
          update bank_statement_lines set status = 'confirmed', payment_id = ${pid}, confirmed_by = ${a.userId}, confirmed_at = now()
          where id = ${lineId}`);
        await this.audit(tx, a, 'fees.statement_line_confirmed', 'bank_statement_line', lineId, {
          paymentId: pid,
        });
        return { id: lineId, status: 'confirmed' as const };
      });
    } catch (e) {
      // The same payment cannot be confirmed against two lines.
      if (pgConstraint(e) === 'bank_statement_lines_payment_once')
        throw new AppError('RESOURCE_CONFLICT');
      throw e;
    }
  }

  /** The line is not a fee payment (or the suggestion is wrong): set it aside. */
  ignore(a: Actor, lineId: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(sql`
        update bank_statement_lines set status = 'ignored', payment_id = null
        where id = ${lineId} and status in ('unmatched', 'suggested', 'ambiguous')`);
      if (!r.rowCount) throw new AppError('RESOURCE_CONFLICT');
      await this.audit(tx, a, 'fees.statement_line_ignored', 'bank_statement_line', lineId);
    });
  }
}
