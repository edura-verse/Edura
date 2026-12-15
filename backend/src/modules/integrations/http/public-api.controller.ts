import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Public } from '../../../platform/authz/access.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate } from '../../../platform/http/iso-date.js';
import { RateLimits } from '../../../platform/http/rate-limits.js';
import { SecurityService } from '../../../platform/security/security.service.js';
import { currentPlan } from '../../billing/application/billing.service.js';
import { VOUCHER_STATUS } from '../../fees/application/fees.service.js';
import { API_KEY_PREFIX, type ApiScope, hashKey } from '../application/api-keys.js';
import { managesIntegrationsOrgWide } from '../application/integrations.service.js';

const page = z.object({
  after: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
const range = { from: isoDate.optional(), to: isoDate.optional() };
const vouchersQ = page.extend({ status: z.enum(['open', 'paid', 'all']).default('all'), ...range });
const paymentsQ = page.extend(range);
const attendanceQ = page.extend({ date: isoDate });
const examsQ = page.extend({ sessionId: z.string().uuid().optional() });
const examResultsQ = page.extend({ examId: z.string().uuid() });

type Page = z.infer<typeof page>;
/** Rows come back one longer than the page: that extra row says another page exists. */
const out = <T>(rows: T[], p: Page, key: (r: T) => string) => ({
  data: rows.slice(0, p.limit),
  next: rows.length > p.limit ? key(rows[p.limit - 1] as T) : null,
});
const byId = (r: { id: string }) => r.id;
/** Keyset paging on a uuid v7 column (time order). `col` is a code constant, never input. */
const after = (col: SQL, p: Page) =>
  sql`(${p.after ?? null}::uuid is null or ${col} > ${p.after ?? null}::uuid)`;

/**
 * Read-only public API for an organization's own systems (spec 2026-12-08 §6). The web app serves it
 * at /api/public. Declared @Public because it checks the Bearer API key itself; nothing here returns
 * contact details, notes, CNIC, passwords or face data.
 */
@Controller('public')
export class PublicApiController {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(RateLimits) private readonly limits: RateLimits,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}

  /**
   * Key, rate limit, plan and the key's lists first; each route parses its query inside `fn`, so a
   * caller without a key learns nothing. A call that gets this far is counted for the Usage table;
   * one that fails afterwards rolls its count back with the transaction.
   */
  private async run<T>(
    req: FastifyRequest,
    scope: ApiScope,
    endpoint: string,
    fn: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    const h = req.headers.authorization ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!token.startsWith(API_KEY_PREFIX) || token.length > 100) {
      await this.security.delayFailure(req.ip);
      throw new AppError('AUTH_UNAUTHENTICATED');
    }
    // A decoy key (handed to a scanner by a honeypot) burns whoever uses it, then fails like any bad key.
    if (this.security.checkCanary(req.ip, token)) {
      await this.security.delayFailure(req.ip);
      throw new AppError('AUTH_UNAUTHENTICATED');
    }
    const [k] = (
      await this.db.global((tx) =>
        tx.execute<{
          o_institution_id: string;
          o_key_id: string;
          o_created_by: string;
          o_scopes: string[];
        }>(sql`select * from api_key_resolve(${hashKey(token)})`),
      )
    ).rows;
    if (!k) {
      await this.security.delayFailure(req.ip);
      throw new AppError('AUTH_UNAUTHENTICATED');
    }
    const limit = this.limits.publicApi.check(k.o_key_id);
    if (!limit.allowed) throw new AppError('RATE_LIMITED', undefined, limit.retryAfterS);
    return this.db.withTenant(
      { tenantId: k.o_institution_id, actorUserId: k.o_created_by, campus: ALL_CAMPUSES },
      async (tx) => {
        // Checked on every call: a school that leaves Enterprise loses the API at once.
        // A key lives only as long as its creator may manage integrations organization-wide:
        // removing, demoting or campus-scoping the person who made it switches it off.
        if (!(await managesIntegrationsOrgWide(tx, k.o_created_by)))
          throw new AppError('AUTH_UNAUTHENTICATED');
        const plan = await currentPlan(tx, k.o_institution_id);
        if (!plan.features.includes('integrations'))
          throw new AppError('PLAN_FEATURE_NOT_INCLUDED', { feature: 'integrations' });
        if (!k.o_scopes.includes(scope)) throw new AppError('AUTHZ_PERMISSION_DENIED');
        const result = await fn(tx);
        // Counted last, so the usage row is locked only from here to commit: parallel calls from
        // one key do not queue behind each other's reads. A failed call rolls its count back.
        await tx.execute(sql`
          insert into api_key_usage (institution_id, key_id, day, endpoint, calls)
          values (${k.o_institution_id}, ${k.o_key_id}, current_date, ${endpoint}, 1)
          on conflict (key_id, day, endpoint) do update set calls = api_key_usage.calls + 1`);
        return result;
      },
    );
  }

  @Public()
  @Get('students')
  students(@Req() req: FastifyRequest, @Query() q: unknown) {
    return this.run(req, 'students', 'students', async (tx) => {
      const p = page.parse(q);
      const r = await tx.execute<{ id: string }>(sql`
        select s.user_id as id, u.display_name as name, s.admission_no as "admissionNo", s.gender,
          s.date_of_birth::text as "dateOfBirth", coalesce(ce.id, pc.id) as "classId",
          coalesce(ce.name, pc.name) as "className", s.campus_id as "campusId",
          case when s.archived_at is not null then 'archived' else m.status end as status, s.custom
        from students s
        join users u on u.id = s.user_id
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id
        left join lateral (
          select c.id, c.name from class_enrolments e
          join academic_sessions x on x.id = e.session_id and x.is_current
          join classes c on c.id = e.class_id
          where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1) ce on true
        left join classes pc on pc.id = s.placement_class_id
        where ${after(sql`s.user_id`, p)}
        order by s.user_id limit ${p.limit + 1}`);
      return out(r.rows, p, byId);
    });
  }

  @Public()
  @Get('staff')
  staff(@Req() req: FastifyRequest, @Query() q: unknown) {
    return this.run(req, 'staff', 'staff', async (tx) => {
      const p = page.parse(q);
      const r = await tx.execute<{ id: string }>(sql`
        select m.user_id as id, u.display_name as name, u.email, p.employee_id as "employeeId",
          p.designation, p.department, p.joined_on::text as "joinedOn",
          -- An organization-wide role (no campus) works at every campus.
          case when bool_or(mr.campus_id is null) then (select array_agg(c.id order by c.created_at) from campuses c)
               else array_agg(distinct mr.campus_id) end as "campusIds"
        from memberships m
        join users u on u.id = m.user_id
        join membership_roles mr on mr.membership_id = m.id
        join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
        left join staff_profiles p on p.institution_id = m.institution_id and p.user_id = m.user_id
        where r.key not in ('student', 'guardian') and p.archived_at is null and ${after(sql`m.user_id`, p)}
        group by m.user_id, u.display_name, u.email, p.employee_id, p.designation, p.department, p.joined_on
        order by m.user_id limit ${p.limit + 1}`);
      return out(r.rows, p, byId);
    });
  }

  @Public()
  @Get('classes')
  classes(@Req() req: FastifyRequest, @Query() q: unknown) {
    return this.run(req, 'classes', 'classes', async (tx) => {
      const p = page.parse(q);
      const r = await tx.execute<{ id: string }>(sql`
        select id, name, campus_id as "campusId" from classes
        where ${after(sql`id`, p)} order by id limit ${p.limit + 1}`);
      return out(r.rows, p, byId);
    });
  }

  @Public()
  @Get('attendance')
  attendance(@Req() req: FastifyRequest, @Query() q: unknown) {
    return this.run(req, 'attendance', 'attendance', async (tx) => {
      const p = attendanceQ.parse(q);
      // ponytail: pages on the student id; a student in two class registers on one day could
      // straddle a page edge and lose one row. Add a (student, class) cursor if that ever happens.
      const r = await tx.execute<{ studentId: string }>(sql`
        select student_user_id as "studentId", class_id as "classId", on_date::text as date, status
        from class_attendance
        where on_date = ${p.date} and ${after(sql`student_user_id`, p)}
        order by student_user_id, class_id limit ${p.limit + 1}`);
      return out(r.rows, p, (x) => x.studentId);
    });
  }

  @Public()
  @Get('fee-vouchers')
  feeVouchers(@Req() req: FastifyRequest, @Query() q: unknown) {
    return this.run(req, 'fee_vouchers', 'fee-vouchers', async (tx) => {
      const p = vouchersQ.parse(q);
      // Amounts from fee_voucher_balances (price + adjustments - payments); status exactly as fees.service.
      const r = await tx.execute<{ id: string }>(sql`
        select b.id, v.voucher_no as "voucherNo", b.student_user_id as "studentId", b.title,
          b.net_minor as "amountMinor", b.paid_minor as "paidMinor", b.net_minor - b.paid_minor as "balanceMinor",
          b.due_on::text as "dueOn",
          ${VOUCHER_STATUS} as status
        from fee_voucher_balances b join fee_vouchers v on v.id = b.id
        where ${after(sql`b.id`, p)}
          ${p.status === 'open' ? sql`and b.paid_minor < b.net_minor` : p.status === 'paid' ? sql`and b.paid_minor >= b.net_minor` : sql``}
          and (${p.from ?? null}::date is null or b.due_on >= ${p.from ?? null}::date)
          and (${p.to ?? null}::date is null or b.due_on <= ${p.to ?? null}::date)
        order by b.id limit ${p.limit + 1}`);
      return out(r.rows, p, byId);
    });
  }

  @Public()
  @Get('payments')
  payments(@Req() req: FastifyRequest, @Query() q: unknown) {
    return this.run(req, 'payments', 'payments', async (tx) => {
      const p = paymentsQ.parse(q);
      const r = await tx.execute<{ id: string }>(sql`
        select p.id, p.voucher_id as "voucherId", v.voucher_no as "voucherNo", v.student_user_id as "studentId",
          p.amount_minor as "amountMinor", p.received_on::text as "paidOn", p.method
        from fee_payments p join fee_vouchers v on v.id = p.voucher_id
        where ${after(sql`p.id`, p)}
          and (${p.from ?? null}::date is null or p.received_on >= ${p.from ?? null}::date)
          and (${p.to ?? null}::date is null or p.received_on <= ${p.to ?? null}::date)
        order by p.id limit ${p.limit + 1}`);
      return out(r.rows, p, byId);
    });
  }
  /** Published exams only: drafts, exams under review and approved-but-unpublished ones never show. */
  @Public()
  @Get('exams')
  exams(@Req() req: FastifyRequest, @Query() q: unknown) {
    return this.run(req, 'exams', 'exams', async (tx) => {
      const p = examsQ.parse(q);
      const r = await tx.execute<{ id: string }>(sql`
        select e.id, e.name, e.type, e.class_id as "classId", c.name as "className",
          e.session_id as "sessionId", e.term_id as "termId", e.published_at as "publishedAt"
        from exams e join classes c on c.id = e.class_id
        where e.status = 'published' and ${after(sql`e.id`, p)}
          and (${p.sessionId ?? null}::uuid is null or e.session_id = ${p.sessionId ?? null}::uuid)
        order by e.id limit ${p.limit + 1}`);
      return out(r.rows, p, byId);
    });
  }

  /** Each student's marks per subject for one published exam; no remarks or comments. */
  @Public()
  @Get('exam-results')
  examResults(@Req() req: FastifyRequest, @Query() q: unknown) {
    return this.run(req, 'exams', 'exam-results', async (tx) => {
      const p = examResultsQ.parse(q);
      const [exam] = (
        await tx.execute(sql`select 1 from exams where id = ${p.examId} and status = 'published'`)
      ).rows;
      if (!exam) throw new AppError('RESOURCE_NOT_FOUND');
      // One row per student with every subject, so a page edge never splits a student.
      const r = await tx.execute<{ studentId: string }>(sql`
        select m.student_user_id as "studentId",
          sum(coalesce(m.marks, 0))::float as total, sum(ep.max_marks)::int as max,
          json_agg(json_build_object(
            'subjectId', ep.subject_id, 'subjectName', s.name, 'marks', m.marks::float,
            'maxMarks', ep.max_marks, 'passMarks', ep.pass_marks, 'absent', m.absent)
            order by s.name) as subjects
        from exam_marks m
        join exam_papers ep on ep.exam_id = m.exam_id and ep.subject_id = m.subject_id
        join subjects s on s.id = m.subject_id
        where m.exam_id = ${p.examId} and ${after(sql`m.student_user_id`, p)}
        group by m.student_user_id
        order by m.student_user_id limit ${p.limit + 1}`);
      return out(r.rows, p, (x) => x.studentId);
    });
  }
}
