import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { currentPlan } from '../../billing/application/billing.service.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { orgRun } from '../../organizations/application/org-run.js';
import {
  nextRunAt,
  PERIODS,
  type Period,
  periodRange,
  pktToday,
  resolveRange,
} from '../domain/range.js';
import {
  type Cell,
  type ExportFormat,
  formatsOf,
  getReport,
  listReports,
  type ReportDef,
  type ReportFilters,
} from '../domain/registry.js';
import { registerAllReports } from '../register.js';
import { CONTENT_TYPE, fileName, render, type Table } from './export.js';

/** More rows than this is refused: narrow the range (also keeps one run inside the 15 s statement limit). */
export const MAX_ROWS = 20_000;
const MAX_SCHEDULES = 50;
const RUN_KEEP_DAYS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Who is asking: the actor (already narrowed to the campus they picked) and what they may do. */
export interface Viewer {
  actor: Actor;
  permissions: ReadonlySet<string>;
}
export interface Query {
  from?: string;
  to?: string;
  campusId?: string;
  classId?: string;
}
export interface ScheduleInput {
  reportKey: string;
  title?: string;
  classId?: string;
  period: Period;
  frequency: 'daily' | 'weekly' | 'monthly';
  weekday?: number;
  dayOfMonth?: number;
  hour: number;
  format: ExportFormat;
  recipients: string[];
}

const catalogRow = (d: ReportDef) => ({
  key: d.key,
  title: d.title,
  description: d.description,
  group: d.group,
  filters: d.filters,
  formats: formatsOf(d),
  columns: d.columns,
  scope: d.scope ?? 'institute',
});

@Injectable()
export class ReportsService {
  constructor(@Inject(Db) private readonly db: Db) {
    registerAllReports();
  }

  // ── Running reports ────────────────────────────────────────────────────────────────────
  private def(key: string): ReportDef {
    const d = getReport(key);
    if (!d) throw new AppError('REPORT_UNKNOWN');
    return d;
  }

  /** The caller may open the report: its permission, its plan feature, and (organization reports) Super Admin. */
  private async allowed(tx: Tx, v: Viewer, d: ReportDef): Promise<boolean> {
    if (!v.permissions.has(d.permission)) return false;
    if (d.feature && !(await currentPlan(tx, v.actor.institutionId)).features.includes(d.feature))
      return false;
    if (d.scope === 'organization') {
      const r = await tx.execute(
        sql`select 1 from organization_admins where organization_id = current_org_id() and user_id = ${v.actor.userId}`,
      );
      if (!r.rows.length) return false;
    }
    return true;
  }

  /** Every report this person may open, grouped by the hub. */
  async catalog(v: Viewer) {
    return this.db.withTenant(tenantCtx(v.actor), async (tx) => {
      const out = [];
      for (const d of listReports()) if (await this.allowed(tx, v, d)) out.push(catalogRow(d));
      return out;
    });
  }

  private filtersOf(d: ReportDef, q: Query, today: string): ReportFilters {
    const range = d.filters.includes('dateRange')
      ? resolveRange(q, today)
      : { from: today, to: today };
    if (q.classId !== undefined && !UUID.test(q.classId)) throw invalid('classId', 'not an id');
    return {
      ...range,
      campusId: d.filters.includes('campus') ? q.campusId : undefined,
      classId: d.filters.includes('class') ? q.classId : undefined,
    };
  }

  /** Runs the report inside the caller's own tenant and campus scope (row-level security narrows every query). */
  private async execute<T>(
    v: Viewer,
    d: ReportDef,
    q: Query,
    after: (
      tx: Tx,
      built: { filters: ReportFilters; rows: Cell[][]; totals?: Cell[]; today: string },
    ) => Promise<T>,
  ): Promise<T> {
    const body = async (tx: Tx, orgId?: string) => {
      if (!v.permissions.has(d.permission)) throw new AppError('AUTHZ_PERMISSION_DENIED');
      if (d.feature && !(await currentPlan(tx, v.actor.institutionId)).features.includes(d.feature))
        throw new AppError('PLAN_FEATURE_NOT_INCLUDED', { feature: d.feature });
      const today = await todayFor(tx);
      const filters = this.filtersOf(d, q, today);
      const res = await d.run({ tx, actor: v.actor, filters, today, orgId });
      if (res.rows.length > MAX_ROWS) throw new AppError('REPORT_TOO_LARGE');
      return after(tx, { filters, rows: res.rows, totals: res.totals, today });
    };
    return d.scope === 'organization'
      ? orgRun(this.db, v.actor, (tx, orgId) => body(tx, orgId))
      : this.db.withTenant(tenantCtx(v.actor), (tx) => body(tx));
  }

  /** One page of a report for the screen. */
  async view(v: Viewer, key: string, q: Query, page = 1, pageSize = 100) {
    const d = this.def(key);
    const size = Math.min(Math.max(pageSize, 1), 500);
    return this.execute(v, d, q, async (_tx, b) => ({
      ...catalogRow(d),
      applied: {
        from: b.filters.from,
        to: b.filters.to,
        campusId: b.filters.campusId ?? null,
        classId: b.filters.classId ?? null,
      },
      total: b.rows.length,
      page,
      pageSize: size,
      rows: b.rows.slice((page - 1) * size, page * size),
      totals: b.totals ?? null,
    }));
  }

  private table(
    d: ReportDef,
    b: { filters: ReportFilters; rows: Cell[][]; totals?: Cell[] },
    who: string,
    stamp: string,
  ): Table {
    const range = d.filters.includes('dateRange')
      ? [`Period: ${b.filters.from} to ${b.filters.to} (Asia/Karachi)`]
      : [];
    return {
      title: d.title,
      subtitle: [who, ...range, `Made ${stamp}`],
      columns: d.columns,
      rows: b.rows,
      totals: b.totals,
    };
  }

  /** The report as a file. Audited: exports hold people's records. */
  async download(v: Viewer, key: string, q: Query, format: ExportFormat) {
    const d = this.def(key);
    if (!formatsOf(d).includes(format))
      throw invalid('format', 'this report cannot be exported that way');
    const built = await this.execute(v, d, q, async (tx, b) => {
      const who =
        (
          await tx.execute<{ name: string }>(
            sql`select legal_name as name from institutions where id = ${v.actor.institutionId}`,
          )
        ).rows[0]?.name ?? '';
      await recordAudit(tx, {
        institutionId: v.actor.institutionId,
        actorUserId: v.actor.userId,
        action: 'report.exported',
        entityType: 'report',
        entityId: d.key,
        meta: { format, rows: b.rows.length, from: b.filters.from, to: b.filters.to },
      });
      return { b, who };
    });
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    const table = this.table(d, built.b, built.who, stamp);
    return {
      file: await render(table, format),
      name: fileName(d.title, format, built.b.today),
      contentType: CONTENT_TYPE[format],
    };
  }

  // ── Schedules ──────────────────────────────────────────────────────────────────────────
  /**
   * Staff who may receive a report: active members holding its permission through a role that covers
   * the schedule's whole scope (an organization-wide role for an organization-wide schedule; for a
   * campus schedule, an organization-wide role or one for that campus). Organization reports also
   * need a Super Admin.
   */
  private async holders(
    tx: Tx,
    d: ReportDef,
    campusId: string | null,
    ids: string[],
  ): Promise<string[]> {
    if (!ids.length) return [];
    const r = await tx.execute<{ user_id: string }>(sql`
      select distinct m.user_id from memberships m
      join membership_roles mr on mr.membership_id = m.id and mr.institution_id = m.institution_id
      join role_permissions rp on rp.role_id = mr.role_id and rp.institution_id = m.institution_id
      where m.status = 'active' and rp.permission_key = ${d.permission}
        and m.user_id = any(${sql`array[${sql.join(
          ids.map((i) => sql`${i}::uuid`),
          sql`, `,
        )}]`})
        and (mr.campus_id is null ${campusId ? sql`or mr.campus_id = ${campusId}::uuid` : sql``})
        ${d.scope === 'organization' ? sql`and exists (select 1 from organization_admins oa where oa.organization_id = current_org_id() and oa.user_id = m.user_id)` : sql``}`);
    return r.rows.map((x) => x.user_id);
  }

  async createSchedule(v: Viewer, input: ScheduleInput) {
    const d = this.def(input.reportKey);
    if (!PERIODS.includes(input.period)) throw invalid('period', 'unknown period');
    if (input.frequency === 'weekly' && !input.weekday)
      throw invalid('weekday', 'choose a weekday');
    if (input.frequency === 'monthly' && !input.dayOfMonth)
      throw invalid('dayOfMonth', 'choose a day of the month');
    if (input.classId !== undefined && (!d.filters.includes('class') || !UUID.test(input.classId)))
      throw invalid('classId', 'not valid for this report');
    const campus = 'campusId' in v.actor.campus ? v.actor.campus.campusId : null;
    return this.db.withTenant(tenantCtx(v.actor), async (tx) => {
      if (!(await this.allowed(tx, v, d))) throw new AppError('AUTHZ_PERMISSION_DENIED');
      const ids = [...new Set(input.recipients)];
      const ok = await this.holders(tx, d, campus, ids);
      if (ok.length !== ids.length) throw new AppError('REPORT_RECIPIENT_NOT_ALLOWED');
      const n =
        (await tx.execute<{ n: number }>(sql`select count(*)::int as n from report_schedules`))
          .rows[0]?.n ?? 0;
      if (n >= MAX_SCHEDULES) throw new AppError('RESOURCE_CONFLICT');
      const first = nextRunAt(
        {
          frequency: input.frequency,
          weekday: input.weekday ?? null,
          dayOfMonth: input.dayOfMonth ?? null,
          hour: input.hour,
        },
        new Date(),
      );
      const r = await tx.execute<{ id: string }>(sql`
        insert into report_schedules (institution_id, campus_id, report_key, title, filters, period, frequency, weekday, day_of_month, hour, format, recipients, next_run_at, created_by)
        values (${v.actor.institutionId}, ${campus}, ${d.key}, ${input.title?.trim() || d.title},
          ${JSON.stringify(input.classId ? { classId: input.classId } : {})}::jsonb, ${d.filters.includes('dateRange') ? input.period : 'last_30_days'}, ${input.frequency},
          ${input.weekday ?? null}, ${input.dayOfMonth ?? null}, ${input.hour}, ${input.format},
          array[${sql.join(
            ids.map((i) => sql`${i}::uuid`),
            sql`, `,
          )}], ${first.toISOString()}::timestamptz, ${v.actor.userId})
        returning id`);
      const id = r.rows[0]?.id as string;
      await recordAudit(tx, {
        institutionId: v.actor.institutionId,
        actorUserId: v.actor.userId,
        action: 'report.schedule_created',
        entityType: 'report_schedule',
        entityId: id,
        meta: { report: d.key, frequency: input.frequency, recipients: ids.length },
      });
      return { id, nextRunAt: first.toISOString() };
    });
  }

  /** The schedules this person made or receives. */
  listSchedules(v: Viewer) {
    return this.db.withTenant(
      tenantCtx(v.actor),
      async (tx) =>
        (
          await tx.execute<Record<string, unknown>>(sql`
          select s.id, s.report_key as "reportKey", s.title, s.period, s.frequency, s.weekday, s.day_of_month as "dayOfMonth",
            s.hour, s.format, s.active, s.next_run_at as "nextRunAt", s.last_run_at as "lastRunAt",
            s.created_by = ${v.actor.userId} as mine, cardinality(s.recipients) as recipients
          from report_schedules s
          where s.created_by = ${v.actor.userId} or ${v.actor.userId}::uuid = any(s.recipients)
          order by s.created_at desc`)
        ).rows,
    );
  }

  private async own(tx: Tx, v: Viewer, id: string) {
    const r = await tx.execute(
      sql`select 1 from report_schedules where id = ${id} and created_by = ${v.actor.userId}`,
    );
    if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
  }

  setActive(v: Viewer, id: string, active: boolean) {
    return this.db.withTenant(tenantCtx(v.actor), async (tx) => {
      await this.own(tx, v, id);
      // Turning it back on counts from now, so a long pause never fires a stale run at once.
      const s = (
        await tx.execute<{
          frequency: 'daily' | 'weekly' | 'monthly';
          weekday: number | null;
          day_of_month: number | null;
          hour: number;
        }>(
          sql`select frequency, weekday, day_of_month, hour from report_schedules where id = ${id}`,
        )
      ).rows[0];
      if (!s) throw new AppError('RESOURCE_NOT_FOUND');
      const next = nextRunAt(
        { frequency: s.frequency, weekday: s.weekday, dayOfMonth: s.day_of_month, hour: s.hour },
        new Date(),
      );
      await tx.execute(
        sql`update report_schedules set active = ${active}, next_run_at = ${next.toISOString()}::timestamptz where id = ${id}`,
      );
      await recordAudit(tx, {
        institutionId: v.actor.institutionId,
        actorUserId: v.actor.userId,
        action: active ? 'report.schedule_resumed' : 'report.schedule_paused',
        entityType: 'report_schedule',
        entityId: id,
      });
    });
  }

  removeSchedule(v: Viewer, id: string) {
    return this.db.withTenant(tenantCtx(v.actor), async (tx) => {
      await this.own(tx, v, id);
      await tx.execute(sql`delete from report_schedules where id = ${id}`);
      await recordAudit(tx, {
        institutionId: v.actor.institutionId,
        actorUserId: v.actor.userId,
        action: 'report.schedule_deleted',
        entityType: 'report_schedule',
        entityId: id,
      });
    });
  }

  // ── Files the schedules made ───────────────────────────────────────────────────────────
  listRuns(v: Viewer) {
    return this.db.withTenant(
      tenantCtx(v.actor),
      async (tx) =>
        (
          await tx.execute<Record<string, unknown>>(sql`
          select r.id, r.title, r.report_key as "reportKey", r.status, r.file_name as "fileName", r.size_bytes as "sizeBytes",
            r.row_count as "rows", r.error, r.created_at as "createdAt"
          from report_runs r left join report_schedules s on s.id = r.schedule_id
          where ${v.actor.userId}::uuid = any(r.recipients) or s.created_by = ${v.actor.userId}
          order by r.created_at desc limit 100`)
        ).rows,
    );
  }

  /** The file, for a recipient who still holds the report's permission (removing it cuts access at once). */
  async runFile(v: Viewer, id: string) {
    return this.db.withTenant(tenantCtx(v.actor), async (tx) => {
      const r = (
        await tx.execute<{
          report_key: string;
          file_name: string | null;
          content_type: string | null;
          content: Buffer | null;
          ok: boolean;
        }>(sql`
          select r.report_key, r.file_name, r.content_type, r.content,
            (${v.actor.userId}::uuid = any(r.recipients) or s.created_by = ${v.actor.userId}) as ok
          from report_runs r left join report_schedules s on s.id = r.schedule_id where r.id = ${id}`)
      ).rows[0];
      if (!r?.ok || !r.content || !r.file_name || !r.content_type)
        throw new AppError('RESOURCE_NOT_FOUND');
      const d = getReport(r.report_key);
      if (!d || !(await this.allowed(tx, v, d))) throw new AppError('AUTHZ_PERMISSION_DENIED');
      await recordAudit(tx, {
        institutionId: v.actor.institutionId,
        actorUserId: v.actor.userId,
        action: 'report.run_downloaded',
        entityType: 'report_run',
        entityId: id,
        meta: { report: r.report_key },
      });
      return { file: Buffer.from(r.content), name: r.file_name, contentType: r.content_type };
    });
  }

  // ── The scheduler ──────────────────────────────────────────────────────────────────────
  private running = false;

  /**
   * Every institute with a schedule due, in one pass (tests and manual runs; production runs the
   * `reports.run_due` job per institute through platform/jobs). A due schedule is moved to its next
   * time FIRST (in its own committed transaction, rows locked with SKIP LOCKED), so two workers never
   * send the same report twice; a report missed while the server was off is sent once, late, not once
   * per missed day.
   * ponytail: at most once per slot (a crash between the move and the send skips that slot); an
   * outbox row per slot would make it exactly-once.
   */
  async runDue(now: Date = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const due = (
        await this.db.global((tx) =>
          tx.execute<{ o_institution_id: string }>(sql`select * from report_schedules_due()`),
        )
      ).rows;
      let n = 0;
      for (const { o_institution_id: inst } of due) n += await this.runInstitute(inst, now);
      return n;
    } finally {
      this.running = false;
    }
  }

  /** Builds and delivers the scheduled reports of one institute that are due (the `reports.run_due` job calls this). */
  async runInstitute(inst: string, now: Date = new Date()): Promise<number> {
    type Claimed = {
      id: string;
      campus_id: string | null;
      report_key: string;
      title: string;
      filters: { classId?: string };
      period: Period;
      format: ExportFormat;
      recipients: string[];
      created_by: string;
    };
    const claimed = await this.db.withTenant(
      { tenantId: inst, campus: ALL_CAMPUSES },
      async (tx) => {
        await tx.execute(
          sql`delete from report_runs where created_at < now() - make_interval(days => ${RUN_KEEP_DAYS})`,
        );
        const rows = (
          await tx.execute<
            Claimed & {
              frequency: 'daily' | 'weekly' | 'monthly';
              weekday: number | null;
              day_of_month: number | null;
              hour: number;
            }
          >(sql`
          select id, campus_id, report_key, title, filters, period, format, recipients, created_by, frequency, weekday, day_of_month, hour
          from report_schedules where active and next_run_at <= ${now.toISOString()}::timestamptz
          order by next_run_at limit 20 for update skip locked`)
        ).rows;
        for (const s of rows) {
          const next = nextRunAt(
            {
              frequency: s.frequency,
              weekday: s.weekday,
              dayOfMonth: s.day_of_month,
              hour: s.hour,
            },
            now,
          );
          await tx.execute(
            sql`update report_schedules set next_run_at = ${next.toISOString()}::timestamptz, last_run_at = ${now.toISOString()}::timestamptz where id = ${s.id}`,
          );
        }
        return rows;
      },
    );
    for (const s of claimed) await this.deliver(inst, s, now);
    return claimed.length;
  }

  private async deliver(
    inst: string,
    s: {
      id: string;
      campus_id: string | null;
      report_key: string;
      title: string;
      filters: { classId?: string };
      period: Period;
      format: ExportFormat;
      recipients: string[];
      created_by: string;
    },
    now: Date,
  ) {
    const scope = s.campus_id ? { campusId: s.campus_id } : ALL_CAMPUSES;
    const actor: Actor = { institutionId: inst, userId: s.created_by, campus: scope };
    let outcome:
      | { file: Buffer; name: string; rows: number; recipients: string[] }
      | { error: string };
    try {
      outcome = await this.db.withTenant(tenantCtx(actor), async (tx) => {
        const d = this.def(s.report_key);
        // Everything is checked again as of now: the creator, the plan and each recipient.
        const [creator] = await this.holders(tx, d, s.campus_id, [s.created_by]);
        if (!creator) throw new AppError('AUTHZ_PERMISSION_DENIED');
        const features = d.feature
          ? (await currentPlan(tx, inst)).features.includes(d.feature)
          : true;
        if (!features) throw new AppError('PLAN_FEATURE_NOT_INCLUDED');
        const to = (await todayFor(tx)) as string;
        const range = periodRange(s.period, to);
        const recipients = await this.holders(tx, d, s.campus_id, s.recipients);
        if (!recipients.length) throw new AppError('REPORT_RECIPIENT_NOT_ALLOWED');
        const v: Viewer = { actor, permissions: new Set([d.permission]) };
        const q: Query = { ...range, classId: s.filters.classId };
        // `execute` opens its own transaction; this one only did the checks.
        const built = await this.execute(v, d, q, async (_t, b) => b);
        const who =
          (
            await tx.execute<{ name: string }>(
              sql`select legal_name as name from institutions where id = ${inst}`,
            )
          ).rows[0]?.name ?? '';
        const table = this.table(d, built, who, `${pktToday(now)} (scheduled)`);
        return {
          file: await render(table, s.format),
          name: fileName(s.title, s.format, pktToday(now)),
          rows: built.rows.length,
          recipients,
        };
      });
    } catch (e) {
      outcome = { error: e instanceof AppError ? e.code : 'INTERNAL_ERROR' };
    }
    await this.db.withTenant(tenantCtx(actor), async (tx) => {
      const ok = !('error' in outcome);
      const recipients = 'recipients' in outcome ? outcome.recipients : [s.created_by];
      const run = (
        await tx.execute<{ id: string }>(
          ok
            ? sql`insert into report_runs (institution_id, campus_id, schedule_id, report_key, title, status, file_name, content_type, content, size_bytes, row_count, recipients)
                  values (${inst}, ${s.campus_id}, ${s.id}, ${s.report_key}, ${s.title}, 'done', ${(outcome as { name: string }).name}, ${CONTENT_TYPE[s.format]},
                    ${(outcome as { file: Buffer }).file}, ${(outcome as { file: Buffer }).file.length}, ${(outcome as { rows: number }).rows}, array[${sql.join(
                      recipients.map((i) => sql`${i}::uuid`),
                      sql`, `,
                    )}])
                  returning id`
            : sql`insert into report_runs (institution_id, campus_id, schedule_id, report_key, title, status, error, recipients)
                  values (${inst}, ${s.campus_id}, ${s.id}, ${s.report_key}, ${s.title}, 'failed', ${(outcome as { error: string }).error},
                    array[${s.created_by}::uuid])
                  returning id`,
        )
      ).rows[0]?.id;
      if (!ok) await tx.execute(sql`update report_schedules set active = false where id = ${s.id}`);
      const campusId =
        s.campus_id ??
        (
          await tx.execute<{ id: string }>(
            sql`select id from campuses where status = 'active' order by created_at limit 1`,
          )
        ).rows[0]?.id;
      await notifyUsers(tx, inst, recipients, {
        kind: 'report',
        title: ok ? `Report ready: ${s.title}` : `Report not sent: ${s.title}`,
        body: ok
          ? 'Your scheduled report is ready. Open Reports, Scheduled Reports to download it.'
          : `The schedule was paused (${(outcome as { error: string }).error}). Open Reports, Scheduled Reports to check it.`,
        link: '/reports/scheduled',
        campusId: campusId ?? undefined,
      });
      await recordAudit(tx, {
        institutionId: inst,
        actorUserId: s.created_by,
        action: ok ? 'report.scheduled_run' : 'report.scheduled_run_failed',
        entityType: 'report_run',
        entityId: run,
        meta: { report: s.report_key },
      });
    });
    // ponytail: in-app only. The school app has no live email yet (no sender domain); when it has, send a
    // "report ready" email to `recipients` here (no attachment: the file stays behind the sign-in).
  }
}
