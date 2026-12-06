import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { text, uuid } from '../../academics/http/schemas.js';
import { PapersService, paperInput } from '../application/papers.service.js';

const scope = (a: AuthContext) => ({ ...actorOf(a), reviewer: a.permissions.has('papers:review') });
const ids = (id: string, subjectId: string) => [uuid.parse(id), uuid.parse(subjectId)] as const;

/** Exam papers written in Edura (see PapersService). */
@Controller('results')
export class PapersController {
  constructor(@Inject(PapersService) private readonly svc: PapersService) {}

  @RequirePermission('results:read')
  @Get('papers')
  list(@Auth() a: AuthContext) {
    return this.svc.list(scope(a));
  }

  @RequirePermission('results:read')
  @Get('exams/:id/papers/:subjectId')
  get(@Auth() a: AuthContext, @Param('id') id: string, @Param('subjectId') sid: string) {
    return this.svc.get(scope(a), ...ids(id, sid));
  }

  @RequirePermission('results:read')
  @Get('exams/:id/papers/:subjectId/print')
  print(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
    @Query('key') key?: string,
  ) {
    return this.svc.print(scope(a), ...ids(id, sid), key === '1');
  }

  @RequirePermission('papers:review')
  @Post('exams/:id/papers/:subjectId/setter')
  @HttpCode(204)
  async assign(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
    @Body() raw: unknown,
  ) {
    const b = z.object({ teacherUserId: uuid }).parse(raw);
    await this.svc.assign(scope(a), ...ids(id, sid), b.teacherUserId);
  }

  @RequirePermission('results:read')
  @Put('exams/:id/papers/:subjectId')
  save(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
    @Body() raw: unknown,
  ) {
    return this.svc.save(scope(a), ...ids(id, sid), paperInput.parse(raw));
  }

  @RequirePermission('results:read')
  @Post('exams/:id/papers/:subjectId/submit')
  @HttpCode(204)
  async submit(@Auth() a: AuthContext, @Param('id') id: string, @Param('subjectId') sid: string) {
    await this.svc.submit(scope(a), ...ids(id, sid));
  }

  @RequirePermission('papers:review')
  @Post('exams/:id/papers/:subjectId/return')
  @HttpCode(204)
  async returnToSetter(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('subjectId') sid: string,
    @Body() raw: unknown,
  ) {
    const b = z.object({ note: text(1000).pipe(z.string().min(3)) }).parse(raw);
    await this.svc.returnToSetter(scope(a), ...ids(id, sid), b.note);
  }

  @RequirePermission('papers:review')
  @Post('exams/:id/papers/:subjectId/approve')
  @HttpCode(204)
  async approve(@Auth() a: AuthContext, @Param('id') id: string, @Param('subjectId') sid: string) {
    await this.svc.approve(scope(a), ...ids(id, sid));
  }
}
