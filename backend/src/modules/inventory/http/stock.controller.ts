import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { StockService } from '../application/stock.service.js';
import {
  countBody,
  isoDate,
  issueBody,
  pageQuery,
  paging,
  text,
  transferBody,
  uuid,
  writeOffBody,
} from './schemas.js';

const flag = z.enum(['1', 'true']).optional();
const levelQuery = paging.extend({
  q: text(80).optional(),
  locationId: uuid.optional(),
  itemId: uuid.optional(),
  low: flag,
});
const moveQuery = paging.extend({
  itemId: uuid.optional(),
  locationId: uuid.optional(),
  kind: z
    .enum(['receipt', 'issue', 'transfer_out', 'transfer_in', 'adjustment', 'write_off'])
    .optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

@RequireFeature('inventory')
@Controller('inventory')
export class StockController {
  constructor(@Inject(StockService) private readonly svc: StockService) {}

  @RequirePermission('inventory:read')
  @Get('stock')
  levels(@Auth() a: AuthContext, @Query() q: unknown) {
    const f = levelQuery.parse(q);
    return this.svc.levels(actorOf(a), { ...f, low: Boolean(f.low), ...pageQuery(q) });
  }

  @RequirePermission('inventory:read')
  @Get('movements')
  movements(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.movements(actorOf(a), { ...moveQuery.parse(q), ...pageQuery(q) });
  }

  @RequirePermission('inventory:manage')
  @Post('issue')
  @HttpCode(201)
  issue(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.issue(actorOf(a), issueBody.parse(raw));
  }

  @RequirePermission('inventory:manage')
  @Post('transfer')
  @HttpCode(201)
  transfer(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.transfer(actorOf(a), transferBody.parse(raw));
  }

  /** Stock count entry (also used by the phone app): the counted quantity per item at one place. */
  @RequirePermission('inventory:manage')
  @Post('stock-counts')
  @HttpCode(201)
  count(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.count(actorOf(a), countBody.parse(raw));
  }

  @RequirePermission('inventory:read')
  @Get('write-offs')
  writeOffs(@Auth() a: AuthContext, @Query() q: unknown) {
    const f = paging
      .extend({ status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional() })
      .parse(q);
    return this.svc.writeOffs(actorOf(a), { status: f.status, ...pageQuery(q) });
  }
  @RequirePermission('inventory:manage')
  @Post('write-offs')
  @HttpCode(201)
  requestWriteOff(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.requestWriteOff(actorOf(a), writeOffBody.parse(raw));
  }
  @RequirePermission('inventory:manage')
  @Post('write-offs/:id/cancel')
  @HttpCode(204)
  async cancelWriteOff(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.cancelWriteOff(actorOf(a), uuid.parse(id));
  }
}
