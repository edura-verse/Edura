import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { isoDate } from '../../../platform/http/iso-date.js';
import { scopeOf } from '../../courses/http/courses.controller.js';
import { AssessmentsService } from '../application/assessments.service.js';

const id = z.string().uuid();
const createBody = z.object({
  courseId: id,
  title: z.string().trim().min(2).max(120),
  kind: z.enum(['assignment', 'quiz', 'test', 'exam']),
  totalMarks: z.number().int().min(1).max(10000),
  dueOn: isoDate.optional(),
});
const resultsBody = z.object({
  results: z
    .array(
      z.object({
        studentUserId: id,
        marks: z.number().min(0).max(10000).nullable(),
        remarks: z.string().trim().max(300).nullable().optional(),
      }),
    )
    .max(500),
});

@Controller('assessments')
export class AssessmentsController {
  constructor(@Inject(AssessmentsService) private readonly svc: AssessmentsService) {}

  @RequirePermission('assessments:read')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.svc.list(scopeOf(a));
  }

  @RequirePermission('assessments:manage')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.create(scopeOf(a), createBody.parse(raw));
  }

  @RequirePermission('assessments:read')
  @Get(':id')
  get(@Auth() a: AuthContext, @Param('id') aid: string) {
    return this.svc.get(scopeOf(a), id.parse(aid));
  }

  @RequirePermission('assessments:manage')
  @Put(':id/results')
  @HttpCode(200)
  saveResults(@Auth() a: AuthContext, @Param('id') aid: string, @Body() raw: unknown) {
    return this.svc.saveResults(scopeOf(a), id.parse(aid), resultsBody.parse(raw).results);
  }

  @RequirePermission('assessments:manage')
  @Post(':id/publish')
  @HttpCode(204)
  async publish(@Auth() a: AuthContext, @Param('id') aid: string) {
    await this.svc.publish(scopeOf(a), id.parse(aid));
  }
}
