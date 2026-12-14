import { Controller, Get, Inject, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { sendExport } from '../../../platform/export/table-export.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { InventoryReportsService } from '../application/reports.service.js';
import { StockService } from '../application/stock.service.js';
import { isoDate, uuid } from './schemas.js';

const formatOf = (q: unknown) =>
  z.object({ format: z.enum(['csv', 'xlsx']).default('csv') }).parse(q).format;
const valuationQ = z.object({ locationId: uuid.optional(), categoryId: uuid.optional() });
const deprQ = z.object({
  asOf: isoDate.optional(),
  includeDisposed: z.enum(['1', 'true']).optional(),
});
const moveQ = z.object({
  itemId: uuid.optional(),
  locationId: uuid.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  kind: z
    .enum(['receipt', 'issue', 'transfer_out', 'transfer_in', 'adjustment', 'write_off'])
    .optional(),
});
const rupees = (minor: number) => (minor / 100).toFixed(2);

@RequireFeature('inventory')
@Controller('inventory/reports')
export class InventoryReportsController {
  constructor(
    @Inject(InventoryReportsService) private readonly svc: InventoryReportsService,
    @Inject(StockService) private readonly stock: StockService,
  ) {}

  @RequirePermission('inventory:read')
  @Get('valuation')
  valuation(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.valuation(actorOf(a), valuationQ.parse(q));
  }
  @RequirePermission('inventory:read')
  @Get('valuation/export')
  // os-s8: csv (default) or xlsx via ?format=, the platform export helper
  async valuationCsv(
    @Auth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const r = await this.svc.valuation(actorOf(a), valuationQ.parse(q));
    return sendExport(
      reply,
      formatOf(q),
      'stock-valuation',
      [
        { header: 'Item', value: (x) => x.item },
        { header: 'Category', value: (x) => x.category },
        { header: 'Unit', value: (x) => x.unit },
        { header: 'Quantity', value: (x) => x.qty },
        { header: 'Unit cost (PKR)', value: (x) => rupees(x.unitCostMinor) },
        { header: 'Value (PKR)', value: (x) => rupees(x.valueMinor) },
      ],
      r.rows,
    );
  }

  @RequirePermission('inventory:read')
  @Get('low-stock')
  lowStock(@Auth() a: AuthContext) {
    return this.svc.lowStock(actorOf(a));
  }
  @RequirePermission('inventory:read')
  @Get('low-stock/export')
  // os-s8: csv (default) or xlsx via ?format=, the platform export helper
  async lowStockCsv(
    @Auth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return sendExport(
      reply,
      formatOf(q),
      'low-stock',
      [
        { header: 'Item', value: (x) => x.item },
        { header: 'Unit', value: (x) => x.unit },
        { header: 'On hand', value: (x) => x.onHand },
        { header: 'Reorder level', value: (x) => x.reorderLevel },
        { header: 'Short by', value: (x) => x.shortfall },
      ],
      await this.svc.lowStock(actorOf(a)),
    );
  }

  @RequirePermission('inventory:read')
  @Get('depreciation')
  depreciation(@Auth() a: AuthContext, @Query() q: unknown) {
    const f = deprQ.parse(q);
    return this.svc.depreciation(actorOf(a), {
      asOf: f.asOf,
      includeDisposed: Boolean(f.includeDisposed),
    });
  }
  @RequirePermission('inventory:read')
  @Get('depreciation/export')
  // os-s8: csv (default) or xlsx via ?format=, the platform export helper
  async depreciationCsv(
    @Auth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = deprQ.parse(q);
    const r = await this.svc.depreciation(actorOf(a), {
      asOf: f.asOf,
      includeDisposed: Boolean(f.includeDisposed),
    });
    return sendExport(
      reply,
      formatOf(q),
      'asset-depreciation',
      [
        { header: 'Tag', value: (x) => x.tagNo },
        { header: 'Item', value: (x) => x.item },
        { header: 'Status', value: (x) => x.status },
        { header: 'Purchased', value: (x) => x.purchaseDate },
        { header: 'Cost (PKR)', value: (x) => rupees(x.costMinor) },
        { header: 'Salvage (PKR)', value: (x) => rupees(x.salvageMinor) },
        { header: 'Useful life (months)', value: (x) => x.usefulLifeMonths },
        { header: 'Months used', value: (x) => x.monthsUsed },
        { header: 'Accumulated (PKR)', value: (x) => rupees(x.accumulatedMinor) },
        { header: 'Book value (PKR)', value: (x) => rupees(x.bookValueMinor) },
      ],
      r.rows,
    );
  }

  @RequirePermission('inventory:read')
  @Get('movements/export')
  // os-s8: csv (default) or xlsx via ?format=, the platform export helper
  async movementsCsv(
    @Auth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const r = await this.stock.movements(actorOf(a), { ...moveQ.parse(q), limit: 5000, offset: 0 });
    return sendExport(
      reply,
      formatOf(q),
      'stock-movements',
      [
        { header: 'When', value: (x) => x.at },
        { header: 'Type', value: (x) => x.kind },
        { header: 'Item', value: (x) => x.item },
        { header: 'Place', value: (x) => x.location },
        { header: 'Quantity change', value: (x) => x.qtyDelta },
        { header: 'Unit cost (PKR)', value: (x) => rupees(x.unitCostMinor) },
        { header: 'Note', value: (x) => x.note },
        { header: 'By', value: (x) => x.by },
      ],
      r.rows,
    );
  }
}
