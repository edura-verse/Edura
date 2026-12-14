import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  Public,
  RequirePermission,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { buildXlsx } from '../../../platform/export/xlsx.js';
import { isoDate } from '../../../platform/http/iso-date.js';
import { CommunicationsService } from '../../communications/application/communications.service.js';
import { ConcessionsService } from '../application/concessions.service.js';
import { FeeReportsService } from '../application/fee-reports.service.js';
import { MAX_MINOR } from '../application/late-fees.js';
import { OnlinePaymentsService } from '../application/online-payments.service.js';
import { ReconciliationService } from '../application/reconciliation.service.js';
import { type Cell, toCsv } from '../domain/export.js';
import { DATE_FORMATS } from '../domain/statement.js';

const id = z.string().uuid();
const paging = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
const defaulters = paging.extend({
  classId: id.optional(),
  campusId: id.optional(),
  headId: id.optional(),
  minDays: z.coerce.number().int().min(1).max(3650).optional(),
  format: z.enum(['csv', 'xlsx']).optional(),
});
const range = z.object({ from: isoDate, to: isoDate });
const collection = range.extend({
  by: z.enum(['class', 'campus', 'head']).default('class'),
  format: z.enum(['csv', 'xlsx']).optional(),
});
const mapping = z.object({
  dateFormat: z.enum(DATE_FORMATS as [string, ...string[]]),
  date: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(80),
  reference: z.string().trim().max(80).nullish(),
  credit: z.string().trim().min(1).max(80),
});
const upload = z.object({
  filename: z.string().trim().min(1).max(200),
  csv: z
    .string()
    .min(10)
    .max(2 * 1024 * 1024),
  mapping: mapping.optional(),
  saveMapping: z.boolean().optional(),
});

/** Sends a report as a CSV or an Excel download. Cells that look like formulas are neutralised. */
function sendTable(
  reply: FastifyReply,
  name: string,
  rows: Cell[][],
  format: 'csv' | 'xlsx',
): Buffer | string {
  reply.header('cache-control', 'no-store');
  if (format === 'xlsx') {
    reply
      .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', `attachment; filename="${name}.xlsx"`);
    return buildXlsx(name.slice(0, 31), rows);
  }
  reply
    .header('content-type', 'text/csv; charset=utf-8')
    .header('content-disposition', `attachment; filename="${name}.csv"`);
  return toCsv(rows);
}

/** Defaulters, collection reports, the day book, bank statement matching and the payment gateway. */
@Controller()
export class FeeReportsController {
  constructor(
    @Inject(ConcessionsService) private readonly settings: ConcessionsService,
    @Inject(FeeReportsService) private readonly reports: FeeReportsService,
    @Inject(ReconciliationService) private readonly recon: ReconciliationService,
    @Inject(OnlinePaymentsService) private readonly online: OnlinePaymentsService,
    @Inject(CommunicationsService) private readonly comms: CommunicationsService,
  ) {}

  @RequirePermission('finance:read')
  @Get('fees/reports/defaulters')
  async defaulters(
    @Auth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = defaulters.parse(q);
    if (!f.format) return this.reports.defaulters(actorOf(a), f);
    return sendTable(
      reply,
      'defaulters',
      await this.reports.defaultersTable(actorOf(a), f),
      f.format,
    );
  }

  /** In-app reminders to the guardians of the chosen students (those that still owe something overdue). */
  @RequirePermission('finance:manage')
  @Post('fees/reports/defaulters/remind')
  @HttpCode(200)
  async remind(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = z.object({ studentUserIds: z.array(id).min(1).max(1000) }).parse(raw);
    const actor = actorOf(a);
    const ids = await this.reports.visibleStudents(actor, b.studentUserIds);
    return ids.length ? this.comms.feeReminders(actor, undefined, ids) : { vouchers: 0, sent: 0 };
  }

  @RequirePermission('finance:read')
  @Get('fees/reports/collection')
  async collection(
    @Auth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = collection.parse(q);
    if (!f.format) return this.reports.collection(actorOf(a), f);
    return sendTable(
      reply,
      `collection-by-${f.by}`,
      await this.reports.collectionTable(actorOf(a), f),
      f.format,
    );
  }

  @RequirePermission('finance:read')
  @Get('fees/reports/day-book')
  async dayBook(
    @Auth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = range.extend({ format: z.enum(['csv', 'xlsx']).optional() }).parse(q);
    if (!f.format) return this.reports.dayBook(actorOf(a), f);
    return sendTable(reply, 'day-book', await this.reports.dayBookTable(actorOf(a), f), f.format);
  }

  // ── Bank statement reconciliation ──
  @RequirePermission('finance:read')
  @Get('fees/reconciliation/mapping')
  mapping(@Auth() a: AuthContext) {
    return this.recon.mapping(actorOf(a));
  }

  @RequirePermission('finance:manage')
  @Post('fees/reconciliation/statements')
  @HttpCode(201)
  upload(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = upload.parse(raw);
    return this.recon.upload(actorOf(a), {
      ...b,
      mapping: b.mapping && ({ ...b.mapping, reference: b.mapping.reference ?? null } as never),
    });
  }

  @RequirePermission('finance:read')
  @Get('fees/reconciliation/statements')
  statements(@Auth() a: AuthContext) {
    return this.recon.statements(actorOf(a));
  }

  @RequirePermission('finance:read')
  @Get('fees/reconciliation/statements/:id')
  lines(@Auth() a: AuthContext, @Param('id') sid: string, @Query() q: unknown) {
    const f = paging
      .extend({
        status: z.enum(['unmatched', 'suggested', 'ambiguous', 'confirmed', 'ignored']).optional(),
      })
      .parse(q);
    return this.recon.lines(actorOf(a), id.parse(sid), f);
  }

  @RequirePermission('finance:read')
  @Get('fees/reconciliation/lines/:id/candidates')
  candidates(@Auth() a: AuthContext, @Param('id') lid: string) {
    return this.recon.candidates(actorOf(a), id.parse(lid));
  }

  @RequirePermission('finance:manage')
  @Post('fees/reconciliation/lines/:id/confirm')
  @HttpCode(200)
  confirm(@Auth() a: AuthContext, @Param('id') lid: string, @Body() raw: unknown) {
    return this.recon.confirm(
      actorOf(a),
      id.parse(lid),
      z.object({ paymentId: id.optional() }).parse(raw ?? {}).paymentId,
    );
  }

  @RequirePermission('finance:manage')
  @Post('fees/reconciliation/lines/:id/ignore')
  @HttpCode(204)
  async ignore(@Auth() a: AuthContext, @Param('id') lid: string) {
    await this.recon.ignore(actorOf(a), id.parse(lid));
  }

  // ── Large-adjustment threshold (who approves is set in Approval Rules) ──
  @RequirePermission('finance:read')
  @Get('fees/adjustment-threshold')
  threshold(@Auth() a: AuthContext) {
    return this.settings.adjustmentThreshold(actorOf(a));
  }

  @RequirePermission('finance:manage')
  @Put('fees/adjustment-threshold')
  @HttpCode(204)
  async setThreshold(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({ thresholdMinor: z.number().int().min(1).max(MAX_MINOR).nullable() })
      .parse(raw);
    await this.settings.setAdjustmentThreshold(actorOf(a), b.thresholdMinor);
  }

  // ── Payment gateway ──
  @RequirePermission('settings:manage')
  @Get('fees/gateway')
  gateway(@Auth() a: AuthContext) {
    return this.online.settings(actorOf(a));
  }

  @RequirePermission('settings:manage')
  @Put('fees/gateway')
  @HttpCode(204)
  async setGateway(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.online.setSettings(
      actorOf(a),
      z
        .object({ provider: z.string().trim().min(2).max(30).nullable(), enabled: z.boolean() })
        .parse(raw),
    );
  }

  /** Stores one provider credential (encrypted, audited, never shown again). */
  @RequirePermission('settings:manage')
  @Put('fees/gateway/credentials')
  @HttpCode(204)
  async setCredential(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({
        provider: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
        keyName: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/),
        value: z.string().min(1).max(4096),
      })
      .parse(raw);
    await this.online.setCredential(actorOf(a), b.provider, b.keyName, b.value);
  }

  @RequirePermission('finance:read')
  @Get('fees/online-payments')
  onlinePayments(@Auth() a: AuthContext) {
    return this.online.list(actorOf(a));
  }

  /** The provider's notification. Public by design: it is believed only after its signature checks out. */
  @Public()
  @Post('payments/webhooks/:provider/:institutionId')
  @HttpCode(200)
  webhook(
    @Param('provider') provider: string,
    @Param('institutionId') institutionId: string,
    @Req() req: FastifyRequest,
  ) {
    const raw = (req as FastifyRequest & { rawBody?: Buffer }).rawBody;
    if (
      !raw ||
      !/^[a-z][a-z0-9_]{1,30}$/.test(provider) ||
      !z.uuid().safeParse(institutionId).success
    )
      throw new AppError('PAYMENT_WEBHOOK_REJECTED');
    return this.online.handleWebhook(provider, institutionId, { headers: req.headers, body: raw });
  }
}
