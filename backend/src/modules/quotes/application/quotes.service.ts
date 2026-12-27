import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { currentPlan } from '../../billing/application/billing.service.js';
import { type NewStudent, PeopleService } from '../../people/application/people.service.js';
import { quoteLines, quotes } from '../infrastructure/schema.js';
import { deletePendingStudent } from './accounts.js';
import { perStudentMinor, todayPk } from './pricing.js';

export type QuoteStatus = 'awaiting_owner' | 'submitted' | 'returned' | 'approved';

type QuoteRow = {
  id: string;
  number: number;
  status: QuoteStatus;
  campus_id: string;
  campus: string;
  enrollment_minor: number;
  monthly_minor: number;
  priced_on: string;
  created_at: string;
  created_by_name: string;
  returned_reason: string | null;
  returned_by: string | null;
  payment_reference: string | null;
  decided_at: string | null;
  students: number;
  kind: 'students' | 'plan_upgrade';
  plan_name: string | null;
  from_plan_name: string | null;
  estimate_minor: number | null;
  headcount: { students: number; teachers: number } | null;
};

/** Q-10001: the number schools quote when they pay, unique across Edura. */
export const quoteLabel = (n: number) => `Q-${n}`;

/** What every quote screen shows: count, price per student and total, from the snapshot. */
export function shapeQuote(x: QuoteRow) {
  const upgrade = x.kind === 'plan_upgrade';
  const perStudent = upgrade
    ? x.monthly_minor
    : perStudentMinor(x.enrollment_minor, x.monthly_minor, x.priced_on);
  return {
    kind: x.kind,
    /** Plan upgrades: the plan asked for and the one the school was on; the total is a month on the new plan. */
    plan: upgrade ? { to: x.plan_name, from: x.from_plan_name, headcount: x.headcount } : null,
    id: x.id,
    number: x.number,
    label: quoteLabel(x.number),
    status: x.status,
    campusId: x.campus_id,
    campus: x.campus,
    createdAt: x.created_at,
    createdBy: x.created_by_name,
    pricedOn: x.priced_on,
    students: x.students,
    perStudentMinor: perStudent,
    totalMinor: upgrade ? (x.estimate_minor ?? 0) : perStudent * x.students,
    returnedReason: x.returned_reason,
    returnedBy: x.returned_by,
    paymentReference: x.payment_reference,
    decidedAt: x.decided_at,
  };
}

export const QUOTE_SELECT = sql`
  select q.id, q.number, q.status, q.campus_id, c.name as campus, q.enrollment_minor, q.monthly_minor,
    q.priced_on::text, q.created_at::text, u.display_name as created_by_name, q.returned_reason,
    q.returned_by, q.payment_reference, q.decided_at::text, q.kind, q.estimate_minor, q.headcount,
    (select name from plans where id = q.plan_id) as plan_name,
    (select name from plans where id = q.from_plan_id) as from_plan_name,
    (select count(*)::int from quote_lines l where l.quote_id = q.id) as students
  from quotes q
  join campuses c on c.institution_id = q.institution_id and c.id = q.campus_id
  join users u on u.id = q.created_by`;

/**
 * Plan upgrades are the bill for a billing decision: only people who manage billing see them.
 * Everything that works on students refuses them.
 */
const VISIBLE = (canBill: boolean) => (canBill ? sql`true` : sql`q.kind = 'students'`);

/**
 * The Student Store (spec 2026-11-09): a campus orders student places by filling one enrolment form
 * per student. Posting creates the students as pending payment; the owner forwards a campus's
 * quote to Edura; Edura's approval (internal portal) activates them.
 */
@Injectable()
export class QuotesService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(PeopleService) private readonly people: PeopleService,
  ) {
    super(db);
  }

  list(a: Actor, canBill = false) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<QuoteRow>(
          sql`${QUOTE_SELECT} where ${VISIBLE(canBill)} order by q.created_at desc`,
        )
      ).rows.map(shapeQuote),
    );
  }

  /**
   * The sign-in reminder (super admin and vice administrators): students still pending payment on a
   * quote posted more than 24 hours ago, per quote, with how to pay or reach Edura. Scoped by the
   * actor (the super admin passes organization level, a vice administrator their campus).
   */
  reminder(a: Actor) {
    return this.tenant(a, async (tx) => {
      const overdue = (
        await tx.execute<{ id: string; number: number; campus: string; students: number }>(sql`
          select q.id, q.number, c.name as campus, count(*)::int as students
          from quote_lines l
          join quotes q on q.id = l.quote_id
          join campuses c on c.institution_id = q.institution_id and c.id = q.campus_id
          join memberships m on m.institution_id = l.institution_id and m.user_id = l.student_user_id
            and m.status = 'pending_payment'
          where q.created_at < now() - interval '24 hours'
          group by q.id, q.number, c.name, q.created_at
          order by q.created_at`)
      ).rows;
      if (!overdue.length) return { students: 0, quotes: [], payment: null };
      const [pay] = (
        await tx.execute<{
          payment_contact: string | null;
          payment_instructions: string | null;
          payment_qr: string | null;
        }>(
          sql`select payment_contact, payment_instructions, payment_qr from platform_settings where id = 1`,
        )
      ).rows;
      return {
        students: overdue.reduce((n, q) => n + q.students, 0),
        quotes: overdue.map((q) => ({
          id: q.id,
          label: quoteLabel(q.number),
          campus: q.campus,
          students: q.students,
        })),
        payment: {
          contact: pay?.payment_contact ?? null,
          instructions: pay?.payment_instructions ?? null,
          qr: pay?.payment_qr ?? null,
        },
      };
    });
  }

  /**
   * How to pay (QR, number, instructions) is shown to the super admin only, once the quote is with
   * Edura: they created it or forwarded it. Campus administrators wait for the super admin.
   */
  get(a: Actor, isOwner: boolean, id: string, canBill = false) {
    return this.tenant(a, async (tx) => {
      const [q] = (
        await tx.execute<QuoteRow>(sql`${QUOTE_SELECT} where q.id = ${id} and ${VISIBLE(canBill)}`)
      ).rows;
      if (!q) throw new AppError('RESOURCE_NOT_FOUND');
      // A plan upgrade's payment box is for whoever manages billing; a student quote's, the owner.
      const showPayment =
        (q.kind === 'plan_upgrade' ? canBill : isOwner) && q.status === 'submitted';
      const [pay] = (
        await tx.execute<{
          payment_contact: string | null;
          payment_instructions: string | null;
          payment_qr: string | null;
        }>(
          sql`select payment_contact, payment_instructions, payment_qr from platform_settings where id = 1`,
        )
      ).rows;
      return {
        ...shapeQuote(q),
        lines: await quoteLinesOf(tx, id),
        payment: showPayment
          ? {
              contact: pay?.payment_contact ?? null,
              instructions: pay?.payment_instructions ?? null,
              qr: pay?.payment_qr ?? null,
            }
          : null,
      };
    });
  }

  /**
   * Posts a new quote: one new pending student per filled form, plus pending students already in
   * the system that are on no quote yet (`existing`, nothing to fill in again).
   */
  async create(a: Actor, isOwner: boolean, forms: NewStudent[], existing: string[] = []) {
    if (!('campusId' in a.campus)) throw new AppError('CAMPUS_NOT_SELECTED');
    const secrets = await Promise.all(forms.map(() => this.people.studentSecrets()));
    return this.tenant(a, async (tx) => {
      const plan = await currentPlan(tx, a.institutionId);
      const [q] = await tx
        .insert(quotes)
        .values({
          institutionId: a.institutionId,
          status: isOwner ? 'submitted' : 'awaiting_owner',
          enrollmentMinor: plan.enrollmentMinor,
          monthlyMinor: plan.monthlyMinor,
          pricedOn: todayPk(),
          createdBy: a.userId,
          ...(isOwner ? { forwardedBy: a.userId, forwardedAt: new Date() } : {}),
        })
        .returning({ id: quotes.id, number: quotes.number });
      if (!q) throw new Error('quote insert failed');
      const added = await this.addLines(tx, a, q.id, forms, secrets);
      await this.attachExisting(tx, a, q.id, existing);
      await this.audit(tx, a, 'quote.posted', 'quote', q.id, {
        students: forms.length + existing.length,
      });
      return { id: q.id, label: quoteLabel(q.number), students: added };
    });
  }

  /** More students on a quote that is not yet approved; it is re-priced and goes for approval again. */
  async addStudents(
    a: Actor,
    isOwner: boolean,
    id: string,
    forms: NewStudent[],
    existing: string[] = [],
  ) {
    const campusActor = await this.inQuoteCampus(a, id);
    const secrets = await Promise.all(forms.map(() => this.people.studentSecrets()));
    return this.tenant(campusActor, async (tx) => {
      await this.editable(tx, id);
      const added = await this.addLines(tx, campusActor, id, forms, secrets);
      await this.attachExisting(tx, campusActor, id, existing);
      await this.repost(tx, campusActor, id, isOwner, 'quote.students_added', {
        added: forms.length + existing.length,
      });
      return { students: added };
    });
  }

  async removeStudent(a: Actor, isOwner: boolean, id: string, studentUserId: string) {
    const campusActor = await this.inQuoteCampus(a, id);
    await this.tenant(campusActor, async (tx) => {
      const count = await this.editable(tx, id);
      const [line] = (
        await tx.execute(
          sql`select 1 from quote_lines where quote_id = ${id} and student_user_id = ${studentUserId}`,
        )
      ).rows;
      if (!line) throw new AppError('RESOURCE_NOT_FOUND');
      if (count <= 1) throw new AppError('QUOTE_EMPTY');
      await deletePendingStudent(tx, a.institutionId, studentUserId);
      await this.repost(tx, campusActor, id, isOwner, 'quote.student_removed', { studentUserId });
    });
  }

  /** Withdraws a quote that is not yet approved, with every pending student on it. */
  async remove(a: Actor, id: string) {
    const campusActor = await this.inQuoteCampus(a, id);
    await this.tenant(campusActor, async (tx) => {
      await this.editable(tx, id);
      for (const l of await quoteLinesOf(tx, id))
        await deletePendingStudent(tx, a.institutionId, l.userId);
      const [gone] = (
        await tx.execute<{ number: number }>(
          sql`delete from quotes where id = ${id} returning number`,
        )
      ).rows;
      await this.audit(tx, a, 'quote.deleted', 'quote', id, { name: `Q-${gone?.number}` });
    });
  }

  /** The owner sends a campus's quote on to Edura. */
  forward(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(sql`
        update quotes set status = 'submitted', forwarded_by = ${a.userId}, forwarded_at = now(),
          returned_reason = null, returned_by = null, updated_at = now()
        where id = ${id} and kind = 'students' and status in ('awaiting_owner', 'returned') returning id`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'quote.forwarded', 'quote', id);
    });
  }

  /** The owner returns a quote to the campus with a reason (it can be edited and posted again). */
  sendBack(a: Actor, id: string, reason: string) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(sql`
        update quotes set status = 'returned', returned_reason = ${reason}, returned_by = 'owner', updated_at = now()
        where id = ${id} and kind = 'students' and status in ('awaiting_owner', 'submitted') returning id`);
      if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'quote.returned', 'quote', id, { reason });
    });
  }

  /** The actor narrowed to the quote's campus: new students must be created in that campus. */
  private async inQuoteCampus(a: Actor, id: string): Promise<Actor> {
    const campusId = await this.tenant(a, async (tx) => {
      const [q] = (
        await tx.execute<{ campus_id: string }>(
          sql`select campus_id from quotes where id = ${id} and kind = 'students'`,
        )
      ).rows;
      if (!q) throw new AppError('RESOURCE_NOT_FOUND');
      return q.campus_id;
    });
    return { ...a, campus: { campusId } };
  }

  /** Locks the quote row; refuses approved quotes. Returns how many students it has. */
  private async editable(tx: Tx, id: string): Promise<number> {
    const [q] = (
      await tx.execute<{ status: QuoteStatus; students: number; kind: string }>(sql`
        select status, kind, (select count(*)::int from quote_lines l where l.quote_id = q.id) as students
        from quotes q where id = ${id} for update`)
    ).rows;
    // A plan upgrade is changed or withdrawn on the Billing page, never here.
    if (!q || q.kind !== 'students') throw new AppError('RESOURCE_NOT_FOUND');
    if (q.status === 'approved') throw new AppError('QUOTE_LOCKED');
    return q.students;
  }

  /** After an edit: priced again today at the current plan's price, and back through approval (straight to Edura for the owner). */
  private async repost(
    tx: Tx,
    a: Actor,
    id: string,
    isOwner: boolean,
    action: string,
    meta: Record<string, unknown>,
  ) {
    const plan = await currentPlan(tx, a.institutionId);
    await tx.execute(sql`
      update quotes set priced_on = ${todayPk()}::date, updated_at = now(),
        enrollment_minor = ${plan.enrollmentMinor}, monthly_minor = ${plan.monthlyMinor},
        status = ${isOwner ? 'submitted' : 'awaiting_owner'},
        forwarded_by = ${isOwner ? a.userId : null}, forwarded_at = ${isOwner ? sql`now()` : null},
        returned_reason = null, returned_by = null
      where id = ${id}`);
    await this.audit(tx, a, action, 'quote', id, meta);
  }

  /**
   * Students added before the Student Store (pending payment, on no quote) join this quote as they
   * are. Row-level security keeps them to the quote's campus.
   */
  private async attachExisting(tx: Tx, a: Actor, quoteId: string, ids: string[]) {
    for (const [i, id] of [...new Set(ids)].entries()) {
      const [s] = (
        await tx.execute<{ status: string; on_quote: boolean }>(sql`
          select m.status, exists (select 1 from quote_lines l where l.student_user_id = st.user_id) as on_quote
          from students st
          join memberships m on m.institution_id = st.institution_id and m.user_id = st.user_id
          where st.user_id = ${id} and st.archived_at is null`)
      ).rows;
      const bad = !s
        ? 'RESOURCE_NOT_FOUND'
        : s.status !== 'pending_payment' || s.on_quote
          ? 'RESOURCE_CONFLICT'
          : null;
      if (bad) throw new AppError(bad, [{ path: `existing.${i}`, message: bad }]);
      await tx
        .insert(quoteLines)
        .values({ institutionId: a.institutionId, quoteId, studentUserId: id });
    }
  }

  private async addLines(
    tx: Tx,
    a: Actor,
    quoteId: string,
    forms: NewStudent[],
    secrets: Awaited<ReturnType<PeopleService['studentSecrets']>>[],
  ) {
    const added = [];
    for (const [i, form] of forms.entries()) {
      try {
        const s = await this.people.insertStudent(
          tx,
          a,
          form,
          secrets[i] as (typeof secrets)[number],
        );
        await tx
          .insert(quoteLines)
          .values({ institutionId: a.institutionId, quoteId, studentUserId: s.userId });
        added.push({ name: form.name, ...s });
      } catch (e) {
        // Say which form failed: "Student 7: username taken", and which field when the error names one.
        if (e instanceof AppError) {
          const named = (Array.isArray(e.detail) ? e.detail : []).filter(
            (d): d is { path: string; message: string } =>
              typeof d?.path === 'string' && typeof d.message === 'string',
          );
          throw new AppError(
            e.code,
            named.length
              ? named.map((d) => ({ path: `students.${i}.${d.path}`, message: d.message }))
              : [{ path: `students.${i}`, message: e.code }],
          );
        }
        throw e;
      }
    }
    return added;
  }
}

/** The students on a quote, with their class choice and guardians (no phones). */
export async function quoteLinesOf(tx: Tx, quoteId: string) {
  const r = await tx.execute<{
    user_id: string;
    name: string;
    username: string | null;
    status: string;
    class_name: string | null;
    roll_no: string | null;
    guardians: { name: string; email: string | null }[] | null;
  }>(sql`
    select l.student_user_id as user_id, su.display_name as name, li.username, m.status,
      (select c.name || ' · ' || sec.name from classes c join sections sec on sec.id = c.section_id
         where c.id = s.placement_class_id) as class_name,
      s.placement_roll_no as roll_no,
      (select json_agg(json_build_object('name', gu.display_name, 'email', gu.email))
         from guardian_links gl join users gu on gu.id = gl.guardian_user_id
         where gl.institution_id = l.institution_id and gl.student_user_id = l.student_user_id) as guardians
    from quote_lines l
    join students s on s.institution_id = l.institution_id and s.user_id = l.student_user_id
    join users su on su.id = l.student_user_id
    join memberships m on m.institution_id = l.institution_id and m.user_id = l.student_user_id
    left join login_identifiers li on li.institution_id = l.institution_id and li.user_id = l.student_user_id
    where l.quote_id = ${quoteId}
    order by su.display_name`);
  return r.rows.map((x) => ({
    userId: x.user_id,
    name: x.name,
    username: x.username,
    status: x.status,
    className: x.class_name,
    rollNo: x.roll_no,
    guardians: x.guardians ?? [],
  }));
}
