import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';

const TRIAL_DAYS = 14;
const DEFAULT_PLAN = 'basic';
/** The free plan has no trial: it is free for as long as the school fits it (owner 2026-12-08). */
const FREE_PLAN = 'free';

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
 * organization); the first look creates a Basic trial (a Free school starts active, no trial).
 * Every institute of it reads that row.
 */
async function ensure(tx: Tx, institutionId: string, planKey = DEFAULT_PLAN) {
  const free = planKey === FREE_PLAN;
  await tx.execute(sql`
    insert into subscriptions (institution_id, plan_id, status, trial_ends_on)
    select ${institutionId}, id, ${free ? 'active' : 'trial'}, ${free ? null : sql`current_date + ${TRIAL_DAYS}::int`}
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
const lockHeadcount = (tx: Tx, institutionId: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('headcount:' || coalesce(current_org_id()::text, ${institutionId}), 0))`,
  );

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
   * Sign-up (owner rules 2026-11-26, 2026-12-08): Free starts on Free with no trial; every other pick
   * starts the Basic trial, and a bigger plan picked becomes an upgrade request that Edura approves
   * in the internal portal.
   */
  async signUp(institutionId: string, userId: string, planKey: string, count: Headcount) {
    await this.db.withTenant(
      { tenantId: institutionId, actorUserId: userId, campus: ALL_CAMPUSES },
      async (tx) => {
        const start = planKey === FREE_PLAN ? FREE_PLAN : DEFAULT_PLAN;
        await ensure(tx, institutionId, start);
        await event(tx, institutionId, userId, 'signed_up', { plan: planKey, headcount: count });
        if (planKey !== start) await this.request(tx, institutionId, userId, planKey, count);
      },
    );
  }

  /** Sign-up check, before the organization exists: the plan is real and the headcount fits it. */
  async assertSignupFits(planKey: string, count: Headcount) {
    const p = (await this.plans()).find((x) => x.key === planKey);
    if (!p) throw new AppError('VALIDATION_FAILED', [{ path: 'planKey', message: 'unknown plan' }]);
    assertFits(p, count);
  }

  private async request(
    tx: Tx,
    institutionId: string,
    userId: string,
    planKey: string,
    count: Headcount,
  ) {
    await tx.execute(sql`
      update subscriptions set requested_plan_id = (select id from plans where key = ${planKey}),
        requested_headcount = ${JSON.stringify(count)}::jsonb`);
    await event(tx, institutionId, userId, 'plan_requested', { to: planKey, headcount: count });
  }

  async overview(a: Actor) {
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
        await tx.execute<{ key: string; headcount: Headcount }>(sql`
          select p.key, s.requested_headcount as headcount from subscriptions s
          join plans p on p.id = s.requested_plan_id`)
      ).rows;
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
        request: req ? { plan: req.key, headcount: req.headcount } : null,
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
   * Either way the school says how many students and teachers it has, and that must fit the plan.
   */
  changePlan(a: Actor, planKey: string, count: Headcount) {
    return this.tenant(a, async (tx) => {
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
        await this.request(tx, a.institutionId, a.userId, planKey, count);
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
      // Free has no trial: moving down to it ends any trial (past_due or cancelled stay as they are).
      await tx.execute(
        sql`update subscriptions set plan_id = (select id from plans where key = ${planKey}), requested_plan_id = null, requested_headcount = null
          ${planKey === FREE_PLAN ? sql`, status = case when status = 'trial' then 'active' else status end, trial_ends_on = null` : sql``}`,
      );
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
    if (r.rows.length) await event(tx, a.institutionId, a.userId, 'plan_request_cancelled', {});
  }
}

const event = (tx: Tx, institutionId: string, actor: string, name: string, detail: unknown) =>
  tx.execute(
    sql`insert into subscription_events (institution_id, event, detail, actor) values (${institutionId}, ${name}, ${JSON.stringify(detail)}::jsonb, ${actor})`,
  );
