import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { MAX_RATING, percentToBps, weightedScoreBps } from '../domain/appraisal-score.js';
import { notifyStaff, staffIds } from './scope.js';

export interface CycleInput {
  name: string;
  periodStart: string;
  periodEnd: string;
  criteria: { name: string; description?: string; weightPercent: number }[];
}

export interface RatingInput {
  criterionId: string;
  rating: number;
  comment?: string;
  evidenceUrl?: string;
}

type Party = 'self' | 'reviewer';

/** Criteria as basis points; the percentages must be real (two decimals) and add up to 100%. */
function toCriteria(input: CycleInput['criteria']) {
  const out = input.map((c, i) => {
    const bps = percentToBps(c.weightPercent);
    if (bps === null)
      throw invalid(`criteria.${i}.weightPercent`, 'a percentage with at most two decimals');
    return { name: c.name, description: c.description ?? null, weightBps: bps, position: i };
  });
  if (out.reduce((n, c) => n + c.weightBps, 0) !== 10_000) throw new AppError('APPRAISAL_WEIGHTS');
  return out;
}

@Injectable()
export class AppraisalsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  // ── Cycles (HR) ──────────────────────────────────────────────────────────

  createCycle(a: Actor, input: CycleInput) {
    return this.tenant(a, async (tx) => {
      if (input.periodEnd < input.periodStart)
        throw invalid('periodEnd', 'the period ends before it starts');
      const criteria = toCriteria(input.criteria);
      const [c] = (
        await tx.execute<{ id: string }>(sql`
          insert into appraisal_cycles (institution_id, name, period_start, period_end, created_by)
          values (${a.institutionId}, ${input.name}, ${input.periodStart}::date, ${input.periodEnd}::date, ${a.userId})
          returning id`)
      ).rows;
      const id = (c as { id: string }).id;
      await this.insertCriteria(tx, a, id, criteria);
      await this.audit(tx, a, 'appraisal.cycle_created', 'appraisal_cycle', id, {
        name: input.name,
      });
      return { id };
    });
  }

  private async insertCriteria(
    tx: Tx,
    a: Actor,
    cycleId: string,
    criteria: ReturnType<typeof toCriteria>,
  ) {
    for (const c of criteria)
      await tx.execute(sql`
        insert into appraisal_criteria (institution_id, cycle_id, name, description, weight_bps, position)
        values (${a.institutionId}, ${cycleId}, ${c.name}, ${c.description}, ${c.weightBps}, ${c.position})`);
  }

  /** Only a draft cycle changes; once it opens its criteria are frozen (the database enforces it too). */
  updateCycle(a: Actor, id: string, input: CycleInput) {
    return this.tenant(a, async (tx) => {
      await this.lockCycle(tx, id, 'draft');
      if (input.periodEnd < input.periodStart)
        throw invalid('periodEnd', 'the period ends before it starts');
      const criteria = toCriteria(input.criteria);
      await tx.execute(sql`
        update appraisal_cycles set name = ${input.name}, period_start = ${input.periodStart}::date,
          period_end = ${input.periodEnd}::date where id = ${id}`);
      await tx.execute(sql`delete from appraisal_criteria where cycle_id = ${id}`);
      await this.insertCriteria(tx, a, id, criteria);
      await this.audit(tx, a, 'appraisal.cycle_updated', 'appraisal_cycle', id, {
        name: input.name,
      });
    });
  }

  deleteCycle(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      await this.lockCycle(tx, id, 'draft');
      await tx.execute(sql`delete from appraisal_criteria where cycle_id = ${id}`);
      await tx.execute(sql`delete from appraisal_cycles where id = ${id}`);
      await this.audit(tx, a, 'appraisal.cycle_deleted', 'appraisal_cycle', id);
    });
  }

  private async lockCycle(tx: Tx, id: string, expect: 'draft' | 'open') {
    const [c] = (
      await tx.execute<{ status: string; name: string }>(
        sql`select status, name from appraisal_cycles where id = ${id} for update`,
      )
    ).rows;
    if (!c) throw new AppError('RESOURCE_NOT_FOUND');
    if (c.status !== expect) throw new AppError('APPRAISAL_CYCLE_STATE', { status: c.status });
    return c;
  }

  cycles(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          name: string;
          period_start: string;
          period_end: string;
          status: string;
          total: number;
          completed: number;
        }>(sql`
          select c.id, c.name, c.period_start::text, c.period_end::text, c.status,
            (select count(*)::int from appraisals p where p.cycle_id = c.id) as total,
            (select count(*)::int from appraisals p where p.cycle_id = c.id and p.status = 'completed') as completed
          from appraisal_cycles c order by c.period_start desc, c.created_at desc`)
      ).rows.map((x) => ({
        id: x.id,
        name: x.name,
        periodStart: x.period_start,
        periodEnd: x.period_end,
        status: x.status,
        total: x.total,
        completed: x.completed,
      })),
    );
  }

  cycle(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const [c] = (
        await tx.execute<{
          id: string;
          name: string;
          period_start: string;
          period_end: string;
          status: string;
        }>(
          sql`select id, name, period_start::text, period_end::text, status from appraisal_cycles where id = ${id}`,
        )
      ).rows;
      if (!c) throw new AppError('RESOURCE_NOT_FOUND');
      const criteria = await this.criteriaIn(tx, id);
      const rows = (
        await tx.execute<{
          id: string;
          staff_user_id: string;
          name: string;
          reviewer_user_id: string | null;
          reviewer: string | null;
          status: string;
          final_score_bps: number | null;
        }>(sql`
          select p.id, p.staff_user_id, u.display_name as name, p.reviewer_user_id, r.display_name as reviewer, p.status, p.final_score_bps
          from appraisals p join users u on u.id = p.staff_user_id left join users r on r.id = p.reviewer_user_id
          where p.cycle_id = ${id} order by u.display_name, p.id`)
      ).rows;
      return {
        id: c.id,
        name: c.name,
        periodStart: c.period_start,
        periodEnd: c.period_end,
        status: c.status,
        criteria,
        appraisals: rows.map((x) => ({
          id: x.id,
          staffUserId: x.staff_user_id,
          name: x.name,
          reviewerUserId: x.reviewer_user_id,
          reviewer: x.reviewer,
          status: x.status,
          scoreBps: x.final_score_bps,
        })),
      };
    });
  }

  private async criteriaIn(tx: Tx, cycleId: string) {
    return (
      await tx.execute<{
        id: string;
        name: string;
        description: string | null;
        weight_bps: number;
      }>(
        sql`select id, name, description, weight_bps from appraisal_criteria where cycle_id = ${cycleId} order by position, id`,
      )
    ).rows.map((x) => ({
      id: x.id,
      name: x.name,
      description: x.description,
      weightBps: x.weight_bps,
    }));
  }

  /**
   * Opens a draft cycle: every chosen staff member (default: everyone on staff) gets an appraisal
   * to fill in. The reviewer is the person's reporting manager, else `defaultReviewerUserId`; HR can
   * assign the rest by hand. Nobody reviews themselves.
   */
  openCycle(
    a: Actor,
    id: string,
    input: { staffUserIds?: string[]; defaultReviewerUserId?: string },
  ) {
    return this.tenant(a, async (tx) => {
      const c = await this.lockCycle(tx, id, 'draft');
      const criteria = await this.criteriaIn(tx, id);
      if (criteria.reduce((n, x) => n + x.weightBps, 0) !== 10_000)
        throw new AppError('APPRAISAL_WEIGHTS');
      const all = await staffIds(tx);
      const staff = input.staffUserIds?.length ? input.staffUserIds : all;
      const known = new Set(all);
      if (staff.some((u) => !known.has(u)))
        throw invalid('staffUserIds', 'every person must be current staff');
      if (input.defaultReviewerUserId && !known.has(input.defaultReviewerUserId))
        throw invalid('defaultReviewerUserId', 'choose a current staff member');
      await tx.execute(sql`update appraisal_cycles set status = 'open' where id = ${id}`);
      await tx.execute(sql`
        insert into appraisals (institution_id, cycle_id, staff_user_id, reviewer_user_id)
        select ${a.institutionId}, ${id}, s.u,
          case when coalesce(e.reporting_manager_user_id, ${input.defaultReviewerUserId ?? null}::uuid) = s.u then null
               else coalesce(e.reporting_manager_user_id, ${input.defaultReviewerUserId ?? null}::uuid) end
        from unnest(array[${inList(staff)}]::uuid[]) as s(u)
        left join hr_employment e on e.user_id = s.u
        on conflict (cycle_id, staff_user_id) do nothing`);
      await notifyStaff(tx, a, staff, {
        kind: 'appraisal',
        title: 'Appraisal open',
        body: `${c.name}: please complete your self-assessment.`,
        link: '/appraisals',
      });
      await this.audit(tx, a, 'appraisal.cycle_opened', 'appraisal_cycle', id, {
        name: c.name,
        people: staff.length,
      });
      return { people: staff.length };
    });
  }

  assignReviewer(a: Actor, appraisalId: string, reviewerUserId: string) {
    return this.tenant(a, async (tx) => {
      const p = await this.lockAppraisal(tx, appraisalId);
      if (p.locked) throw new AppError('APPRAISAL_LOCKED');
      if (p.staff_user_id === reviewerUserId)
        throw invalid('reviewerUserId', 'a person cannot review their own appraisal');
      if (!(await staffIds(tx)).includes(reviewerUserId))
        throw invalid('reviewerUserId', 'choose a current staff member');
      await tx.execute(
        sql`update appraisals set reviewer_user_id = ${reviewerUserId} where id = ${appraisalId}`,
      );
      await this.audit(tx, a, 'appraisal.reviewer_assigned', 'appraisal', appraisalId, {
        userId: p.staff_user_id,
        reviewerUserId,
      });
    });
  }

  /** Closes the cycle and locks every appraisal in it. Unfinished ones stay unfinished, on record. */
  closeCycle(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const c = await this.lockCycle(tx, id, 'open');
      await tx.execute(sql`update appraisals set locked_at = now() where cycle_id = ${id}`);
      await tx.execute(
        sql`update appraisal_cycles set status = 'closed', closed_at = now() where id = ${id}`,
      );
      await this.audit(tx, a, 'appraisal.cycle_closed', 'appraisal_cycle', id, { name: c.name });
    });
  }

  // ── One appraisal ────────────────────────────────────────────────────────

  private async lockAppraisal(tx: Tx, id: string) {
    const [p] = (
      await tx.execute<{
        id: string;
        cycle_id: string;
        staff_user_id: string;
        reviewer_user_id: string | null;
        status: string;
        locked: boolean;
        cycle_status: string;
        cycle_name: string;
      }>(sql`
        select p.id, p.cycle_id, p.staff_user_id, p.reviewer_user_id, p.status, p.locked_at is not null as locked,
          c.status as cycle_status, c.name as cycle_name
        from appraisals p join appraisal_cycles c on c.id = p.cycle_id
        where p.id = ${id} for update of p`)
    ).rows;
    if (!p) throw new AppError('RESOURCE_NOT_FOUND');
    return p;
  }

  /** Everything one appraisal shows. `viewer` decides what is hidden (a person never sees the reviewer's side before it is done). */
  private async detailIn(tx: Tx, id: string, viewer: 'staff' | 'reviewer') {
    const [p] = (
      await tx.execute<{
        id: string;
        cycle_id: string;
        cycle_name: string;
        period_start: string;
        period_end: string;
        cycle_status: string;
        staff_user_id: string;
        name: string;
        reviewer_user_id: string | null;
        reviewer: string | null;
        status: string;
        self_comment: string | null;
        reviewer_comment: string | null;
        final_score_bps: number | null;
        locked: boolean;
      }>(sql`
        select p.id, p.cycle_id, c.name as cycle_name, c.period_start::text, c.period_end::text, c.status as cycle_status,
          p.staff_user_id, u.display_name as name, p.reviewer_user_id, r.display_name as reviewer, p.status,
          p.self_comment, p.reviewer_comment, p.final_score_bps, p.locked_at is not null as locked
        from appraisals p join appraisal_cycles c on c.id = p.cycle_id join users u on u.id = p.staff_user_id
        left join users r on r.id = p.reviewer_user_id where p.id = ${id}`)
    ).rows;
    if (!p) throw new AppError('RESOURCE_NOT_FOUND');
    const showReviewer = viewer === 'reviewer' || p.status === 'completed';
    const ratings = (
      await tx.execute<{
        criterion_id: string;
        party: Party;
        rating: number;
        comment: string | null;
        evidence_url: string | null;
      }>(
        sql`select criterion_id, party, rating, comment, evidence_url from appraisal_ratings where appraisal_id = ${id}`,
      )
    ).rows.filter((r) => r.party === 'self' || showReviewer);
    const criteria = await this.criteriaIn(tx, p.cycle_id);
    const pick = (cid: string, party: Party) => {
      const r = ratings.find((x) => x.criterion_id === cid && x.party === party);
      return r ? { rating: r.rating, comment: r.comment, evidenceUrl: r.evidence_url } : null;
    };
    return {
      id: p.id,
      cycle: {
        id: p.cycle_id,
        name: p.cycle_name,
        periodStart: p.period_start,
        periodEnd: p.period_end,
        status: p.cycle_status,
      },
      staffUserId: p.staff_user_id,
      name: p.name,
      reviewerUserId: p.reviewer_user_id,
      reviewer: p.reviewer,
      status: p.status,
      locked: p.locked,
      selfComment: p.self_comment,
      reviewerComment: showReviewer ? p.reviewer_comment : null,
      scoreBps: showReviewer ? p.final_score_bps : null,
      maxRating: MAX_RATING,
      criteria: criteria.map((c) => ({
        ...c,
        self: pick(c.id, 'self'),
        reviewer: showReviewer ? pick(c.id, 'reviewer') : null,
      })),
    };
  }

  /** A person's own appraisals, newest cycle first (cycles still in draft are not shown). */
  mine(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          cycle_name: string;
          period_start: string;
          period_end: string;
          status: string;
          cycle_status: string;
          final_score_bps: number | null;
        }>(sql`
          select p.id, c.name as cycle_name, c.period_start::text, c.period_end::text, p.status, c.status as cycle_status,
            case when p.status = 'completed' then p.final_score_bps end as final_score_bps
          from appraisals p join appraisal_cycles c on c.id = p.cycle_id
          where p.staff_user_id = ${a.userId} and c.status <> 'draft' order by c.period_start desc`)
      ).rows.map((x) => ({
        id: x.id,
        cycleName: x.cycle_name,
        periodStart: x.period_start,
        periodEnd: x.period_end,
        status: x.status,
        cycleStatus: x.cycle_status,
        scoreBps: x.final_score_bps,
      })),
    );
  }

  myDetail(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const d = await this.detailIn(tx, id, 'staff');
      if (d.staffUserId !== a.userId) throw new AppError('RESOURCE_NOT_FOUND');
      return d;
    });
  }

  /** The person fills in (and finally submits) their own side. Allowed only while the cycle is open and the appraisal is theirs. */
  saveSelf(
    a: Actor,
    id: string,
    input: { ratings: RatingInput[]; comment?: string; submit: boolean },
  ) {
    return this.tenant(a, async (tx) => {
      const p = await this.lockAppraisal(tx, id);
      if (p.staff_user_id !== a.userId) throw new AppError('RESOURCE_NOT_FOUND');
      if (p.locked) throw new AppError('APPRAISAL_LOCKED');
      if (p.cycle_status !== 'open' || p.status !== 'self_pending')
        throw new AppError('APPRAISAL_CYCLE_STATE', { status: p.status });
      const criteria = await this.criteriaIn(tx, p.cycle_id);
      await this.writeRatings(tx, a, id, 'self', criteria, input.ratings);
      await tx.execute(
        sql`update appraisals set self_comment = ${input.comment ?? null} where id = ${id}`,
      );
      if (input.submit) {
        await this.assertComplete(tx, id, 'self', criteria);
        await tx.execute(
          sql`update appraisals set status = 'review_pending', self_submitted_at = now() where id = ${id}`,
        );
        if (p.reviewer_user_id)
          await notifyStaff(tx, a, [p.reviewer_user_id], {
            kind: 'appraisal',
            title: 'Appraisal to review',
            body: `A self-assessment for ${p.cycle_name} is ready for your review.`,
            link: '/hr/appraisals/review',
          });
        await this.audit(tx, a, 'appraisal.self_submitted', 'appraisal', id, { userId: a.userId });
      }
      return this.detailIn(tx, id, 'staff');
    });
  }

  private async writeRatings(
    tx: Tx,
    a: Actor,
    appraisalId: string,
    party: Party,
    criteria: { id: string }[],
    ratings: RatingInput[],
  ) {
    const valid = new Set(criteria.map((c) => c.id));
    for (const r of ratings) {
      if (!valid.has(r.criterionId))
        throw invalid('ratings', 'a rating names a criterion of another cycle');
      await tx.execute(sql`
        insert into appraisal_ratings (institution_id, appraisal_id, criterion_id, party, rating, comment, evidence_url)
        values (${a.institutionId}, ${appraisalId}, ${r.criterionId}, ${party}, ${r.rating}, ${r.comment ?? null}, ${r.evidenceUrl ?? null})
        on conflict (appraisal_id, criterion_id, party) do update
          set rating = excluded.rating, comment = excluded.comment, evidence_url = excluded.evidence_url`);
    }
  }

  private async assertComplete(
    tx: Tx,
    appraisalId: string,
    party: Party,
    criteria: { id: string }[],
  ) {
    const [n] = (
      await tx.execute<{ n: number }>(
        sql`select count(*)::int as n from appraisal_ratings where appraisal_id = ${appraisalId} and party = ${party}`,
      )
    ).rows;
    if ((n?.n ?? 0) !== criteria.length) throw new AppError('APPRAISAL_INCOMPLETE');
  }

  // ── Review (the person's supervisor, or HR) ──────────────────────────────

  /** Appraisals waiting for their review (HR sees everyone's). */
  reviewQueue(a: Actor, all: boolean) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          name: string;
          cycle_name: string;
          status: string;
        }>(sql`
          select p.id, u.display_name as name, c.name as cycle_name, p.status
          from appraisals p join appraisal_cycles c on c.id = p.cycle_id and c.status = 'open'
          join users u on u.id = p.staff_user_id
          where p.status in ('self_pending', 'review_pending') ${all ? sql`` : sql`and p.reviewer_user_id = ${a.userId}`}
          order by (p.status = 'review_pending') desc, u.display_name`)
      ).rows.map((x) => ({ id: x.id, name: x.name, cycleName: x.cycle_name, status: x.status })),
    );
  }

  reviewDetail(a: Actor, id: string, manager: boolean) {
    return this.tenant(a, async (tx) => {
      const d = await this.detailIn(tx, id, 'reviewer');
      if (!manager && d.reviewerUserId !== a.userId) throw new AppError('RESOURCE_NOT_FOUND');
      return d;
    });
  }

  saveReview(
    a: Actor,
    id: string,
    manager: boolean,
    input: { ratings: RatingInput[]; comment?: string; complete: boolean },
  ) {
    return this.tenant(a, async (tx) => {
      const p = await this.lockAppraisal(tx, id);
      if (!manager && p.reviewer_user_id !== a.userId) throw new AppError('RESOURCE_NOT_FOUND');
      if (p.staff_user_id === a.userId) throw new AppError('AUTHZ_PERMISSION_DENIED');
      if (p.locked) throw new AppError('APPRAISAL_LOCKED');
      if (p.cycle_status !== 'open' || p.status !== 'review_pending')
        throw new AppError('APPRAISAL_CYCLE_STATE', { status: p.status });
      const criteria = await this.criteriaIn(tx, p.cycle_id);
      await this.writeRatings(tx, a, id, 'reviewer', criteria, input.ratings);
      await tx.execute(
        sql`update appraisals set reviewer_comment = ${input.comment ?? null} where id = ${id}`,
      );
      if (input.complete) {
        await this.assertComplete(tx, id, 'reviewer', criteria);
        const rated = new Map(
          (
            await tx.execute<{ criterion_id: string; rating: number }>(
              sql`select criterion_id, rating from appraisal_ratings where appraisal_id = ${id} and party = 'reviewer'`,
            )
          ).rows.map((r) => [r.criterion_id, r.rating]),
        );
        const score = weightedScoreBps(criteria, rated);
        await tx.execute(sql`
          update appraisals set status = 'completed', reviewed_at = now(), final_score_bps = ${score},
            reviewer_user_id = coalesce(reviewer_user_id, ${a.userId})
          where id = ${id}`);
        await notifyStaff(tx, a, [p.staff_user_id], {
          kind: 'appraisal',
          title: 'Appraisal complete',
          body: `Your ${p.cycle_name} appraisal has been reviewed.`,
          link: '/appraisals',
        });
        await this.audit(tx, a, 'appraisal.completed', 'appraisal', id, {
          userId: p.staff_user_id,
          scoreBps: score,
        });
      }
      return this.detailIn(tx, id, 'reviewer');
    });
  }

  /** One person's appraisal history, for HR. */
  historyFor(a: Actor, userId: string) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          cycle_name: string;
          period_start: string;
          status: string;
          cycle_status: string;
          reviewer: string | null;
          final_score_bps: number | null;
        }>(sql`
          select p.id, c.name as cycle_name, c.period_start::text, p.status, c.status as cycle_status,
            r.display_name as reviewer, p.final_score_bps
          from appraisals p join appraisal_cycles c on c.id = p.cycle_id left join users r on r.id = p.reviewer_user_id
          where p.staff_user_id = ${userId} and c.status <> 'draft' order by c.period_start desc`)
      ).rows.map((x) => ({
        id: x.id,
        cycleName: x.cycle_name,
        periodStart: x.period_start,
        status: x.status,
        cycleStatus: x.cycle_status,
        reviewer: x.reviewer,
        scoreBps: x.status === 'completed' ? x.final_score_bps : null,
      })),
    );
  }
}
