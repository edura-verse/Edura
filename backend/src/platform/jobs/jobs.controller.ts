import { Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../authz/access.js';
import { actorOf } from '../authz/actor.js';
import { parseList } from '../http/list-query.js';
import { JOB_LIST, JobsService } from './jobs.service.js';

/** Background Tasks: settings:manage (Owner and Institute Administrator by default). Every plan. */
@Controller('jobs')
export class JobsController {
  constructor(@Inject(JobsService) private readonly svc: JobsService) {}

  @RequirePermission('settings:manage')
  @Get()
  list(@Auth() a: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.list(actorOf(a), parseList(q, JOB_LIST));
  }

  @RequirePermission('settings:manage')
  @Post(':id/retry')
  @HttpCode(200)
  retry(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.retry(actorOf(a), z.uuid().parse(id));
  }
}
