import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { isoDate, name, text, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { FinanceService, MAX_MINOR } from '../application/finance.service.js';

const money = z.number().int().min(1).max(MAX_MINOR); // paisa, up to PKR 21,474,836.47 (int4)
const structure = z
  .object({
    name,
    kind: z.enum(['monthly', 'annual', 'admission', 'registration', 'exam', 'transport', 'other']),
    amountMinor: money,
    classId: uuid.optional(),
    studentUserId: uuid.optional(),
  })
  .refine((s) => !(s.classId && s.studentUserId), {
    message: 'choose a class or a student, not both',
  });
const generate = z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), dueOn: isoDate });
const adjustment = z.object({
  kind: z.enum([
    'scholarship',
    'discount',
    'sibling_discount',
    'concession',
    'waiver',
    'late_fee',
    'custom',
  ]),
  amountMinor: z
    .number()
    .int()
    .refine((n) => n !== 0 && Math.abs(n) <= MAX_MINOR, 'must be a non-zero amount'),
  reason: z.string().trim().min(3).max(300),
});
const lateFees = z.object({
  amountMinor: money,
  reason: z.string().trim().min(3).max(300).default('Late payment fee'),
});
const ledger = z.object({
  kind: z.enum(['income', 'expense']),
  category: name,
  amountMinor: money,
  onDate: isoDate,
  reference: text(100).optional(),
  note: text(500).optional(),
  attachmentRef: text(300).optional(),
});
const range = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  kind: z.enum(['income', 'expense']).optional(),
});

@RequireFeature('finance')
@Controller('finance')
export class FinanceController {
  constructor(@Inject(FinanceService) private readonly svc: FinanceService) {}

  @RequirePermission('finance:read')
  @Get('overview')
  overview(@Auth() a: AuthContext) {
    return this.svc.overview(actorOf(a));
  }

  @RequirePermission('finance:read')
  @Get('collectors')
  collectors(@Auth() a: AuthContext, @Query() q: unknown) {
    const r = range.parse(q);
    return this.svc.collectors(actorOf(a), { from: r.from, to: r.to });
  }

  @RequirePermission('finance:read')
  @Get('structures')
  structures(@Auth() a: AuthContext) {
    return this.svc.listStructures(actorOf(a));
  }

  @RequirePermission('finance:manage')
  @Post('structures')
  @HttpCode(201)
  createStructure(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createStructure(actorOf(a), structure.parse(raw));
  }

  @RequirePermission('finance:manage')
  @Patch('structures/:id')
  @HttpCode(204)
  async toggle(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.setStructureActive(
      actorOf(a),
      uuid.parse(id),
      z.object({ active: z.boolean() }).parse(raw).active,
    );
  }

  @RequirePermission('finance:manage')
  @Post('structures/:id/generate')
  @HttpCode(200)
  generate(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.svc.generate(actorOf(a), uuid.parse(id), generate.parse(raw));
  }

  @RequirePermission('finance:read')
  @Get('adjustments')
  adjustments(@Auth() a: AuthContext, @Query('voucherId') voucherId?: string) {
    return this.svc.listAdjustments(actorOf(a), voucherId ? uuid.parse(voucherId) : undefined);
  }

  @RequirePermission('finance:manage')
  @Post('vouchers/:id/adjustments')
  @HttpCode(201)
  adjust(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.svc.adjust(actorOf(a), uuid.parse(id), adjustment.parse(raw));
  }

  @RequirePermission('finance:manage')
  @Post('late-fees')
  @HttpCode(200)
  late(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = lateFees.parse(raw);
    return this.svc.applyLateFees(actorOf(a), b.amountMinor, b.reason);
  }

  @RequirePermission('finance:read')
  @Get('ledger')
  ledger(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.listLedger(actorOf(a), range.parse(q));
  }

  @RequirePermission('finance:read')
  @Get('ledger/export')
  @Header('content-type', 'text/csv; charset=utf-8')
  @Header('content-disposition', 'attachment; filename="ledger.csv"')
  export(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.ledgerCsv(actorOf(a), range.parse(q));
  }

  @RequirePermission('finance:manage')
  @Post('ledger')
  @HttpCode(201)
  addLedger(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.addLedger(actorOf(a), ledger.parse(raw));
  }

  @RequirePermission('finance:manage')
  @Post('ledger/:id/void')
  @HttpCode(204)
  async voidEntry(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.voidLedger(
      actorOf(a),
      uuid.parse(id),
      z.object({ reason: z.string().trim().min(3).max(300) }).parse(raw).reason,
    );
  }

  @RequirePermission('fees:read')
  @Get('receipts/:id')
  receipt(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.receipt(actorOf(a), uuid.parse(id));
  }
}
