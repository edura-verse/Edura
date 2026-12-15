import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { isoDate, name, text, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { AppraisalsService } from '../application/appraisals.service.js';

const cycle = z.object({
  name,
  periodStart: isoDate,
  periodEnd: isoDate,
  criteria: z
    .array(
      z.object({
        name,
        description: text(300).optional(),
        weightPercent: z.number().gt(0).max(100),
      }),
    )
    .min(1)
    .max(20),
});
const rating = z.object({
  criterionId: uuid,
  rating: z.number().int().min(1).max(5),
  comment: text(500).optional(),
  // http(s) links only: the database checks it too, and the page renders it as a plain link.
  evidenceUrl: z
    .string()
    .trim()
    .max(500)
    .url()
    .refine((u) => /^https?:\/\//i.test(u), 'a web link (http or https)')
    .optional(),
});
const selfBody = z.object({
  ratings: z.array(rating).max(20),
  comment: text(2000).optional(),
  submit: z.boolean().default(false),
});
const reviewBody = z.object({
  ratings: z.array(rating).max(20),
  comment: text(2000).optional(),
  complete: z.boolean().default(false),
});
const openBody = z.object({
  staffUserIds: z.array(uuid).max(1000).optional(),
  defaultReviewerUserId: uuid.optional(),
});

/** Cycles, criteria, reviewers and results: appraisals:manage. Standard plan and up. */
@RequireFeature('hr')
@Controller('appraisals')
export class AppraisalsController {
  constructor(@Inject(AppraisalsService) private readonly appraisals: AppraisalsService) {}

  @RequirePermission('appraisals:manage')
  @Get('cycles')
  cycles(@Auth() a: AuthContext) {
    return this.appraisals.cycles(actorOf(a));
  }

  @RequirePermission('appraisals:manage')
  @Post('cycles')
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.appraisals.createCycle(actorOf(a), cycle.parse(raw));
  }

  @RequirePermission('appraisals:manage')
  @Get('cycles/:id')
  one(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.appraisals.cycle(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('appraisals:manage')
  @Put('cycles/:id')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.appraisals.updateCycle(actorOf(a), uuid.parse(id), cycle.parse(raw));
  }

  @RequirePermission('appraisals:manage')
  @Delete('cycles/:id')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.appraisals.deleteCycle(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('appraisals:manage')
  @Post('cycles/:id/open')
  @HttpCode(200)
  open(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.appraisals.openCycle(actorOf(a), uuid.parse(id), openBody.parse(raw ?? {}));
  }

  @RequirePermission('appraisals:manage')
  @Post('cycles/:id/close')
  @HttpCode(204)
  async close(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.appraisals.closeCycle(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('appraisals:manage')
  @Put(':id/reviewer')
  @HttpCode(204)
  async reviewer(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.appraisals.assignReviewer(
      actorOf(a),
      uuid.parse(id),
      z.object({ reviewerUserId: uuid }).parse(raw).reviewerUserId,
    );
  }

  /** The reviewer's own queue; HR (appraisals:manage) sees everyone's. */
  @SessionOnly()
  @Get('review')
  queue(@Auth() a: AuthContext) {
    return this.appraisals.reviewQueue(actorOf(a), a.permissions.has('appraisals:manage'));
  }

  @SessionOnly()
  @Get('review/:id')
  reviewOne(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.appraisals.reviewDetail(
      actorOf(a),
      uuid.parse(id),
      a.permissions.has('appraisals:manage'),
    );
  }

  @SessionOnly()
  @Put('review/:id')
  review(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.appraisals.saveReview(
      actorOf(a),
      uuid.parse(id),
      a.permissions.has('appraisals:manage'),
      reviewBody.parse(raw),
    );
  }
}

/** A staff member's own appraisals (self-assessment). */
@RequireFeature('hr')
@Controller('me/appraisals')
export class MyAppraisalsController {
  constructor(@Inject(AppraisalsService) private readonly appraisals: AppraisalsService) {}

  @SessionOnly()
  @Get()
  mine(@Auth() a: AuthContext) {
    return this.appraisals.mine(actorOf(a));
  }

  @SessionOnly()
  @Get(':id')
  one(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.appraisals.myDetail(actorOf(a), uuid.parse(id));
  }

  @SessionOnly()
  @Put(':id/self')
  self(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.appraisals.saveSelf(actorOf(a), uuid.parse(id), selfBody.parse(raw));
  }
}
