import { Inject, Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { SecretBox } from '../../../platform/crypto/secretbox.js';
import { Db } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { percentBps } from '../domain/rules.js';
import { ensureDesk, liveStages } from './desk.js';
import { EnquiryCrypto, type EnquiryRow, SELECT_ENQUIRY, shapeEnquiry } from './enquiry-core.js';

const bps = (n: number, d: number) => (d > 0 ? Math.round((n * 10_000) / d) : 0);
const TZ = sql`coalesce((select timezone from institution_settings limit 1), 'Asia/Karachi')`;

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The Admissions dashboard, the pipeline board, the follow-up calendar and the application review queue. */
@Injectable()
export class AdmissionReportsService extends TenantService {
  private readonly crypto: EnquiryCrypto;
  constructor(@Inject(Db) db: Db, @Inject(SecretBox) box: SecretBox) {
    super(db);
    this.crypto = new EnquiryCrypto(box);
  }

  dashboard(a: Actor, f: { from?: string; to?: string; campusId?: string }) {
    return this.tenant(a, async (tx) => {
      await ensureDesk(tx, a.institutionId);
      const today = await todayFor(tx);
      const to = f.to ?? today;
      const from = f.from ?? addDays(to, -89);
      const w: SQL[] = [
        sql`e.merged_into is null`,
        sql`(e.created_at at time zone ${TZ})::date between ${from}::date and ${to}::date`,
      ];
      if (f.campusId) w.push(sql`e.campus_id = ${f.campusId}`);
      const where = sql.join(w, sql` and `);
      const base = sql`from enquiries e join admission_stages s on s.institution_id = e.institution_id and s.id = e.stage_id`;

      const [t] = (
        await tx.execute<{
          total: number;
          enrolled: number;
          open: number;
          approved: number;
          lost: number;
        }>(sql`
          select count(*)::int as total,
            count(*) filter (where s.kind = 'enrolled')::int as enrolled,
            count(*) filter (where s.kind = 'open')::int as open,
            count(*) filter (where s.kind = 'approved')::int as approved,
            count(*) filter (where s.kind in ('rejected', 'withdrawn'))::int as lost
          ${base} where ${where}`)
      ).rows;
      const campusOnly = f.campusId ? sql`and e.campus_id = ${f.campusId}` : sql``;
      const [w2] = (
        await tx.execute<{ overdue: number; due_today: number }>(sql`
          select count(*) filter (where e.next_follow_up_on < ${today}::date)::int as overdue,
            count(*) filter (where e.next_follow_up_on = ${today}::date)::int as due_today
          ${base} where e.merged_into is null and s.kind = 'open' ${campusOnly}`)
      ).rows;
      const bySource = (
        await tx.execute<{ source: string; total: number; enrolled: number }>(sql`
          select e.source, count(*)::int as total, count(*) filter (where s.kind = 'enrolled')::int as enrolled
          ${base} where ${where} group by e.source order by total desc, e.source`)
      ).rows.map((r) => ({ ...r, conversionBps: bps(r.enrolled, r.total) }));
      const byCampus = (
        await tx.execute<{ campus_id: string; name: string; total: number; enrolled: number }>(sql`
          select e.campus_id, c.name, count(*)::int as total, count(*) filter (where s.kind = 'enrolled')::int as enrolled
          ${base} join campuses c on c.institution_id = e.institution_id and c.id = e.campus_id
          where ${where} group by e.campus_id, c.name order by total desc, c.name`)
      ).rows.map((r) => ({
        campusId: r.campus_id,
        name: r.name,
        total: r.total,
        enrolled: r.enrolled,
        conversionBps: bps(r.enrolled, r.total),
      }));
      const byStage = (
        await tx.execute<{ id: string; name: string; kind: string; n: number }>(sql`
          select s.id, s.name, s.kind, count(e.id)::int as n
          from admission_stages s
          left join enquiries e on e.institution_id = s.institution_id and e.stage_id = s.id and ${where}
          where s.archived_at is null group by s.id, s.name, s.kind, s.position order by s.position`)
      ).rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, count: r.n }));
      const officers = (
        await tx.execute<{
          user_id: string | null;
          name: string | null;
          owned: number;
          enrolled: number;
          overdue: number;
        }>(sql`
          select e.owner_user_id as user_id, u.display_name as name, count(*)::int as owned,
            count(*) filter (where s.kind = 'enrolled')::int as enrolled,
            count(*) filter (where s.kind = 'open' and e.next_follow_up_on < ${today}::date)::int as overdue
          ${base} left join users u on u.id = e.owner_user_id
          where ${where} group by e.owner_user_id, u.display_name order by owned desc, name`)
      ).rows.map((r) => ({
        userId: r.user_id,
        name: r.name ?? 'Unassigned',
        owned: r.owned,
        enrolled: r.enrolled,
        overdue: r.overdue,
        conversionBps: bps(r.enrolled, r.owned),
      }));
      const trend = (
        await tx.execute<{ month: string; enquiries: number; enrolled: number }>(sql`
          with months as (
            select to_char(d, 'YYYY-MM') as month from generate_series(
              date_trunc('month', ${to}::date::timestamp) - interval '11 months', date_trunc('month', ${to}::date::timestamp), interval '1 month') d)
          select m.month,
            (select count(*)::int from enquiries e where e.merged_into is null ${campusOnly}
               and to_char(e.created_at at time zone ${TZ}, 'YYYY-MM') = m.month) as enquiries,
            (select count(*)::int from enquiries e where e.merged_into is null and e.enrolled_at is not null ${campusOnly}
               and to_char(e.enrolled_at at time zone ${TZ}, 'YYYY-MM') = m.month) as enrolled
          from months m order by m.month`)
      ).rows;
      return {
        from,
        to,
        today,
        totals: {
          enquiries: t?.total ?? 0,
          open: t?.open ?? 0,
          approved: t?.approved ?? 0,
          enrolled: t?.enrolled ?? 0,
          lost: t?.lost ?? 0,
          conversionBps: bps(t?.enrolled ?? 0, t?.total ?? 0),
          overdueFollowUps: w2?.overdue ?? 0,
          dueToday: w2?.due_today ?? 0,
        },
        bySource,
        byCampus,
        byStage,
        officers,
        trend,
      };
    });
  }

  /** One column per stage: its true count and the most recent cards (30 each). */
  pipeline(a: Actor, f: { owner?: string; q?: string }) {
    return this.tenant(a, async (tx) => {
      await ensureDesk(tx, a.institutionId);
      const today = await todayFor(tx);
      const stages = await liveStages(tx);
      const w: SQL[] = [sql`e.merged_into is null`];
      if (f.owner === 'me') w.push(sql`e.owner_user_id = ${a.userId}`);
      else if (f.owner === 'none') w.push(sql`e.owner_user_id is null`);
      else if (f.owner) w.push(sql`e.owner_user_id = ${f.owner}`);
      const q = f.q?.trim();
      if (q) {
        const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
        w.push(sql`(e.child_name ilike ${like} or e.guardian_name ilike ${like})`);
      }
      const where = sql.join(w, sql` and `);
      const counts = new Map(
        (
          await tx.execute<{ stage_id: string; n: number }>(
            sql`select e.stage_id, count(*)::int as n from enquiries e where ${where} group by e.stage_id`,
          )
        ).rows.map((r) => [r.stage_id, r.n]),
      );
      const cards = await tx.execute<EnquiryRow & { rn: number }>(sql`
        select * from (
          select r.*, row_number() over (partition by r.stage_id order by r.updated_at desc) as rn
          from (${SELECT_ENQUIRY(today)} where ${where}) r
        ) x where x.rn <= 30 order by x.rn`);
      return {
        stages: stages.map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.kind,
          total: counts.get(s.id) ?? 0,
          cards: cards.rows
            .filter((c) => c.stage_id === s.id)
            .map((c) => shapeEnquiry(this.crypto, a.institutionId, c)),
        })),
      };
    });
  }

  /** Follow-ups in a date range (default: this week). Days with their counts, plus the cards. */
  followUps(a: Actor, f: { from?: string; to?: string; owner?: string }) {
    return this.tenant(a, async (tx) => {
      await ensureDesk(tx, a.institutionId);
      const today = await todayFor(tx);
      const from = f.from ?? today;
      const to = f.to ?? addDays(from, 6);
      const w: SQL[] = [
        sql`e.merged_into is null`,
        sql`s.kind = 'open'`,
        sql`e.next_follow_up_on between ${from}::date and ${to}::date`,
      ];
      if (f.owner === 'me') w.push(sql`e.owner_user_id = ${a.userId}`);
      else if (f.owner) w.push(sql`e.owner_user_id = ${f.owner}`);
      const rows = await tx.execute<EnquiryRow>(sql`${SELECT_ENQUIRY(today)}
        where ${sql.join(w, sql` and `)} order by e.next_follow_up_on, e.child_name limit 500`);
      const shaped = rows.rows.map((r) => shapeEnquiry(this.crypto, a.institutionId, r));
      const days = new Map<string, number>();
      for (const r of shaped)
        if (r.nextFollowUpOn) days.set(r.nextFollowUpOn, (days.get(r.nextFollowUpOn) ?? 0) + 1);
      return {
        from,
        to,
        today,
        days: [...days].map(([date, count]) => ({ date, count })),
        rows: shaped,
      };
    });
  }

  /** Application review: open enquiries with an assessment result in, or a decision waiting for approval. */
  review(a: Actor) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const rows = await tx.execute<
        EnquiryRow & {
          last_result: string;
          last_scores: { score: number; outOf: number; subject: string }[];
          last_held_on: string;
        }
      >(sql`
        select r.*, la.result as last_result, la.scores as last_scores, la.held_on::text as last_held_on
        from (${SELECT_ENQUIRY(today)} where e.merged_into is null) r
        left join lateral (
          select result, scores, held_on from admission_assessments x
          where x.enquiry_id = r.id order by held_on desc, created_at desc limit 1) la on true
        where r.stage_kind = 'open'
          and ((la.result is not null and la.result <> 'pending') or r.proposed_decision is not null)
        order by r.updated_at desc limit 200`);
      return rows.rows.map((r) => ({
        ...shapeEnquiry(this.crypto, a.institutionId, r),
        assessmentResult: r.last_result,
        assessmentPercentBps: percentBps(r.last_scores ?? []),
        assessmentOn: r.last_held_on,
      }));
    });
  }
}
