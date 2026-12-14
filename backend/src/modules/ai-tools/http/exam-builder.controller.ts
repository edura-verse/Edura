import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { uuid } from '../../academics/http/schemas.js';
import { addInput, bankFilter, ExamBuilderService } from '../application/exam-builder.service.js';

const scope = (a: AuthContext) => ({ ...actorOf(a), reviewer: a.permissions.has('papers:review') });
const ids = (id: string, subjectId: string) => [uuid.parse(id), uuid.parse(subjectId)] as const;

/**
 * Exam builder helpers (pull from the bank, add, duplicates, balance) beside the exam paper routes
 * of PapersController. Not an AI feature, so not plan-gated; the paper stays confidential to its
 * setter and the reviewers. "AI suggest" is a generation of kind exam_questions (AiToolsController).
 */
@Controller('results')
export class ExamBuilderController {
  constructor(@Inject(ExamBuilderService) private readonly svc: ExamBuilderService) {}

  @RequirePermission('results:read')
  @Get('exams/:id/papers/:subjectId/bank')
  bank(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
    @Query() raw: unknown,
  ) {
    return this.svc.bank(scope(a), ...ids(id, sid), bankFilter.parse(raw));
  }

  @RequirePermission('results:read')
  @Post('exams/:id/papers/:subjectId/add')
  @HttpCode(200)
  add(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
    @Body() raw: unknown,
  ) {
    return this.svc.add(scope(a), ...ids(id, sid), addInput.parse(raw));
  }

  @RequirePermission('results:read')
  @Post('exams/:id/papers/:subjectId/add-generation')
  @HttpCode(200)
  addGeneration(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
    @Body() raw: unknown,
  ) {
    const pick = z
      .object({
        generationId: uuid,
        questionIds: z.array(z.string().max(40)).max(60).optional(),
        sectionId: z.string().trim().min(1).max(40).optional(),
        newSection: z
          .object({
            heading: z.string().trim().min(1).max(300),
            attemptAny: z.number().int().min(1).max(60).optional(),
          })
          .optional(),
        marks: z.number().min(0.5).max(1000).multipleOf(0.5).optional(),
      })
      .parse(raw);
    return this.svc.addFromGeneration(scope(a), ...ids(id, sid), pick.generationId, pick);
  }

  @RequirePermission('results:read')
  @Post('exams/:id/papers/:subjectId/duplicates')
  @HttpCode(200)
  duplicates(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
    @Body() raw: unknown,
  ) {
    const b = z.object({ prompts: z.array(z.string().trim().max(2000)).min(1).max(60) }).parse(raw);
    return this.svc.duplicates(scope(a), ...ids(id, sid), b.prompts);
  }

  @RequirePermission('results:read')
  @Get('exams/:id/papers/:subjectId/balance')
  analysis(@Auth() a: AuthContext, @Param('id') id: string, @Param('subjectId') sid: string) {
    return this.svc.analyse(scope(a), ...ids(id, sid));
  }

  @RequirePermission('results:read')
  @Post('exams/:id/papers/:subjectId/balance')
  @HttpCode(200)
  balance(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
    @Body() raw: unknown,
  ) {
    const b = z
      .object({
        targetMarks: z.number().min(1).max(10_000).multipleOf(0.5).optional(),
        apply: z.boolean().default(false),
      })
      .parse(raw ?? {});
    return this.svc.balance(scope(a), ...ids(id, sid), b);
  }
}
