import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';

const TRIAL_DAYS = 30;

/** Plans, trial, per-student pricing and feature entitlements. All numbers come from the database. */
@Injectable()
export class BillingService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  /** Every institution has exactly one subscription; the first look creates a Standard trial. */
  private async ensure(tx: Tx, a: Actor) {
    await tx.execute(sql`
      insert into subscriptions (institution_id, plan_id, status, trial_ends_on)
      select ${a.institutionId}, (select id from plans where key = 'standard'), 'trial', current_date + ${TRIAL_DAYS}::int
      on conflict (institution_id) do nothing`);
  }

  async overview(a: Actor) {
    return this.tenant(a, async (tx) => {
      await this.ensure(tx, a);
      const [s] = (
        await tx.execute<{
          plan_key: string;
          plan_name: string;
          features: string[];
          status: string;
          trial_ends_on: string | null;
          renews_on: string | null;
          requested: string | null;
          started_on: string;
        }>(sql`
        select p.key as plan_key, p.name as plan_name, p.features, s.status, s.trial_ends_on::text, s.renews_on::text, rp.key as requested, s.started_on::text
        from subscriptions s join plans p on p.id = s.plan_id left join plans rp on rp.id = s.requested_plan_id`)
      ).rows;
      const [price] = (
        await tx.execute<{
          enrollment: number;
          monthly: number;
          min: number;
          max: number;
          currency: string;
          from: string;
        }>(sql`
        select enrollment_fee_minor as enrollment, monthly_fee_minor as monthly, monthly_min_minor as min, monthly_max_minor as max, currency, effective_from::text as from
        from pricing_rules where effective_from <= current_date order by effective_from desc limit 1`)
      ).rows;
      const [u] = (
        await tx.execute<{ active: number; pending: number }>(sql`
        select count(*) filter (where m.status = 'active')::int as active, count(*) filter (where m.status = 'pending_payment')::int as pending
        from students st join memberships m on m.institution_id = st.institution_id and m.user_id = st.user_id`)
      ).rows;
      const plans = (
        await tx.execute<{ key: string; name: string; features: string[] }>(
          sql`select key, name, features from plans where active order by key`,
        )
      ).rows;
      const events = (
        await tx.execute<{ event: string; actor: string; at: string; detail: unknown }>(
          sql`select event, actor, at::text, detail from subscription_events order by at desc limit 50`,
        )
      ).rows;
      const active = u?.active ?? 0;
      return {
        plan: { key: s?.plan_key, name: s?.plan_name, features: s?.features ?? [] },
        status: s?.status,
        trialEndsOn: s?.trial_ends_on,
        renewsOn: s?.renews_on,
        requestedPlan: s?.requested,
        startedOn: s?.started_on,
        pricing: price
          ? {
              currency: price.currency,
              enrollmentFeeMinor: price.enrollment,
              monthlyFeeMinor: price.monthly,
              monthlyMinMinor: price.min,
              monthlyMaxMinor: price.max,
              effectiveFrom: price.from,
              firstMonthPerNewStudentMinor: price.enrollment + price.monthly,
            }
          : null,
        usage: {
          activeStudents: active,
          pendingStudents: u?.pending ?? 0,
          estimatedMonthlyMinor: price ? active * price.monthly : null,
        },
        availablePlans: plans,
        events,
      };
    });
  }

  /** The institution asks to move to another plan. Nothing changes until the platform owner approves; no payment is taken here. */
  requestChange(a: Actor, planKey: string) {
    return this.tenant(a, async (tx) => {
      await this.ensure(tx, a);
      const [p] = (
        await tx.execute<{ id: string; key: string }>(
          sql`select id, key from plans where key = ${planKey} and active`,
        )
      ).rows;
      if (!p) throw new AppError('RESOURCE_NOT_FOUND');
      await tx.execute(sql`update subscriptions set requested_plan_id = ${p.id}`);
      await tx.execute(
        sql`insert into subscription_events (institution_id, event, detail, actor) values (${a.institutionId}, 'plan_change_requested', ${JSON.stringify({ planKey })}::jsonb, ${a.userId})`,
      );
      await this.audit(tx, a, 'billing.plan_change_requested', 'subscription', a.institutionId, {
        planKey,
      });
    });
  }

  async features(a: Actor): Promise<string[]> {
    return this.tenant(a, async (tx) => {
      await this.ensure(tx, a);
      const r = await tx.execute<{ features: string[] }>(
        sql`select p.features from subscriptions s join plans p on p.id = s.plan_id where s.status <> 'cancelled'`,
      );
      return r.rows[0]?.features ?? [];
    });
  }

  /** Call from any feature that belongs to a paid plan (online tests, training...). */
  async require(a: Actor, feature: string): Promise<void> {
    if (!(await this.features(a)).includes(feature))
      throw new AppError('PLAN_FEATURE_NOT_INCLUDED', { feature });
  }
}
