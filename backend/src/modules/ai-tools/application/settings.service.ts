import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { AiService } from '../../../platform/ai/ai.service.js';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { roleApplies, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { textArray } from './sql.js';

export const settingsInput = z.object({
  enabled: z.boolean(),
  /** Generations per month; null = the platform ceiling. Never above the ceiling. */
  monthlyQuota: z.number().int().min(0).max(1_000_000).nullable(),
  disabledRoles: z.array(z.string().trim().min(1).max(60)).max(30),
});
export type SettingsInput = z.infer<typeof settingsInput>;

/** AI Settings: on / off for the institute, its monthly quota, and which roles may not use the tools. */
@Injectable()
export class AiSettingsService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(AiService) private readonly ai: AiService,
  ) {
    super(db);
  }

  get ceiling() {
    return this.env.AI_TENANT_MONTHLY_QUOTA;
  }

  /** The institute's row, or the defaults when nothing was ever saved. */
  async read(tx: Tx) {
    const { rows } = await tx.execute<{
      enabled: boolean;
      monthly_quota: number | null;
      disabled_roles: string[];
    }>(sql`select enabled, monthly_quota, disabled_roles from ai_settings`);
    const r = rows[0];
    const custom = r?.monthly_quota ?? null;
    return {
      enabled: r?.enabled ?? true,
      customQuota: custom,
      quota: Math.min(custom ?? this.ceiling, this.ceiling),
      disabledRoles: r?.disabled_roles ?? [],
    };
  }

  /** Generations counted this UTC month (the quota counts the AI teacher suite only). */
  async monthUsed(tx: Tx): Promise<number> {
    const { rows } = await tx.execute<{ n: number }>(sql`
      select coalesce(sum(requests), 0)::int as n from ai_usage_tenant
      where day >= date_trunc('month', (now() at time zone 'utc')::date) and feature like 'teacher.%'`);
    return rows[0]?.n ?? 0;
  }

  /**
   * AI must be on for the institute, and the person must hold ai:use through at least one role that
   * is not switched off. (The permission itself is checked by the route; this is the AI Settings part.)
   */
  async assertUsable(tx: Tx, s: Actor) {
    const st = await this.read(tx);
    if (!st.enabled) throw new AppError('AI_DISABLED');
    const { rows } = await tx.execute<{ ok: boolean }>(sql`
      select exists (
        select 1 from memberships m
        join membership_roles mr on mr.membership_id = m.id and mr.institution_id = m.institution_id
        join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
        join role_permissions rp on rp.role_id = r.id and rp.institution_id = r.institution_id
                                and rp.permission_key = 'ai:use'
        where m.user_id = ${s.userId} and m.status = 'active' and ${roleApplies('mr')}
          and not (r.key = any(${textArray(st.disabledRoles)}))
      ) as ok`);
    if (!rows[0]?.ok) throw new AppError('AI_DISABLED');
    return st;
  }

  status(s: Actor) {
    return this.tenant(s, async (tx) => {
      const st = await this.read(tx);
      const used = await this.monthUsed(tx);
      const mine = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from ai_generations
        where owner_user_id = ${s.userId} and not archived`);
      return {
        providerConfigured: this.ai.enabled,
        enabled: st.enabled,
        monthlyQuota: st.quota,
        used,
        remaining: Math.max(0, st.quota - used),
        saved: mine.rows[0]?.n ?? 0,
        resetsOn: nextMonthUtc(),
      };
    });
  }

  settings(s: Actor) {
    return this.tenant(s, async (tx) => {
      const st = await this.read(tx);
      const roles = await tx.execute<{ key: string; name: string }>(sql`
        select distinct r.key, r.name from roles r
        join role_permissions rp on rp.role_id = r.id and rp.institution_id = r.institution_id
        where rp.permission_key = 'ai:use' order by r.name`);
      return {
        providerConfigured: this.ai.enabled,
        enabled: st.enabled,
        monthlyQuota: st.customQuota,
        effectiveQuota: st.quota,
        ceiling: this.ceiling,
        disabledRoles: st.disabledRoles,
        roles: roles.rows,
      };
    });
  }

  update(s: Actor, input: SettingsInput) {
    if (input.monthlyQuota !== null && input.monthlyQuota > this.ceiling)
      throw new AppError('VALIDATION_FAILED', [
        {
          path: 'monthlyQuota',
          message: `at most ${this.ceiling} a month on this server`,
        },
      ]);
    return this.tenant(s, async (tx) => {
      const known = await tx.execute<{ key: string }>(sql`select distinct key from roles`);
      const keys = new Set(known.rows.map((r) => r.key));
      const bad = input.disabledRoles.find((k) => !keys.has(k));
      if (bad)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'disabledRoles', message: `there is no role "${bad}"` },
        ]);
      await tx.execute(sql`
        insert into ai_settings (institution_id, enabled, monthly_quota, disabled_roles, updated_by, updated_at)
        values (${s.institutionId}, ${input.enabled}, ${input.monthlyQuota}, ${textArray(input.disabledRoles)}, ${s.userId}, now())
        on conflict (institution_id) do update set enabled = excluded.enabled,
          monthly_quota = excluded.monthly_quota, disabled_roles = excluded.disabled_roles,
          updated_by = excluded.updated_by, updated_at = now()`);
      await this.audit(tx, s, 'ai.settings_changed', 'ai_settings', s.institutionId, {
        enabled: input.enabled,
        monthlyQuota: input.monthlyQuota,
        disabledRoles: input.disabledRoles,
      });
    });
  }
}

/** First day of next month, UTC, as a date. */
function nextMonthUtc(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
    .toISOString()
    .slice(0, 10);
}
