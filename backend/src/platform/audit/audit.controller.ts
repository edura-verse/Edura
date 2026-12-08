import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../authz/access.js';
import { actorOf, tenantCtx } from '../authz/actor.js';
import { Db, type Tx } from '../db/db.js';
import { isoDate } from '../http/iso-date.js';
import { AREAS, type Area, areaOf, areaPrefixes, describeEntry } from './describe.js';

const q = z.object({
  action: z.string().max(60).optional(),
  entityType: z.string().max(40).optional(),
  entityId: z.string().max(80).optional(),
  actor: z.string().uuid().optional(),
  area: z
    .enum(['fees', 'finance', 'results', 'people', 'signin', 'settings', 'learning', 'other'])
    .optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  // Where the last page ended: "<at>|<id>" (what `next` returns).
  before: z
    .string()
    .max(80)
    .regex(/^[^|]+\|[0-9a-f-]{36}$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
type Filters = z.infer<typeof q>;

type Raw = {
  id: string;
  at: string;
  actor: string | null;
  actor_id: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  entity_name: string | null;
  meta: Record<string, unknown> | null;
  request_id: string | null;
  campus_id: string | null;
  campus_name: string | null;
};

const shape = (x: Raw) => ({
  id: x.id,
  at: x.at,
  actor: x.actor,
  actorId: x.actor_id,
  action: x.action,
  area: areaOf(x.action),
  // Older entries did not store the person's name: use the one the entry points at.
  text: describeEntry({
    actor: x.actor,
    action: x.action,
    entityType: x.entity_type,
    entityId: x.entity_id,
    meta: x.entity_name ? { name: x.entity_name, ...x.meta } : x.meta,
  }),
  entityType: x.entity_type,
  entityId: x.entity_id,
  meta: x.meta,
  requestId: x.request_id,
  campus: x.campus_id ? { id: x.campus_id, name: x.campus_name ?? '' } : null,
});

// The CASE keeps the uuid casts to rows that really point at a person or a membership.
const SELECT = sql`select l.id, l.at::text, u.display_name as actor, l.actor_user_id as actor_id, l.action,
    l.entity_type, l.entity_id, l.meta, l.request_id, l.campus_id, c.name as campus_name,
    case l.entity_type
      when 'user' then (select eu.display_name from users eu where eu.id = l.entity_id::uuid)
      when 'membership' then (select eu.display_name from memberships m join users eu on eu.id = m.user_id
                              where m.id = l.entity_id::uuid)
    end as entity_name
  from audit_log l left join users u on u.id = l.actor_user_id left join campuses c on c.id = l.campus_id`;

const prefixMatch = (prefixes: string[]) =>
  sql.join(
    prefixes.map((p) => sql`l.action like ${`${p}%`}`),
    sql` or `,
  );

/** "Other" is everything the named areas do not claim. */
const areaWhere = (area: Area): SQL =>
  area === 'other'
    ? sql`and not (${prefixMatch(AREAS.flatMap((a) => a.prefixes))})`
    : sql`and (${prefixMatch(areaPrefixes(area))})`;

/** Read-only. The audit table has no update or delete grant, and this controller has no write route. */
@Controller('audit')
export class AuditController {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** One page, newest first, plus one extra row so the caller knows whether there is a next page. */
  private rows(tx: Tx, f: Filters) {
    const [beforeAt, beforeId] = f.before?.split('|') ?? [];
    return tx.execute<Raw>(sql`${SELECT} where true
      ${f.action ? sql`and l.action like ${`${f.action}%`}` : sql``}
      ${f.entityType ? sql`and l.entity_type = ${f.entityType}` : sql``}
      ${f.entityId ? sql`and l.entity_id = ${f.entityId}` : sql``}
      ${f.actor ? sql`and l.actor_user_id = ${f.actor}` : sql``}
      ${f.area ? areaWhere(f.area) : sql``}
      ${f.from ? sql`and l.at >= (${f.from}::date::timestamp at time zone 'Asia/Karachi')` : sql``}
      ${f.to ? sql`and l.at < ((${f.to}::date + 1)::timestamp at time zone 'Asia/Karachi')` : sql``}
      ${beforeAt ? sql`and (l.at, l.id) < (${beforeAt}::timestamptz, ${beforeId}::uuid)` : sql``}
      order by l.at desc, l.id desc limit ${f.limit + 1}`);
  }

  /** The original list (an array: the dashboards read it); rows now also carry `text` and `area`. */
  @RequirePermission('audit:read')
  @Get()
  list(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const f = q.parse(raw);
    return this.db.withTenant(tenantCtx(actorOf(auth)), async (tx) =>
      (await this.rows(tx, f)).rows.slice(0, f.limit).map(shape),
    );
  }

  /** The Audit Log page: filters, a cursor for older entries, and the choices for the filter menus. */
  @RequirePermission('audit:read')
  @Get('log')
  log(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const f = q.parse(raw);
    return this.db.withTenant(tenantCtx(actorOf(auth)), async (tx) => {
      const all = (await this.rows(tx, f)).rows;
      const rows = all.slice(0, f.limit).map(shape);
      const last = rows.at(-1);
      // Only ids already present in this school's own (row-secured) log, so no other school's people appear.
      const actors = (
        await tx.execute<{ id: string; name: string }>(sql`
          select distinct u.id, u.display_name as name from audit_log l join users u on u.id = l.actor_user_id
          where l.at > now() - interval '180 days' order by 2 limit 300`)
      ).rows;
      return {
        rows,
        next: all.length > f.limit && last ? `${last.at}|${last.id}` : null,
        areas: [
          ...AREAS.map(({ key, label }) => ({ key, label })),
          { key: 'other', label: 'Other' },
        ],
        actors,
      };
    });
  }

  /** Everything that happened to one record: the entries about it, and for a person, marks and vouchers that name them. */
  @RequirePermission('audit:read')
  @Get('record/:type/:id')
  record(@Auth() auth: AuthContext, @Param('type') type: string, @Param('id') id: string) {
    const t = z.enum(['user', 'fee_voucher', 'exam', 'letter']).parse(type);
    const i = z.string().uuid().parse(id);
    return this.db.withTenant(tenantCtx(actorOf(auth)), async (tx) =>
      (
        await tx.execute<Raw>(sql`${SELECT}
          where (l.entity_type = ${t} and l.entity_id = ${i})
          ${
            t === 'user'
              ? sql`or (l.entity_type = 'membership' and l.entity_id in (select m.id::text from memberships m where m.user_id = ${i}))
                or l.meta->>'studentUserId' = ${i}
                or l.meta->'marks' @> jsonb_build_array(jsonb_build_object('studentUserId', ${i}::text))`
              : sql``
          }
          order by l.at desc, l.id desc limit 100`)
      ).rows.map(shape),
    );
  }
}
