import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { PurchasingService } from '../application/purchasing.service.js';
import {
  pageQuery,
  paging,
  poBody,
  poFromRequisition,
  poPatch,
  receiptBody,
  text,
  uuid,
} from './schemas.js';

@RequireFeature('inventory')
@Controller('inventory')
export class PurchasingController {
  constructor(@Inject(PurchasingService) private readonly svc: PurchasingService) {}

  @RequirePermission('inventory:read')
  @Get('purchase-orders')
  list(@Auth() a: AuthContext, @Query() q: unknown) {
    const f = paging
      .extend({
        status: z
          .enum([
            'draft',
            'pending_approval',
            'approved',
            'rejected',
            'ordered',
            'partially_received',
            'received',
            'cancelled',
          ])
          .optional(),
        supplierId: uuid.optional(),
        q: text(60).optional(),
      })
      .parse(q);
    return this.svc.list(actorOf(a), { ...f, ...pageQuery(q) });
  }

  @RequirePermission('inventory:read')
  @Get('purchase-orders/:id')
  get(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.get(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('inventory:manage')
  @Post('purchase-orders')
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.create(actorOf(a), poBody.parse(raw));
  }

  /** "Create PO" on an approved requisition. */
  @RequirePermission('inventory:manage')
  @Post('purchase-orders/from-requisition/:requisitionId')
  @HttpCode(201)
  fromRequisition(
    @Auth() a: AuthContext,
    @Param('requisitionId') requisitionId: string,
    @Body() raw: unknown,
  ) {
    return this.svc.fromRequisition(
      actorOf(a),
      uuid.parse(requisitionId),
      poFromRequisition.parse(raw),
    );
  }

  @RequirePermission('inventory:manage')
  @Patch('purchase-orders/:id')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.update(actorOf(a), uuid.parse(id), poPatch.parse(raw));
  }

  @RequirePermission('inventory:manage')
  @Post('purchase-orders/:id/submit')
  submit(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.submit(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('inventory:manage')
  @Post('purchase-orders/:id/order')
  @HttpCode(204)
  async order(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.order(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('inventory:manage')
  @Post('purchase-orders/:id/reopen')
  @HttpCode(204)
  async reopen(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.reopen(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('inventory:manage')
  @Post('purchase-orders/:id/close')
  @HttpCode(204)
  async close(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.close(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('inventory:manage')
  @Post('purchase-orders/:id/cancel')
  @HttpCode(204)
  async cancel(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.cancel(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('inventory:read')
  @Get('receipts')
  receipts(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.receipts(actorOf(a), pageQuery(q));
  }
  @RequirePermission('inventory:manage')
  @Post('receipts')
  @HttpCode(201)
  receive(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.receive(actorOf(a), receiptBody.parse(raw));
  }
}
