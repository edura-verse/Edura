import { Controller, Get, Inject, Query } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../authz/access.js';
import { actorOf, tenantCtx } from '../authz/actor.js';
import { Db } from '../db/db.js';

const q = z.object({
  action: z.string().max(60).optional(),
  entityType: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

/** Read-only. The audit table has no update or delete grant, and this controller has no write route. */
@Controller('audit')
export class AuditController {
  constructor(@Inject(Db) private readonly db: Db) {}

  @RequirePermission('audit:read')
  @Get()
  list(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const a = actorOf(auth);
    const f = q.parse(raw);
    return this.db.withTenant(tenantCtx(a), async (tx) =>
      (
        await tx.execute<{
          id: string;
          at: string;
          actor: string | null;
          action: string;
          entity_type: string | null;
          entity_id: string | null;
          meta: unknown;
          request_id: string | null;
          campus_id: string | null;
          campus_name: string | null;
        }>(sql`
          select l.id, l.at::text, u.display_name as actor, l.action, l.entity_type, l.entity_id, l.meta, l.request_id,
            l.campus_id, c.name as campus_name
          from audit_log l left join users u on u.id = l.actor_user_id
          left join campuses c on c.id = l.campus_id
          where true ${f.action ? sql`and l.action like ${`${f.action}%`}` : sql``} ${f.entityType ? sql`and l.entity_type = ${f.entityType}` : sql``}
          order by l.at desc limit ${f.limit}`)
      ).rows.map((x) => ({
        id: x.id,
        at: x.at,
        actor: x.actor,
        action: x.action,
        entityType: x.entity_type,
        entityId: x.entity_id,
        meta: x.meta,
        requestId: x.request_id,
        campus: x.campus_id ? { id: x.campus_id, name: x.campus_name ?? '' } : null,
      })),
    );
  }
}
