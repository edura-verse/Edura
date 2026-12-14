import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { name, text, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { RequisitionsService } from '../application/requisitions.service.js';

const scope = (a: AuthContext) => ({
  ...actorOf(a),
  reviewer: a.permissions.has('requisitions:review'),
});
const create = z.object({
  title: name,
  category: z.enum([
    'stationery',
    'equipment',
    'furniture',
    'maintenance',
    'books',
    'it',
    'events',
    'other',
  ]),
  description: text(2000).optional(),
  quantity: z.number().int().min(1).max(100000).default(1),
  estimatedCostMinor: z.number().int().min(0).max(100_000_000_00).optional(),
  documentRef: text(300).optional(),
  submit: z.boolean().optional(),
  // os-s8: item lines (a catalog item, or free text).
  lines: z
    .array(
      z.object({
        description: z.string().trim().min(1).max(200),
        qty: z.number().int().min(1).max(100000),
        estUnitCostMinor: z.number().int().min(0).max(100_000_000_00).optional(),
        itemId: uuid.optional(),
      }),
    )
    .max(50)
    .optional(),
});

@RequireFeature('requisitions')
@Controller('requisitions')
export class RequisitionsController {
  constructor(@Inject(RequisitionsService) private readonly svc: RequisitionsService) {}

  @RequirePermission('requisitions:request')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.svc.list(scope(a));
  }

  @RequirePermission('requisitions:request')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.create(actorOf(a), create.parse(raw));
  }

  @RequirePermission('requisitions:request')
  @Get(':id')
  detail(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.detail(scope(a), uuid.parse(id));
  }

  @RequirePermission('requisitions:request')
  @Get(':id/history')
  history(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.history(scope(a), uuid.parse(id));
  }

  @RequirePermission('requisitions:request')
  @Post(':id/submit')
  @HttpCode(204)
  async submit(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.submit(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('requisitions:review')
  @Post(':id/review')
  @HttpCode(204)
  async review(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.startReview(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('requisitions:review')
  @Post(':id/approve')
  @HttpCode(204)
  async approve(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.approve({ ...actorOf(a), permissions: a.permissions }, uuid.parse(id));
  }

  @RequirePermission('requisitions:review')
  @Post(':id/reject')
  @HttpCode(204)
  async reject(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.reject(
      { ...actorOf(a), permissions: a.permissions },
      uuid.parse(id),
      z.object({ reason: z.string().trim().min(3).max(300) }).parse(raw).reason,
    );
  }

  @RequirePermission('requisitions:review')
  @Post(':id/fulfil')
  @HttpCode(204)
  async fulfil(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.fulfil(actorOf(a), uuid.parse(id));
  }
}
