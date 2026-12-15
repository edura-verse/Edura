import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, SessionOnly } from '../../../platform/authz/access.js';
import { actorIn } from '../../../platform/authz/actor.js';
import { isoDate } from '../../../platform/http/iso-date.js';
import { ReportsService, type Viewer } from '../application/reports.service.js';
import { PERIODS } from '../domain/range.js';
import { FORMATS } from '../domain/registry.js';

const id = z.string().uuid();
const query = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  campusId: id.optional(),
  classId: id.optional(),
});
const view = query.extend({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(100),
});
const exportQuery = query.extend({ format: z.enum(FORMATS as [string, ...string[]]) });
const schedule = z
  .object({
    reportKey: z.string().regex(/^[a-z][a-z0-9-]{1,59}$/),
    title: z.string().trim().max(120).optional(),
    classId: id.optional(),
    period: z.enum(PERIODS),
    frequency: z.enum(['daily', 'weekly', 'monthly']),
    weekday: z.number().int().min(1).max(7).optional(),
    dayOfMonth: z.number().int().min(1).max(28).optional(),
    hour: z.number().int().min(0).max(23),
    format: z.enum(FORMATS as [string, ...string[]]),
    recipients: z.array(id).min(1).max(20),
  })
  .strict();

/** The reports hub. Each report names its own permission and plan feature; the service checks both. */
@Controller('reports')
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  /** The campus filter is the campus switch: the actor is narrowed to a campus the caller may use. */
  private viewer(a: AuthContext, campusId?: string): Viewer {
    return { actor: actorIn(a, campusId), permissions: a.permissions };
  }

  @SessionOnly()
  @Get()
  catalog(@Auth() a: AuthContext) {
    return this.reports.catalog(this.viewer(a));
  }

  @SessionOnly()
  @Get('schedules')
  schedules(@Auth() a: AuthContext) {
    return this.reports.listSchedules(this.viewer(a));
  }

  @SessionOnly()
  @Post('schedules')
  @HttpCode(201)
  createSchedule(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.reports.createSchedule(this.viewer(a), schedule.parse(raw) as never);
  }

  @SessionOnly()
  @Patch('schedules/:id')
  @HttpCode(204)
  async toggle(@Auth() a: AuthContext, @Param('id') sid: string, @Body() raw: unknown) {
    const { active } = z.object({ active: z.boolean() }).strict().parse(raw);
    await this.reports.setActive(this.viewer(a), id.parse(sid), active);
  }

  @SessionOnly()
  @Delete('schedules/:id')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('id') sid: string) {
    await this.reports.removeSchedule(this.viewer(a), id.parse(sid));
  }

  @SessionOnly()
  @Get('runs')
  runs(@Auth() a: AuthContext) {
    return this.reports.listRuns(this.viewer(a));
  }

  @SessionOnly()
  @Get('runs/:id/file')
  async runFile(
    @Auth() a: AuthContext,
    @Param('id') rid: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = await this.reports.runFile(this.viewer(a), id.parse(rid));
    reply
      .header('content-type', f.contentType)
      .header('content-disposition', `attachment; filename="${f.name}"`)
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff');
    return f.file;
  }

  @SessionOnly()
  @Get(':key')
  run(@Auth() a: AuthContext, @Param('key') key: string, @Query() raw: unknown) {
    const q = view.parse(raw);
    return this.reports.view(this.viewer(a, q.campusId), key, q, q.page, q.pageSize);
  }

  @SessionOnly()
  @Get(':key/export')
  async download(
    @Auth() a: AuthContext,
    @Param('key') key: string,
    @Query() raw: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const q = exportQuery.parse(raw);
    const f = await this.reports.download(this.viewer(a, q.campusId), key, q, q.format as never);
    reply
      .header('content-type', f.contentType)
      .header('content-disposition', `attachment; filename="${f.name}"`)
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff');
    return f.file;
  }
}
