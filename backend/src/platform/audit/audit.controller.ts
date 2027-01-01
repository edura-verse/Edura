import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../authz/access.js';
import { actorOf, tenantCtx } from '../authz/actor.js';
import { Db, type Tx } from '../db/db.js';
import { isoDate } from '../http/iso-date.js';
import { AREAS, type Area, areaOf, areaPrefixes, describeEntry } from './describe.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAMP =
  /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d{1,6})?(Z|[+-]\d{2}(?::?\d{2})?)?$/;

/** "<at>|<id>" as `next` returns it: a real timestamp (Postgres' text form) and a real uuid, or a 400. */
function validCursor(v: string): boolean {
  const parts = v.split('|');
  const m = parts.length === 2 ? STAMP.exec(parts[0] ?? '') : null;
  if (!m || !UUID.test(parts[1] ?? '')) return false;
  const zone = m[3] ?? 'Z';
  const tz =
    zone.length === 3
      ? `${zone}:00`
      : zone.length === 5
        ? `${zone.slice(0, 3)}:${zone.slice(3)}`
        : zone;
  // isoDate refuses "2026-02-30", which Date.parse alone would roll over.
  return isoDate.safeParse(m[1]).success && !Number.isNaN(Date.parse(`${m[1]}T${m[2]}${tz}`));
}

const q = z.object({
  action: z.string().max(60).optional(),
  entityType: z.string().max(40).optional(),
  entityId: z.string().max(80).optional(),
  actor: z.string().uuid().optional(),
  area: z
    .enum([
      'fees',
      'finance',
      'results',
      'people',
      'signin',
      'settings',
      'learning',
      'inventory' /* os-s8 */,
      'other',
    ])
    .optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  // Where the last page ended: "<at>|<id>" (what `next` returns).
  before: z.string().max(80).refine(validCursor, 'not a cursor from this log').optional(),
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
  person_name: string | null;
  subject_name: string | null;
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
    meta: {
      ...(x.entity_name && { name: x.entity_name }),
      ...(x.person_name && { person: x.person_name }),
      ...(x.subject_name && { subject: x.subject_name }),
      ...(x.meta && typeof x.meta === 'object' && !Array.isArray(x.meta) ? x.meta : {}),
    },
  }),
  entityType: x.entity_type,
  entityId: x.entity_id,
  meta: x.meta,
  requestId: x.request_id,
  campus: x.campus_id ? { id: x.campus_id, name: x.campus_name ?? '' } : null,
});

// Names are looked up when a row is read, so entries written without one (and records since
// renamed) still read well. Code constants only, never input.
const ID = 'l.entity_id::uuid';
/** A person's name, only if they belong to this school: `users` has no row security of its own. */
const PERSON_NAME = (id: string) =>
  `select u.display_name from users u where u.id = ${id} and exists (select 1 from memberships m where m.user_id = u.id and m.institution_id = l.institution_id)`;
const NAME_OF: Record<string, string> = {
  academic_session: `select name from academic_sessions where id = ${ID}`,
  assessment: `select title from assessments where id = ${ID}`,
  badge: `select name from badges where id = ${ID}`,
  book: `select title from books where id = ${ID}`,
  book_loan: `select b.title from book_loans o join books b on b.id = o.book_id where o.id = ${ID}`,
  calendar_event: `select title from calendar_events where id = ${ID}`,
  campus: `select name from campuses where id = ${ID}`,
  class: `select name from classes where id = ${ID}`,
  class_enrolment: `select u.display_name from class_enrolments e join users u on u.id = e.student_user_id where e.id = ${ID}`,
  content_node: `select title from content_nodes where id = ${ID}`,
  course: `select name from courses where id = ${ID}`,
  discussion_channel: `select title from discussion_channels where id = ${ID}`,
  game_topic: `select title from game_topics where id = ${ID}`,
  homework: `select title from homework where id = ${ID}`,
  meeting: `select title from meetings where id = ${ID}`,
  membership: `select u.display_name from memberships m join users u on u.id = m.user_id where m.id = ${ID}`,
  pathway: `select title from pathways where id = ${ID}`,
  quiz: `select a.title from quizzes z join assessments a on a.id = z.assessment_id where z.id = ${ID}`,
  quote: `select 'Q-' || number from quotes where id = ${ID}`,
  requisition: `select title from requisitions where id = ${ID}`,
  role: `select name from roles where id = ${ID}`,
  room: `select name from rooms where id = ${ID}`,
  section: `select name from sections where id = ${ID}`,
  staff_attendance: PERSON_NAME(ID),
  student: PERSON_NAME(ID),
  subject: `select name from subjects where id = ${ID}`,
  term: `select name from terms where id = ${ID}`,
  timetable_period: `select name from timetable_periods where id = ${ID}`,
  user: PERSON_NAME(ID),
};
const UUID_SQL = "'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'";
/** The person a meta key points at (a teacher, a borrower, a reviewer...), by name. */
const PERSON = `coalesce(l.meta->>'userId', l.meta->>'studentUserId', l.meta->>'teacherUserId',
  l.meta->>'borrowerUserId', l.meta->>'reviewerUserId', l.meta->>'guardian')`;
const SELECT = sql`select l.id, l.at::text, u.display_name as actor, l.actor_user_id as actor_id, l.action,
    l.entity_type, l.entity_id, l.meta, l.request_id, l.campus_id, c.name as campus_name,
    ${sql.raw(`case when l.entity_id ~* ${UUID_SQL} then case l.entity_type
      ${Object.entries(NAME_OF)
        .map(([type, query]) => `when '${type}' then (${query})`)
        .join('\n      ')}
    end end`)} as entity_name,
    (${sql.raw(PERSON_NAME(`case when ${PERSON} ~* ${UUID_SQL} then (${PERSON})::uuid end`))}) as person_name,
    ${sql.raw(`(select name from subjects where id = case when l.meta->>'subjectId' ~* ${UUID_SQL} then (l.meta->>'subjectId')::uuid end)`)} as subject_name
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

/** vouchers_created / generated write one row for the whole batch, in the same transaction as the vouchers. */
const made = (
  voucher: SQL,
): SQL => sql`(l.action in ('fees.vouchers_created', 'finance.vouchers_generated')
  and exists (select 1 from fee_vouchers v where ${voucher} and v.created_at = l.at and v.created_by = l.actor_user_id))`;

/** The extra entries that belong to a record without pointing at it directly. */
function about(type: string, id: string): SQL {
  if (type === 'user')
    return sql`
      or (l.entity_type = 'membership' and l.entity_id in (select m.id::text from memberships m where m.user_id = ${id}))
      or l.meta->>'studentUserId' = ${id}
      or l.meta->'marks' @> jsonb_build_array(jsonb_build_object('studentUserId', ${id}::text))
      or l.meta->'vouchers' @> jsonb_build_array(jsonb_build_object('studentUserId', ${id}::text))
      or (l.entity_type = 'fee_voucher' and l.entity_id in (select v.id::text from fee_vouchers v where v.student_user_id = ${id}))
      or ${made(sql`v.student_user_id = ${id}`)}`;
  if (type === 'fee_voucher')
    return sql`
      or l.meta->'vouchers' @> jsonb_build_array(jsonb_build_object('id', ${id}::text))
      or ${made(sql`v.id = ${id}`)}`;
  return sql``;
}

/**
 * Who reads what (QA round 2, issue 22). Whoever manages the organization's settings (the Super
 * Admin, an Institute Administrator) reads everything. Anyone else reads only their own campus or
 * campuses: never an organization-wide entry. Incident entries follow the incident's own privacy:
 * its reporter, its assigned reviewer and whoever manages incidents.
 */
const fullAudit = (a: AuthContext) => a.permissions.has('settings:manage');

const readable = (a: AuthContext): SQL => {
  const parts: SQL[] = [sql`true`];
  // Inside a campus the database already hides other campuses; this drops organization-wide rows.
  if (!fullAudit(a)) parts.push(sql`l.campus_id is not null`);
  if (!a.permissions.has('incidents:manage'))
    parts.push(sql`(l.entity_type is distinct from 'incident' or exists (
      select 1 from incidents i where i.id::text = l.entity_id
        and (i.reporter_user_id = ${a.userId} or i.reviewer_user_id = ${a.userId})))`);
  return sql.join(parts, sql` and `);
};

/** Read-only. The audit table has no update or delete grant, and this controller has no write route. */
@Controller('audit')
export class AuditController {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** One page, newest first, plus one extra row so the caller knows whether there is a next page. */
  private rows(tx: Tx, auth: AuthContext, f: Filters) {
    const [beforeAt, beforeId] = f.before?.split('|') ?? [];
    return tx.execute<Raw>(sql`${SELECT} where ${readable(auth)}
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
      (await this.rows(tx, auth, f)).rows.slice(0, f.limit).map(shape),
    );
  }

  /** The Audit Log page: filters, a cursor for older entries, and the choices for the filter menus. */
  @RequirePermission('audit:read')
  @Get('log')
  log(@Auth() auth: AuthContext, @Query() raw: unknown) {
    const f = q.parse(raw);
    return this.db.withTenant(tenantCtx(actorOf(auth)), async (tx) => {
      const all = (await this.rows(tx, auth, f)).rows;
      const rows = all.slice(0, f.limit).map(shape);
      const last = rows.at(-1);
      // People who changed something (signing in alone does not count, or every student would
      // fill the list), most recently active first. Only ids already in this school's own
      // (row-secured) log, so no other school's people appear.
      const actors = (
        await tx.execute<{ id: string; name: string }>(sql`
          select u.id, u.display_name as name from audit_log l join users u on u.id = l.actor_user_id
          where l.at > now() - interval '180 days' and l.action not like 'auth.%' and ${readable(auth)}
          group by u.id, u.display_name order by max(l.at) desc limit 300`)
      ).rows;
      return {
        rows,
        /** What this reader is shown, so the page can say so. */
        scope: fullAudit(auth) ? ('organization' as const) : ('campus' as const),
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
          where ((l.entity_type = ${t} and l.entity_id = ${i})
          ${about(t, i)}) and ${readable(auth)}
          order by l.at desc, l.id desc limit 100`)
      ).rows.map(shape),
    );
  }
}
