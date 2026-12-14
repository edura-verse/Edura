import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { AssetsService } from '../application/assets.service.js';
import {
  assetBody,
  assetPatch,
  assignBody,
  maintenanceBody,
  maintenanceDone,
  pageQuery,
  paging,
  returnBody,
  text,
  uuid,
} from './schemas.js';

@RequireFeature('inventory')
@Controller('inventory')
export class AssetsController {
  constructor(@Inject(AssetsService) private readonly svc: AssetsService) {}

  @RequirePermission('inventory:read')
  @Get('assets')
  list(@Auth() a: AuthContext, @Query() q: unknown) {
    const f = paging
      .extend({
        q: text(80).optional(),
        status: z.enum(['in_store', 'assigned', 'under_maintenance', 'disposed']).optional(),
        itemId: uuid.optional(),
        locationId: uuid.optional(),
        assigneeId: uuid.optional(),
      })
      .parse(q);
    return this.svc.list(actorOf(a), { ...f, ...pageQuery(q) });
  }

  @RequirePermission('inventory:read')
  @Get('holders')
  holders(@Auth() a: AuthContext, @Query('kind') kind?: string) {
    return this.svc.holders(actorOf(a), z.enum(['staff', 'room', 'class']).parse(kind));
  }

  /** A staff member's own assets: no permission needed, scoped to the caller. */
  @SessionOnly()
  @Get('my-assets')
  mine(@Auth() a: AuthContext) {
    return this.svc.mine(actorOf(a));
  }

  @RequirePermission('inventory:read')
  @Get('assets/labels')
  labels(@Auth() a: AuthContext, @Query('ids') ids?: string) {
    const list = ids ? z.array(uuid).max(500).parse(ids.split(',')) : undefined;
    return this.svc.labels(actorOf(a), list);
  }

  /** What a scanned QR label (or a typed tag) points at. */
  @RequirePermission('inventory:read')
  @Get('assets/scan')
  scan(@Auth() a: AuthContext, @Query('code') code?: string) {
    return this.svc.byScan(actorOf(a), z.string().trim().min(3).max(300).parse(code));
  }

  @RequirePermission('inventory:read')
  @Get('assets/:id')
  get(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.get(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('inventory:manage')
  @Post('assets')
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.create(actorOf(a), assetBody.parse(raw));
  }
  @RequirePermission('inventory:manage')
  @Patch('assets/:id')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.update(actorOf(a), uuid.parse(id), assetPatch.parse(raw));
  }

  @RequirePermission('inventory:manage')
  @Post('assets/:id/assign')
  @HttpCode(204)
  async assign(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.assign(actorOf(a), uuid.parse(id), assignBody.parse(raw));
  }
  @RequirePermission('inventory:manage')
  @Post('assets/:id/return')
  @HttpCode(204)
  async giveBack(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.return(actorOf(a), uuid.parse(id), returnBody.parse(raw ?? {}));
  }
  @RequirePermission('inventory:manage')
  @Post('assets/:id/maintenance')
  @HttpCode(204)
  async startMaintenance(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.startMaintenance(actorOf(a), uuid.parse(id), maintenanceBody.parse(raw));
  }
  @RequirePermission('inventory:manage')
  @Post('assets/:id/maintenance/finish')
  @HttpCode(204)
  async finishMaintenance(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.finishMaintenance(actorOf(a), uuid.parse(id), maintenanceDone.parse(raw ?? {}));
  }
}
