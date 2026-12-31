import { Inject, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import {
  aptitudeRatings,
  aptitudeSkills,
  commentBank,
  teacherRemarks,
} from '../infrastructure/schema.js';

export interface RemarkScope extends Actor {
  admin: boolean;
}

/** Remarks and ratings: teachers write about students in classes they teach; administrators about anyone. */
@Injectable()
export class RemarksService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  private async assertTeaches(tx: Tx, s: RemarkScope, studentUserId: string) {
    if (s.admin) return;
    const r = await tx.execute(sql`
      select 1 from class_enrolments en join classes c on c.id = en.class_id join academic_sessions x on x.id = en.session_id and x.is_current
      where en.student_user_id = ${studentUserId} and en.status = 'enrolled'
        and (c.class_teacher_user_id = ${s.userId} or exists (select 1 from class_subjects cs where cs.class_id = c.id and cs.teacher_user_id = ${s.userId}))`);
    if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
  }

  // ── Remarks ────────────────────────────────────────────────────────────
  listRemarks(s: RemarkScope, studentUserId: string) {
    return this.tenant(s, async (tx) => {
      await this.assertTeaches(tx, s, studentUserId);
      return (
        await tx.execute<{
          id: string;
          category: string;
          remark: string;
          author: string;
          session: string;
          at: string;
        }>(sql`
          select r.id, r.category, r.remark, u.display_name as author, x.name as session, r.created_at::text as at
          from teacher_remarks r join users u on u.id = r.author_user_id join academic_sessions x on x.id = r.session_id
          where r.student_user_id = ${studentUserId} order by r.created_at desc`)
      ).rows;
    });
  }

  addRemark(
    s: RemarkScope,
    input: {
      studentUserId: string;
      sessionId: string;
      termId?: string;
      category: string;
      remark: string;
    },
  ) {
    return this.tenant(s, async (tx) => {
      await this.assertTeaches(tx, s, input.studentUserId);
      const [row] = await tx
        .insert(teacherRemarks)
        .values({
          institutionId: s.institutionId,
          ...input,
          termId: input.termId ?? null,
          authorUserId: s.userId,
        })
        .returning({ id: teacherRemarks.id });
      await this.audit(tx, s, 'results.remark_added', 'user', input.studentUserId);
      return { id: row?.id as string };
    });
  }

  // ── Comment bank ───────────────────────────────────────────────────────
  listComments(a: Actor) {
    return this.tenant(a, (tx) =>
      tx
        .select({ id: commentBank.id, category: commentBank.category, text: commentBank.text })
        .from(commentBank)
        .orderBy(commentBank.category, commentBank.text),
    );
  }

  addComment(a: Actor, input: { category: string; text: string }) {
    return this.tenant(a, async (tx) => {
      const [row] = await tx
        .insert(commentBank)
        .values({ institutionId: a.institutionId, ...input, createdBy: a.userId })
        .returning({ id: commentBank.id });
      return { id: row?.id as string };
    });
  }

  /** Authors change their own comments; administrators any. */
  updateComment(s: RemarkScope, id: string, input: { category: string; text: string }) {
    return this.tenant(s, async (tx) => {
      const [c] = await tx.select().from(commentBank).where(eq(commentBank.id, id));
      if (!c || (!s.admin && c.createdBy !== s.userId)) throw new AppError('RESOURCE_NOT_FOUND');
      await tx.update(commentBank).set(input).where(eq(commentBank.id, id));
    });
  }

  /** Authors remove their own comments; administrators any. */
  removeComment(s: RemarkScope, id: string) {
    return this.tenant(s, async (tx) => {
      const [c] = await tx.select().from(commentBank).where(eq(commentBank.id, id));
      if (!c || (!s.admin && c.createdBy !== s.userId)) throw new AppError('RESOURCE_NOT_FOUND');
      await tx.delete(commentBank).where(eq(commentBank.id, id));
    });
  }

  // ── Aptitude ratings ───────────────────────────────────────────────────
  listSkills(a: Actor) {
    return this.tenant(a, (tx) =>
      tx
        .select({
          id: aptitudeSkills.id,
          name: aptitudeSkills.name,
          maxRating: aptitudeSkills.maxRating,
        })
        .from(aptitudeSkills)
        .orderBy(aptitudeSkills.name),
    );
  }

  addSkill(a: Actor, input: { name: string; maxRating: number }) {
    return this.tenant(a, async (tx) => {
      const [row] = await tx
        .insert(aptitudeSkills)
        .values({ institutionId: a.institutionId, ...input })
        .returning({ id: aptitudeSkills.id });
      await this.audit(tx, a, 'results.skill_added', 'aptitude_skill', row?.id);
      return { id: row?.id as string };
    });
  }

  rate(
    s: RemarkScope,
    input: {
      skillId: string;
      studentUserId: string;
      termId: string;
      rating: number;
      comment?: string | null;
    },
  ) {
    return this.tenant(s, async (tx) => {
      await this.assertTeaches(tx, s, input.studentUserId);
      const [k] = await tx
        .select()
        .from(aptitudeSkills)
        .where(eq(aptitudeSkills.id, input.skillId));
      if (!k) throw new AppError('RESOURCE_NOT_FOUND');
      if (input.rating < 1 || input.rating > k.maxRating)
        throw new AppError('VALIDATION_FAILED', [
          { path: 'rating', message: `must be between 1 and ${k.maxRating}` },
        ]);
      const row = {
        institutionId: s.institutionId,
        ...input,
        comment: input.comment ?? null,
        ratedBy: s.userId,
      };
      await tx
        .insert(aptitudeRatings)
        .values(row)
        .onConflictDoUpdate({
          target: [aptitudeRatings.skillId, aptitudeRatings.studentUserId, aptitudeRatings.termId],
          set: { rating: row.rating, comment: row.comment, ratedBy: s.userId },
        });
      await this.audit(tx, s, 'results.rated', 'user', input.studentUserId, {
        skillId: input.skillId,
      });
    });
  }

  ratings(s: RemarkScope, studentUserId: string, termId: string) {
    return this.tenant(s, async (tx) => {
      await this.assertTeaches(tx, s, studentUserId);
      return (
        await tx.execute<{
          skill_id: string;
          name: string;
          rating: number;
          max_rating: number;
          comment: string | null;
        }>(sql`
          select k.id as skill_id, k.name, r.rating, k.max_rating, r.comment from aptitude_skills k
          left join aptitude_ratings r on r.skill_id = k.id and r.student_user_id = ${studentUserId} and r.term_id = ${termId} order by k.name`)
      ).rows.map((x) => ({
        skillId: x.skill_id,
        name: x.name,
        rating: x.rating,
        maxRating: x.max_rating,
        comment: x.comment,
      }));
    });
  }
}
