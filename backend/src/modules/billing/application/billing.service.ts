import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayPk } from '../../quotes/application/pricing.js';
import { quotes } from '../../quotes/infrastructure/schema.js';

const TRIAL_DAYS = 14;
/** Owner decision 2026-12-28: during the free trial an organization's first 50 students are free. */
export const TRIAL_FREE_STUDENTS = 50;
const DEFAULT_PLAN = 'basic';

/** A plan as everyone sees it: features, campus limit and today's per-student price (paisa). */
export interface PlanView {
  key: string;
  name: string;
  features: string[];
  /** null = unlimited. */
  maxCampuses: number | null;
  /** Students (active + pending payment); null = unlimited. */
  maxStudents: number | null;
  /** Active teachers; null = unlimited. */
  maxTeachers: number | null;
  enrollmentMinor: number;
  monthlyMinor: number;
  currency: string;
}

/** The school's own plan, plus whether it is still in its free trial (no ads during the trial). */
export type CurrentPlan = PlanView & { trial: boolean };

const PLAN_COLUMNS = sql`p.key, p.name, p.features, (p.limits->>'max_campuses')::int as "maxCampuses",
  (p.limits->>'max_students')::int as "maxStudents", (p.limits->>'max_teachers')::int as "maxTeachers",
  pr.enrollment_fee_minor as "enrollmentMinor", pr.monthly_fee_minor as "monthlyMinor", pr.currency`;
const PRICE_JOIN = sql`join lateral (select * from pricing_rules r where r.plan_id = p.id and r.effective_from <= current_date
  order by r.effective_from desc limit 1) pr on true`;

/**
 * Every organization has exactly one subscription (organization_id defaults to the tenant's
 * organization); it starts as a 14-day trial of its plan (Basic when none was picked). Every
 * institute of it reads that row.
 */
async function ensure(tx: Tx, institutionId: string, planKey = DEFAULT_PLAN) {
  await tx.execute(sql`
    insert into subscriptions (institution_id, plan_id, status, trial_ends_on)
    select ${institutionId}, id, 'trial', current_date + ${TRIAL_DAYS}::int
    from plans where key = ${planKey} and active
    on conflict do nothing`);
}

/** The institution's current plan, inside an existing tenant transaction. */
export async function currentPlan(tx: Tx, institutionId: string): Promise<CurrentPlan> {
  await ensure(tx, institutionId);
  const [p] = (
    await tx.execute<CurrentPlan & Record<string, unknown>>(
      sql`select ${PLAN_COLUMNS}, s.status = 'trial' as trial from subscriptions s join plans p on p.id = s.plan_id ${PRICE_JOIN}`,
    )
  ).rows;
  if (!p) throw new Error('subscription has no plan or price');
  return p;
}

/** Throws unless the plan allows `wanted` active campuses (creating, restoring or downgrading). */
export function assertCampusRoom(max: number | null, wanted: number) {
  if (max !== null && wanted > max) throw new AppError('PLAN_CAMPUS_LIMIT', { maxCampuses: max });
}

/** Serialises campus count changes per organization (create, restore, archive, plan change). */
export const lockCampuses = (tx: Tx, institutionId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`campuses:${institutionId}`}, 0))`,
  );

/** How many students and teachers a school has, as the plan limits count them (whole organization). */
export interface Headcount {
  students: number;
  teachers: number;
}

export interface InstituteCount {
  institutionId: string;
  students: number;
  activeStudents: number;
  teachers: number;
}

/** Per-institute counts for the whole organization (database function org_headcount, 0039). */
export async function instituteCounts(tx: Tx): Promise<InstituteCount[]> {
  return (
    await tx.execute<InstituteCount & Record<string, unknown>>(sql`
      select o_institution_id as "institutionId", o_students as students,
        o_active_students as "activeStudents", o_teachers as teachers
      from org_headcount()`)
  ).rows;
}

/**
 * The plan covers the whole organization, so limits count every institute and every campus of it
 * (a second institute cannot dodge a cap).
 */
export async function headcount(tx: Tx): Promise<Headcount> {
  const rows = await instituteCounts(tx);
  return {
    students: rows.reduce((n, r) => n + r.students, 0),
    teachers: rows.reduce((n, r) => n + r.teachers, 0),
  };
}

/** Active institutes in the tenant's organization (institutions has no RLS). */
export const instituteCount = async (tx: Tx): Promise<number> =>
  (
    await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from institutions where organization_id = current_org_id() and status = 'active'`,
    )
  ).rows[0]?.n ?? 0;

const LIMIT_ERROR = { students: 'PLAN_STUDENT_LIMIT', teachers: 'PLAN_TEACHER_LIMIT' } as const;
const maxOf = (p: Pick<PlanView, 'maxStudents' | 'maxTeachers'>, kind: keyof Headcount) =>
  kind === 'students' ? p.maxStudents : p.maxTeachers;

/** Throws unless `count` students/teachers fit the plan. */
export function assertFits(
  p: Pick<PlanView, 'maxStudents' | 'maxTeachers'>,
  count: Partial<Headcount>,
) {
  for (const kind of ['students', 'teachers'] as const) {
    const max = maxOf(p, kind);
    if (max !== null && (count[kind] ?? 0) > max) throw new AppError(LIMIT_ERROR[kind], { max });
  }
}

/** Serialises headcount changes per organization, across its institutes (adding people, plan change). */
export const lockHeadcount = (tx: Tx, institutionId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('headcount:' || coalesce(current_org_id()::text, ${institutionId}), 0))`,
  );

/** Where the free trial stands (Pakistan date): running, over, or not on a trial at all. */
export async function trialPhase(tx: Tx): Promise<'running' | 'ended' | 'none'> {
  const [s] = (
    await tx.execute<{ running: boolean }>(sql`
      select trial_ends_on >= ${todayPk()}::date as running from subscriptions
      where status = 'trial' and trial_ends_on is not null`)
  ).rows;
  if (!s) return 'none';
  return s.running ? 'running' : 'ended';
}

/**
 * How many more students the running trial takes free (0 when there is no running trial). Counts
 * the whole organization, plus free students since archived, so archiving does not free a place.
 * Takes the headcount lock: call it in the transaction that adds or activates the students.
 */
export async function trialPlacesLeft(tx: Tx, institutionId: string): Promise<number> {
  await lockHeadcount(tx, institutionId);
  await currentPlan(tx, institutionId);
  if ((await trialPhase(tx)) !== 'running') return 0;
  const [gone] = (
    await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from students
      where free_trial_at is not null and archived_at is not null`)
  ).rows;
  return TRIAL_FREE_STUDENTS - (await headcount(tx)).students - (gone?.n ?? 0);
}

/**
 * Call before adding (or re-activating) `adding` students or teachers, inside the same transaction.
 * Every path that creates a student or grants the Teacher role goes through here.
 */
export async function assertHeadroom(
  tx: Tx,
  institutionId: string,
  kind: keyof Headcount,
  adding = 1,
) {
  await lockHeadcount(tx, institutionId);
  const plan = await currentPlan(tx, institutionId);
  if (maxOf(plan, kind) === null) return;
  assertFits(plan, { [kind]: (await headcount(tx))[kind] + adding });
}

/**
 * How many more students or teachers the plan takes right now (null: no limit). Lets an import
 * refuse rows before hashing passwords for them; assertHeadroom stays the real check.
 */
export async function headroom(tx: Tx, institutionId: string, kind: keyof Headcount) {
  const max = maxOf(await currentPlan(tx, institutionId), kind);
  return max === null ? null : Math.max(max - (await headcount(tx))[kind], 0);
}

/** Before a suspended member becomes active again: they count against the plan once more. */
export async function assertRoomToRestore(tx: Tx, institutionId: string, membershipId: string) {
  const keys = (
    await tx.execute<{ key: string }>(sql`
      select r.key from membership_roles mr
      join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
      where mr.membership_id = ${membershipId}`)
  ).rows.map((r) => r.key);
  if (keys.includes('student')) await assertHeadroom(tx, institutionId, 'students');
  if (keys.includes('teacher')) await assertHeadroom(tx, institutionId, 'teachers');
}

export const activeCampuses = async (tx: Tx): Promise<number> =>
  (
    await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from campuses where status = 'active'`,
    )
  ).rows[0]?.n ?? 0;

/** Plans, trial, per-student pricing and feature entitlements. All numbers come from the database. */
@Injectable()
export class BillingService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** Public price list for the pricing page (platform data, no tenant). */
  async plans(): Promise<PlanView[]> {
    return (
      await this.db.global((tx) =>
        tx.execute<PlanView & Record<string, unknown>>(
          sql`select ${PLAN_COLUMNS} from plans p ${PRICE_JOIN} where p.active order by p.position`,
        ),
      )
    ).rows;
  }

  /** The plan any signed-in member's school is on (guardians have no campus, so org level). */
  planOf(institutionId: string, userId: string): Promise<CurrentPlan> {
    return this.db.withTenant(
      { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES },
      (tx) => currentPlan(tx, institutionId),
    );
  }

  /** Puts an organization straight on a plan (test fixtures and dev seeds only, never an HTTP route). */
  async start(institutionId: string, userId: string, planKey: string) {
    await this.db.withTenant(
      { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES },
      (tx) => ensure(tx, institutionId, planKey),
    );
  }

  /**
   * Sign-up (owner 2026-12-09, no Free plan): the organization starts a 14-day free trial of the
   * plan it picked, whichever it is. Moving to a bigger plan later is still a request Edura approves.
   */
  async signUp(institutionId: string, userId: string, planKey: string, count: Headcount) {
    await this.db.withTenant(
      { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES },
      async (tx) => {
        await ensure(tx, institutionId, planKey);
        await event(tx, institutionId, userId, 'signed_up', { plan: planKey, headcount: count });
      },
    );
  }

  /**
   * Sign-up check, before the organization exists: the plan is real. The headcount need not fit
   * it (owner 2026-12-16: any plan can be claimed); the plan's limits apply when people are added.
   */
  async assertSignupPlan(planKey: string) {
    const p = (await this.plans()).find((x) => x.key === planKey);
    if (!p) throw new AppError('VALIDATION_FAILED', [{ path: 'planKey', message: 'unknown plan' }]);
  }

  /**
   * Records the upgrade request and its bill: the request's own Q-number (owner 2026-12-20: whatever
   * a school buys from Edura is a code). Asking again for another plan re-prices the same code.
   * The estimate is what the Billing page has always shown: every active student on the new price.
   */
  private async request(tx: Tx, a: Actor, planKey: string, count: Headcount) {
    const [to] = (
      await tx.execute<{ id: string; enrollmentMinor: number; monthlyMinor: number }>(sql`
        select p.id, pr.enrollment_fee_minor as "enrollmentMinor", pr.monthly_fee_minor as "monthlyMinor"
        from plans p ${PRICE_JOIN} where p.key = ${planKey}`)
    ).rows;
    if (!to) throw new AppError('RESOURCE_NOT_FOUND');
    const active = (await instituteCounts(tx)).reduce((n, r) => n + r.activeStudents, 0);
    const estimate = active * to.monthlyMinor;
    await tx.execute(sql`
      update subscriptions set requested_plan_id = ${to.id}, requested_headcount = ${JSON.stringify(count)}::jsonb`);
    const re = await tx.execute(sql`
      update quotes set plan_id = ${to.id}, headcount = ${JSON.stringify(count)}::jsonb,
        enrollment_minor = ${to.enrollmentMinor}, monthly_minor = ${to.monthlyMinor},
        estimate_minor = ${estimate}, priced_on = ${todayPk()}::date, updated_at = now()
      where institution_id = ${a.institutionId} and kind = 'plan_upgrade' and status = 'submitted'
      returning id`);
    if (!re.rows.length) {
      // Every quote belongs to a campus: the caller's own, or the institute's first at organization level.
      const [first] = (
        await tx.execute<{ id: string }>(
          sql`select id from campuses where institution_id = ${a.institutionId} order by created_at limit 1`,
        )
      ).rows;
      const campusId = 'campusId' in a.campus ? a.campus.campusId : first?.id;
      if (!campusId) throw new AppError('CAMPUS_NOT_SELECTED');
      const [from] = (await tx.execute<{ plan_id: string }>(sql`select plan_id from subscriptions`))
        .rows;
      await tx.insert(quotes).values({
        institutionId: a.institutionId,
        campusId,
        status: 'submitted',
        kind: 'plan_upgrade',
        planId: to.id,
        fromPlanId: from?.plan_id,
        headcount: count,
        estimateMinor: estimate,
        enrollmentMinor: to.enrollmentMinor,
        monthlyMinor: to.monthlyMinor,
        pricedOn: todayPk(),
        createdBy: a.userId,
        forwardedBy: a.userId,
        forwardedAt: new Date(),
      });
    }
    await event(tx, a.institutionId, a.userId, 'plan_requested', { to: planKey, headcount: count });
  }

  /**
   * `canPay`: the caller may manage billing, so while an upgrade waits they also get how to pay Edura
   * (the QR, number and instructions Edura sets in the portal), as on a quote.
   */
  async overview(a: Actor, canPay = false) {
    return this.tenant(a, async (tx) => {
      const plan = await currentPlan(tx, a.institutionId);
      const [s] = (
        await tx.execute<{
          status: string;
          trial_ends_on: string | null;
          renews_on: string | null;
        }>(sql`select status, trial_ends_on::text, renews_on::text from subscriptions`)
      ).rows;
      const [u] = (
        await tx.execute<{ active: number; pending: number }>(sql`
        select count(*) filter (where m.status = 'active')::int as active, count(*) filter (where m.status = 'pending_payment')::int as pending
        from students st join memberships m on m.institution_id = st.institution_id and m.user_id = st.user_id`)
      ).rows;
      // One bill for the organization: every institute's active students.
      const orgActive = (await instituteCounts(tx)).reduce((n, r) => n + r.activeStudents, 0);
      const events = (
        await tx.execute<{ event: string; at: string; detail: unknown }>(
          sql`select event, at::text, detail from subscription_events order by at desc limit 50`,
        )
      ).rows;
      const active = u?.active ?? 0;
      const institutes = await instituteCount(tx);
      const [req] = (
        await tx.execute<{
          key: string;
          headcount: Headcount;
          monthlyMinor: number;
          quoteId: string | null;
          quoteNumber: number | null;
        }>(sql`
          select p.key, s.requested_headcount as headcount, pr.monthly_fee_minor as "monthlyMinor",
            q.id as "quoteId", q.number as "quoteNumber"
          from subscriptions s join plans p on p.id = s.requested_plan_id ${PRICE_JOIN}
          left join quotes q on q.kind = 'plan_upgrade' and q.status = 'submitted'
            and q.institution_id = ${a.institutionId}`)
      ).rows;
      const [pay] =
        req && canPay
          ? (
              await tx.execute<{
                payment_contact: string | null;
                payment_instructions: string | null;
                payment_qr: string | null;
              }>(
                sql`select payment_contact, payment_instructions, payment_qr from platform_settings where id = 1`,
              )
            ).rows
          : [];
      return {
        plan,
        status: s?.status,
        trialEndsOn: s?.trial_ends_on ?? null,
        renewsOn: s?.renews_on ?? null,
        usage: {
          activeStudents: active,
          pendingStudents: u?.pending ?? 0,
          activeCampuses: await activeCampuses(tx),
          ...(await headcount(tx)),
          institutes,
          estimatedMonthlyMinor: orgActive * plan.monthlyMinor,
        },
        /** An upgrade waiting for Edura's approval. */
        request: req
          ? {
              plan: req.key,
              headcount: req.headcount,
              /** The request's code, as on People → Quotes (only people who manage billing can open it). */
              quote:
                req.quoteId && req.quoteNumber !== null
                  ? { id: req.quoteId, label: `Q-${req.quoteNumber}` }
                  : null,
              /** Every institute's active students on the requested plan's price: a guide, not a bill. */
              estimatedMonthlyMinor: orgActive * req.monthlyMinor,
            }
          : null,
        /** How to pay Edura for the waiting upgrade: only for those who manage billing. */
        payment:
          req && canPay
            ? {
                contact: pay?.payment_contact ?? null,
                instructions: pay?.payment_instructions ?? null,
                qr: pay?.payment_qr ?? null,
              }
            : null,
        availablePlans: await this.plans(),
        events,
      };
    });
  }

  /**
   * Owner rule 2026-11-26: nobody moves to a bigger plan without Edura's permission. An upgrade is
   * only a request (approved in the internal portal once payment is verified); the plan does not
   * change until then. A move down is immediate (features lock, data is kept) but is refused while
   * the school has more campuses, students or teachers than the smaller plan allows.
   * Either way the school's students and teachers must fit the plan. The school need not type them:
   * unless the caller sends its own counts, they are read from the organization's records.
   */
  changePlan(a: Actor, planKey: string, given?: Headcount) {
    return this.tenant(a, async (tx) => {
      const count = given ?? (await headcount(tx));
      const from = await currentPlan(tx, a.institutionId);
      // Cheapest first, so a higher index is a bigger plan.
      const all = await this.plans();
      const rank = (key: string) => all.findIndex((p) => p.key === key);
      const to = all[rank(planKey)];
      if (!to) throw new AppError('RESOURCE_NOT_FOUND');
      assertFits(to, count);
      if (from.key === planKey) {
        await this.cancel(tx, a);
        return { plan: planKey, requested: null };
      }
      if (rank(planKey) > rank(from.key)) {
        await this.request(tx, a, planKey, count);
        await this.audit(tx, a, 'billing.plan_requested', 'subscription', a.institutionId, {
          from: from.key,
          to: planKey,
          headcount: count,
        });
        return { plan: from.key, requested: planKey };
      }
      await lockCampuses(tx, a.institutionId);
      await lockHeadcount(tx, a.institutionId);
      // Only Enterprise has more than one institute (organizations feature).
      if (!to.features.includes('organizations') && (await instituteCount(tx)) > 1)
        throw new AppError('PLAN_INSTITUTE_LIMIT');
      assertCampusRoom(to.maxCampuses, await activeCampuses(tx));
      assertFits(to, await headcount(tx));
      await tx.execute(
        sql`update subscriptions set plan_id = (select id from plans where key = ${planKey}), requested_plan_id = null, requested_headcount = null`,
      );
      // Moving down settles any upgrade that was waiting: its code goes with it.
      await withdrawUpgradeQuote(tx);
      const detail = { from: from.key, to: planKey, headcount: count };
      await event(tx, a.institutionId, a.userId, 'plan_changed', detail);
      await this.audit(tx, a, 'billing.plan_changed', 'subscription', a.institutionId, detail);
      return { plan: planKey, requested: null };
    });
  }

  /** Withdraws a waiting upgrade request. */
  cancelRequest(a: Actor) {
    return this.tenant(a, (tx) => this.cancel(tx, a));
  }

  private async cancel(tx: Tx, a: Actor) {
    const r = await tx.execute(sql`
      update subscriptions set requested_plan_id = null, requested_headcount = null
      where requested_plan_id is not null returning 1`);
    await withdrawUpgradeQuote(tx);
    if (r.rows.length) await event(tx, a.institutionId, a.userId, 'plan_request_cancelled', {});
  }
}

/** The school withdrew its request (or moved down): the waiting upgrade code is deleted. */
const withdrawUpgradeQuote = (tx: Tx) =>
  tx.execute(sql`delete from quotes where kind = 'plan_upgrade' and status = 'submitted'`);

const event = (tx: Tx, institutionId: string, actor: string, name: string, detail: unknown) =>
  tx.execute(
    sql`insert into subscription_events (institution_id, event, detail, actor) values (${institutionId}, ${name}, ${JSON.stringify(detail)}::jsonb, ${actor})`,
  );
