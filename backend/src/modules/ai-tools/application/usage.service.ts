import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AiSettingsService } from './settings.service.js';

/** Usage Analytics for administrators: counters per day and kind, and who generated how much. No content. */
@Injectable()
export class UsageService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(AiSettingsService) private readonly settings: AiSettingsService,
  ) {
    super(db);
  }

  usage(s: Actor, days: number) {
    return this.tenant(s, async (tx) => {
      const st = await this.settings.read(tx);
      const used = await this.settings.monthUsed(tx);
      const byDay = await tx.execute<{
        day: string;
        requests: number;
        cache_hits: number;
        errors: number;
        blocked: number;
        input_tokens: number;
        output_tokens: number;
        cost: number;
      }>(sql`
        select day::text, sum(requests)::int as requests, sum(cache_hits)::int as cache_hits, sum(errors)::int as errors,
               sum(blocked)::int as blocked, sum(input_tokens)::float8 as input_tokens, sum(output_tokens)::float8 as output_tokens,
               sum(cost_micro_usd)::float8 as cost
        from ai_usage_tenant where feature like 'teacher.%' and day >= (now() at time zone 'utc')::date - ${days}::int
        group by day order by day`);
      const byKind = await tx.execute<{ feature: string; requests: number }>(sql`
        select feature, sum(requests)::int as requests from ai_usage_tenant
        where feature like 'teacher.%' and day >= (now() at time zone 'utc')::date - ${days}::int
        group by feature order by requests desc`);
      const byUser = await tx.execute<{
        user_id: string;
        name: string;
        made: number;
        failed: number;
      }>(sql`
        select g.owner_user_id as user_id, u.display_name as name,
               count(*) filter (where g.status = 'done')::int as made, count(*) filter (where g.status = 'failed')::int as failed
        from ai_generations g join users u on u.id = g.owner_user_id
        where g.created_at >= now() - (${days} * interval '1 day')
        group by g.owner_user_id, u.display_name order by made desc limit 100`);
      return {
        monthlyQuota: st.quota,
        used,
        days: byDay.rows.map((r) => ({
          day: r.day,
          requests: r.requests,
          cacheHits: r.cache_hits,
          errors: r.errors,
          blocked: r.blocked,
          inputTokens: r.input_tokens,
          outputTokens: r.output_tokens,
          costUsd: Math.round(r.cost) / 1e6,
        })),
        kinds: byKind.rows.map((r) => ({
          kind: r.feature.replace('teacher.', ''),
          requests: r.requests,
        })),
        people: byUser.rows.map((r) => ({
          userId: r.user_id,
          name: r.name,
          made: r.made,
          failed: r.failed,
        })),
      };
    });
  }
}
