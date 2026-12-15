import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { isoDate } from '../../../platform/http/iso-date.js';
import { FinanceService } from '../../finance/application/finance.service.js';
import { CollectionsService } from '../application/collections.service.js';
import { ConcessionsService } from '../application/concessions.service.js';
import { FeeHeadsService } from '../application/fee-heads.service.js';
import { MAX_MINOR } from '../application/late-fees.js';
import { ReceiptsService } from '../application/receipts.service.js';
import { RequestsService } from '../application/requests.service.js';
import { sendPdf } from './fees.controller.js';

const id = z.string().uuid();
const key = z.string().uuid().optional();
const minor = z.number().int().min(1).max(MAX_MINOR);
const METHODS = ['cash', 'bank_transfer', 'mobile_wallet', 'cheque', 'other'] as const;
const KINDS = [
  'monthly',
  'annual',
  'admission',
  'registration',
  'exam',
  'transport',
  'other',
] as const;
const no = z.coerce.number().int().min(1).max(MAX_MINOR);
const head = z.object({
  name: z.string().trim().min(2).max(60),
  kind: z.enum(KINDS).default('other'),
  taxable: z.boolean().default(false),
});
const concession = z
  .object({
    studentUserId: id,
    feeHeadId: id.optional(),
    kind: z.enum(['scholarship', 'discount', 'concession']),
    // One of: basis points of each voucher (1250 = 12.50%), or a fixed amount off each voucher.
    bps: z.number().int().min(1).max(10_000).optional(),
    fixedMinor: minor.optional(),
    fromDate: isoDate,
    toDate: isoDate.optional(),
    reason: z.string().trim().min(3).max(300),
  })
  .refine((c) => Boolean(c.bps) !== Boolean(c.fixedMinor), {
    message: 'give a percentage or a fixed amount, not both',
  })
  .refine((c) => !c.toDate || c.toDate >= c.fromDate, {
    message: 'the end date is before the start date',
  });
const sibling = z.object({
  enabled: z.boolean(),
  secondBps: z.number().int().min(0).max(10_000),
  thirdBps: z.number().int().min(0).max(10_000),
  headId: id.nullable(),
});
const collect = z.object({
  amountMinor: minor,
  receivedOn: isoDate,
  method: z.enum(METHODS),
  reference: z.string().trim().max(80).optional(),
  idempotencyKey: key,
});
const split = z.object({
  dueDates: z.array(isoDate).min(2).max(12),
  amountsMinor: z.array(minor).min(2).max(12).optional(),
  idempotencyKey: key,
});
const refund = z.object({
  amountMinor: minor,
  method: z.enum(METHODS),
  reference: z.string().trim().max(80).optional(),
  reason: z.string().trim().min(3).max(300),
  refundedOn: isoDate,
  idempotencyKey: key,
});
const receiptQuery = z.object({
  studentUserId: id.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

/** Fee heads, standing concessions, installments, collection, refunds and receipts. No plan feature gates any of it: fees are core. */
@Controller()
export class CollectionsController {
  constructor(
    @Inject(FeeHeadsService) private readonly heads: FeeHeadsService,
    @Inject(ConcessionsService) private readonly concessions: ConcessionsService,
    @Inject(CollectionsService) private readonly collections: CollectionsService,
    @Inject(RequestsService) private readonly requests: RequestsService,
    @Inject(ReceiptsService) private readonly receipts: ReceiptsService,
    @Inject(FinanceService) private readonly finance: FinanceService,
  ) {}

  // ── Fee heads ──
  @RequirePermission('fees:read')
  @Get('fees/heads')
  listHeads(@Auth() a: AuthContext) {
    return this.heads.list(actorOf(a));
  }

  @RequirePermission('fees:manage')
  @Post('fees/heads')
  @HttpCode(201)
  createHead(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.heads.create(actorOf(a), head.parse(raw));
  }

  @RequirePermission('fees:manage')
  @Patch('fees/heads/:id')
  @HttpCode(204)
  async updateHead(@Auth() a: AuthContext, @Param('id') hid: string, @Body() raw: unknown) {
    await this.heads.update(
      actorOf(a),
      id.parse(hid),
      head.partial().extend({ active: z.boolean().optional() }).parse(raw),
    );
  }

  // ── Concessions and the sibling rule ──
  @RequirePermission('fees:read')
  @Get('fees/concessions')
  listConcessions(@Auth() a: AuthContext, @Query('studentUserId') s?: string) {
    return this.concessions.list(actorOf(a), s ? id.parse(s) : undefined);
  }

  @RequirePermission('fees:manage')
  @Post('fees/concessions')
  @HttpCode(201)
  createConcession(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.concessions.create(actorOf(a), concession.parse(raw));
  }

  @RequirePermission('fees:manage')
  @Post('fees/concessions/:id/end')
  @HttpCode(204)
  async endConcession(@Auth() a: AuthContext, @Param('id') cid: string) {
    await this.concessions.end(actorOf(a), id.parse(cid));
  }

  @RequirePermission('fees:read')
  @Get('fees/sibling-rule')
  siblingRule(@Auth() a: AuthContext) {
    return this.concessions.siblingRule(actorOf(a));
  }

  @RequirePermission('fees:manage')
  @Put('fees/sibling-rule')
  @HttpCode(204)
  async setSiblingRule(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.concessions.setSiblingRule(actorOf(a), sibling.parse(raw));
  }

  // ── Collect for a student (allocation), installments ──
  @RequirePermission('fees:manage')
  @Post('fees/students/:id/collect/preview')
  @HttpCode(200)
  preview(@Auth() a: AuthContext, @Param('id') sid: string, @Body() raw: unknown) {
    return this.collections.preview(
      actorOf(a),
      id.parse(sid),
      z.object({ amountMinor: minor }).parse(raw).amountMinor,
    );
  }

  @RequirePermission('fees:manage')
  @Post('fees/students/:id/collect')
  @HttpCode(201)
  collect(@Auth() a: AuthContext, @Param('id') sid: string, @Body() raw: unknown) {
    return this.collections.collect(actorOf(a), id.parse(sid), collect.parse(raw));
  }

  @RequirePermission('fees:manage')
  @Post('fees/vouchers/:id/installments')
  @HttpCode(201)
  split(@Auth() a: AuthContext, @Param('id') vid: string, @Body() raw: unknown) {
    return this.collections.split(actorOf(a), id.parse(vid), split.parse(raw));
  }

  // ── Refunds and requests waiting for approval ──
  @RequirePermission('finance:manage')
  @Post('fees/vouchers/:id/refunds')
  @HttpCode(201)
  requestRefund(@Auth() a: AuthContext, @Param('id') vid: string, @Body() raw: unknown) {
    return this.requests.requestRefund(actorOf(a), id.parse(vid), refund.parse(raw));
  }

  @RequirePermission('finance:read')
  @Get('fees/requests')
  listRequests(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.requests.list(
      actorOf(a),
      z
        .object({
          kind: z.enum(['refund', 'adjustment']).optional(),
          status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
        })
        .parse(q),
    );
  }

  @RequirePermission('finance:manage')
  @Post('fees/requests/:id/cancel')
  @HttpCode(204)
  async cancelRequest(@Auth() a: AuthContext, @Param('id') rid: string) {
    await this.requests.cancel(actorOf(a), id.parse(rid));
  }

  // ── Receipts ──
  @RequirePermission('fees:read')
  @Get('fees/receipts')
  listReceipts(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.receipts.list(actorOf(a), receiptQuery.parse(q));
  }

  @RequirePermission('fees:read')
  @Get('fees/receipts/:no')
  receipt(@Auth() a: AuthContext, @Param('no') n: string) {
    return this.receipts.byNo(actorOf(a), no.parse(n));
  }

  @RequirePermission('fees:read')
  @Get('fees/receipts/:no/pdf')
  async receiptPdf(
    @Auth() a: AuthContext,
    @Param('no') n: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return sendPdf(reply, await this.receipts.pdf(actorOf(a), no.parse(n)));
  }

  /**
   * A receipt by payment id (the old web link). It used to sit in the finance controller, which is
   * gated by the `finance` plan feature, so Basic-plan organizations could not open receipts at all.
   * Receipts are fees, and fees are core on every plan.
   */
  @RequirePermission('fees:read')
  @Get('finance/receipts/:id')
  legacyReceipt(@Auth() a: AuthContext, @Param('id') pid: string) {
    return this.finance.receipt(actorOf(a), id.parse(pid));
  }
}
