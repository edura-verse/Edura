import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { text, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { IncidentsService } from '../application/incidents.service.js';

const scope = (a: AuthContext) => ({
  ...actorOf(a),
  manager: a.permissions.has('incidents:manage'),
});
const create = z.object({
  category: z.enum([
    'behavior',
    'safety',
    'bullying',
    'property',
    'health',
    'staff_conduct',
    'other',
  ]),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  subjectUserId: uuid.optional(),
  description: z.string().trim().min(5).max(3000),
  // It has happened: not later than now, give or take a phone clock that runs ahead.
  occurredAt: z
    .string()
    .datetime({ offset: true })
    .refine((v) => Date.parse(v) <= Date.now() + 10 * 60_000, 'cannot be in the future'),
  involved: text(500).optional(),
  evidenceRef: text(300).optional(),
});
const update = z.object({
  status: z.enum(['open', 'investigating', 'resolved', 'closed']),
  resolution: text(2000).optional(),
});

@RequireFeature('incidents')
@Controller('incidents')
export class IncidentsController {
  constructor(@Inject(IncidentsService) private readonly svc: IncidentsService) {}

  @RequirePermission('incidents:report')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.svc.list(scope(a));
  }

  @RequirePermission('incidents:report')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.create(actorOf(a), create.parse(raw));
  }

  @RequirePermission('incidents:manage')
  @Get('people')
  people(@Auth() a: AuthContext) {
    return this.svc.people(actorOf(a));
  }

  @RequirePermission('incidents:report')
  @Get(':id')
  detail(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.detail(scope(a), uuid.parse(id));
  }

  @RequirePermission('incidents:manage')
  @Post(':id/assign')
  @HttpCode(204)
  async assign(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.assign(
      scope(a),
      uuid.parse(id),
      z.object({ reviewerUserId: uuid }).parse(raw).reviewerUserId,
    );
  }

  @RequirePermission('incidents:report')
  @Patch(':id')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.update(scope(a), uuid.parse(id), update.parse(raw));
  }
}
