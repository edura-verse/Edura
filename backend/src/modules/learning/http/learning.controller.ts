import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { scopeOf } from '../../courses/http/courses.controller.js';
import { AnalyticsService } from '../application/analytics.service.js';
import { LearningService } from '../application/learning.service.js';
import { BADGE_METRICS, POINTS } from '../application/rules.js';

const id = z.string().uuid();
const badgeBody = z.object({
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z][a-z0-9_]{1,40}$/),
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().min(2).max(200),
  metric: z.enum(BADGE_METRICS),
  threshold: z.number().int().min(1).max(100_000),
});

/** Points, badges, streaks, revision, leaderboards and academic analytics. */
@RequireFeature('learning')
@Controller('learning')
export class LearningController {
  constructor(
    @Inject(LearningService) private readonly learning: LearningService,
    @Inject(AnalyticsService) private readonly analytics: AnalyticsService,
  ) {}

  private student(a: AuthContext) {
    if (!a.roles.includes('student')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    return actorOf(a);
  }

  private campus(a: AuthContext): string {
    const actor = actorOf(a);
    if (!('campusId' in actor.campus)) throw new AppError('CAMPUS_NOT_SELECTED');
    return actor.campus.campusId;
  }

  // ── Student ────────────────────────────────────────────────────────────
  @SessionOnly()
  @Get('me')
  me(@Auth() a: AuthContext) {
    const actor = this.student(a);
    return this.learning.profileOf(actor, { people: false, teaches: false, all: false }, a.userId);
  }

  @SessionOnly()
  @Get('revise')
  due(@Auth() a: AuthContext) {
    return this.learning.due(this.student(a));
  }

  @SessionOnly()
  @Post('revise/:questionId')
  @HttpCode(200)
  revise(@Auth() a: AuthContext, @Param('questionId') qid: string, @Body() raw: unknown) {
    return this.learning.answer(
      this.student(a),
      id.parse(qid),
      z.object({ answer: z.unknown() }).parse(raw).answer,
    );
  }

  /** Students see their own class, courses and campus; staff see boards in their campus. */
  @SessionOnly()
  @Get('leaderboard')
  board(@Auth() a: AuthContext, @Query() q: Record<string, string>) {
    const staff = a.permissions.has('assessments:read');
    if (!staff && !a.roles.includes('student')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const p = z
      .object({
        scope: z.enum(['campus', 'class', 'course', 'lesson', 'assessment']).default('campus'),
        id: id.optional(),
        period: z.enum(['week', 'all']).default('all'),
      })
      .parse(q);
    return this.learning.leaderboard(actorOf(a), { staff }, p.scope, p.id, p.period);
  }

  // ── Staff, guardians ───────────────────────────────────────────────────
  @SessionOnly()
  @Get('students/:userId')
  profile(@Auth() a: AuthContext, @Param('userId') uid: string) {
    const scope = scopeOf(a);
    const people = a.permissions.has('people:read');
    const teaches = a.permissions.has('assessments:read');
    const guardian = a.roles.includes('guardian');
    if (!people && !teaches && !guardian) throw new AppError('AUTHZ_PERMISSION_DENIED');
    // A guardian's children may be in other campuses.
    const actor = guardian && !people && !teaches ? { ...scope, campus: ALL_CAMPUSES } : scope;
    return this.learning.profileOf(actor, { people, teaches, all: scope.all }, id.parse(uid));
  }

  @SessionOnly()
  @Get('children')
  children(@Auth() a: AuthContext) {
    if (!a.roles.includes('guardian')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    return this.analytics.children({ ...actorOf(a), campus: ALL_CAMPUSES });
  }

  @RequirePermission('assessments:manage')
  @Post('awards')
  @HttpCode(200)
  award(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.learning.teacherAward(
      scopeOf(a),
      z
        .object({
          studentUserId: id,
          points: z.number().int().min(1).max(POINTS.teacherAwardMax),
          note: z.string().trim().min(2).max(200),
        })
        .parse(raw),
    );
  }

  @RequirePermission('assessments:read')
  @Get('analytics/overview')
  overview(@Auth() a: AuthContext) {
    return this.analytics.overview(scopeOf(a));
  }

  @RequirePermission('assessments:read')
  @Get('analytics/courses/:courseId')
  course(@Auth() a: AuthContext, @Param('courseId') cid: string) {
    return this.analytics.course(scopeOf(a), id.parse(cid));
  }

  // ── Badge administration ───────────────────────────────────────────────
  @SessionOnly()
  @Get('badges')
  badges(@Auth() a: AuthContext) {
    if (!a.permissions.has('settings:read') && !a.permissions.has('assessments:read'))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    return this.learning.badgeCatalog(actorOf(a), this.campus(a));
  }

  @RequirePermission('settings:manage')
  @Post('badges')
  @HttpCode(201)
  createBadge(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.learning.createBadge(actorOf(a), this.campus(a), badgeBody.parse(raw));
  }

  @RequirePermission('settings:manage')
  @Patch('badges/:badgeId')
  @HttpCode(204)
  async updateBadge(@Auth() a: AuthContext, @Param('badgeId') bid: string, @Body() raw: unknown) {
    await this.learning.updateBadge(
      actorOf(a),
      id.parse(bid),
      z
        .object({
          name: z.string().trim().min(2).max(60).optional(),
          description: z.string().trim().min(2).max(200).optional(),
          threshold: z.number().int().min(1).max(100_000).optional(),
          active: z.boolean().optional(),
        })
        .parse(raw),
    );
  }
}
