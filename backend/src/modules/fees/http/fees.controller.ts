import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { FeesService } from '../application/fees.service.js';

const id = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
// Whole rupees on the wire, stored as paisa (minor units).
const rupees = z.number().int().min(1).max(10_000_000);
const createBody = z
  .object({
    title: z.string().trim().min(2).max(120),
    amountPkr: rupees,
    dueOn: isoDate,
    studentUserIds: z.array(id).min(1).max(1000).optional(),
    allActive: z.boolean().optional(),
  })
  .refine((b) => Boolean(b.allActive) !== Boolean(b.studentUserIds), {
    message: 'choose students, or all active students',
  });
const payBody = z.object({
  amountPkr: rupees,
  receivedOn: isoDate,
  method: z.enum(['cash', 'bank_transfer', 'mobile_wallet', 'cheque', 'other']),
  reference: z.string().trim().max(80).optional(),
});

const actor = (a: AuthContext) => ({ institutionId: a.institutionId as string, userId: a.userId });

@Controller('fees')
export class FeesController {
  constructor(@Inject(FeesService) private readonly fees: FeesService) {}

  @RequirePermission('fees:read')
  @Get('vouchers')
  list(@Auth() a: AuthContext) {
    return this.fees.list(actor(a));
  }

  @RequirePermission('fees:manage')
  @Post('vouchers')
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = createBody.parse(raw);
    return this.fees.create(actor(a), {
      title: b.title,
      amountMinor: b.amountPkr * 100,
      dueOn: b.dueOn,
      studentUserIds: b.studentUserIds,
      allActive: b.allActive,
    });
  }

  @RequirePermission('fees:read')
  @Get('vouchers/:id')
  get(@Auth() a: AuthContext, @Param('id') vid: string) {
    return this.fees.get(actor(a), id.parse(vid));
  }

  @RequirePermission('fees:manage')
  @Post('vouchers/:id/payments')
  @HttpCode(201)
  pay(@Auth() a: AuthContext, @Param('id') vid: string, @Body() raw: unknown) {
    const b = payBody.parse(raw);
    return this.fees.pay(actor(a), id.parse(vid), {
      amountMinor: b.amountPkr * 100,
      receivedOn: b.receivedOn,
      method: b.method,
      reference: b.reference,
    });
  }
}
