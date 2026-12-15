import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorIn, actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate, month, name, text, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { MAX_MINOR } from '../../fees/application/late-fees.js';
import { sendPdf } from '../../fees/http/fees.controller.js';
import { PayrollConfigService } from '../application/config.service.js';
import { PayrollLoansService } from '../application/loans.service.js';
import { PayrollReportsService } from '../application/reports.service.js';
import { PayrollRunsService } from '../application/runs.service.js';
import { CALCS } from '../domain/calc.js';

const money = z.number().int().min(0).max(MAX_MINOR);
const bps = z.number().int().min(0).max(100_000);
const key = z.string().trim().min(8).max(100);
const campus = uuid.optional();

const component = z.object({
  name,
  kind: z.enum(['earning', 'deduction']),
  calc: z.enum(CALCS),
  amountMinor: money.nullable().optional(),
  bps: bps.nullable().optional(),
  graceUnits: z.number().int().min(0).max(31).optional(),
  taxable: z.boolean().optional(),
  position: z.number().int().min(0).max(1000).optional(),
  active: z.boolean().optional(),
});
const structure = z.object({
  name,
  componentIds: z.array(uuid).max(60),
  active: z.boolean().optional(),
});
const profile = z.object({
  userId: uuid,
  campusId: campus,
  structureId: uuid.nullable().optional(),
  basicMinor: money,
  overrides: z
    .record(
      uuid,
      z.object({ amountMinor: money.nullable().optional(), bps: bps.nullable().optional() }),
    )
    .optional(),
  bankName: text(80).nullable().optional(),
  iban: z.string().trim().max(40).nullable().optional(),
  effectiveFrom: isoDate,
  note: text(300).nullable().optional(),
});
const taxTable = z.object({
  name,
  basis: z.enum(['annual', 'monthly']),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.nullable().optional(),
  active: z.boolean().optional(),
  slabs: z
    .array(
      z.object({
        fromMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
        fixedMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
        bps: z.number().int().min(0).max(10_000),
      }),
    )
    .min(1)
    .max(30),
});
const settings = z.object({
  dayDivisor: z.number().int().min(20).max(31).nullable(),
  payDay: z.number().int().min(1).max(31),
  showPaisa: z.boolean(),
});
const loan = z.object({
  userId: uuid,
  campusId: campus,
  kind: z.enum(['loan', 'advance']),
  label: name,
  principalMinor: money.min(1),
  installments: z.number().int().min(1).max(120),
  startPeriod: month,
  reason: text(300).optional(),
  idempotencyKey: key,
});
const run = z.object({
  period: month,
  campusId: campus,
  kind: z.enum(['regular', 'adjustment']).optional(),
  adjustsRunId: uuid.optional(),
  note: text(300).optional(),
  idempotencyKey: key,
});
const pay = z.object({
  method: z.enum(['cash', 'bank_transfer', 'mobile_wallet', 'cheque', 'other']),
  reference: text(100).optional(),
  paidOn: isoDate,
  idempotencyKey: key,
  slipIds: z.array(uuid).max(1000).optional(),
});
const adjustment = z.object({
  userId: uuid,
  kind: z.enum(['earning', 'deduction']),
  label: name,
  amountMinor: money.min(1),
  reason: z.string().trim().min(3).max(300),
});
const range = z.object({ from: month, to: month, format: z.enum(['json', 'csv']).optional() });
const runList = z.object({
  period: month.optional(),
  status: z.enum(['draft', 'submitted', 'approved', 'paid']).optional(),
  kind: z.enum(['regular', 'adjustment']).optional(),
});

const csv = (reply: FastifyReply, file: string, filename: string) => {
  reply
    .header('content-type', 'text/csv; charset=utf-8')
    .header('content-disposition', `attachment; filename="${filename}"`)
    .header('cache-control', 'no-store');
  return file;
};

/** Payroll (os-s4). Everything here is behind the `payroll` plan feature and payroll:* permissions. */
@RequireFeature('payroll')
@Controller('payroll')
export class PayrollController {
  constructor(
    @Inject(PayrollConfigService) private readonly config: PayrollConfigService,
    @Inject(PayrollRunsService) private readonly runs: PayrollRunsService,
    @Inject(PayrollLoansService) private readonly loans: PayrollLoansService,
    @Inject(PayrollReportsService) private readonly reports: PayrollReportsService,
  ) {}

  // ── Dashboard and configuration ────────────────────────────────────────
  @RequirePermission('payroll:read')
  @Get('dashboard')
  dashboard(@Auth() a: AuthContext) {
    return this.reports.dashboard(actorOf(a));
  }

  @RequirePermission('payroll:read')
  @Get('components')
  components(@Auth() a: AuthContext) {
    return this.config.listComponents(actorOf(a));
  }
  @RequirePermission('payroll:manage')
  @Post('components')
  @HttpCode(201)
  addComponent(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.config.saveComponent(actorOf(a), component.parse(raw));
  }
  @RequirePermission('payroll:manage')
  @Put('components/:id')
  editComponent(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.config.saveComponent(actorOf(a), component.parse(raw), uuid.parse(id));
  }

  @RequirePermission('payroll:read')
  @Get('structures')
  structures(@Auth() a: AuthContext) {
    return this.config.listStructures(actorOf(a));
  }
  @RequirePermission('payroll:manage')
  @Post('structures')
  @HttpCode(201)
  addStructure(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.config.saveStructure(actorOf(a), structure.parse(raw));
  }
  @RequirePermission('payroll:manage')
  @Put('structures/:id')
  editStructure(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.config.saveStructure(actorOf(a), structure.parse(raw), uuid.parse(id));
  }

  @RequirePermission('payroll:read')
  @Get('profiles')
  profiles(@Auth() a: AuthContext) {
    return this.config.profiles(actorOf(a));
  }
  @RequirePermission('payroll:read')
  @Get('profiles/:userId/history')
  history(@Auth() a: AuthContext, @Param('userId') userId: string) {
    return this.config.profileHistory(actorOf(a), uuid.parse(userId));
  }
  @RequirePermission('payroll:manage')
  @Post('profiles')
  @HttpCode(201)
  addProfile(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = profile.parse(raw);
    const campusId = b.campusId ?? a.campusId;
    if (!campusId) throw new AppError('CAMPUS_NOT_SELECTED');
    return this.config.addProfile(actorIn(a, campusId), { ...b, campusId });
  }

  @RequirePermission('payroll:read')
  @Get('tax-tables')
  taxTables(@Auth() a: AuthContext) {
    return this.config.listTaxTables(actorOf(a));
  }
  @RequirePermission('payroll:manage')
  @Post('tax-tables')
  @HttpCode(201)
  addTaxTable(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.config.saveTaxTable(actorOf(a), taxTable.parse(raw));
  }
  @RequirePermission('payroll:manage')
  @Put('tax-tables/:id')
  editTaxTable(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.config.saveTaxTable(actorOf(a), taxTable.parse(raw), uuid.parse(id));
  }

  @RequirePermission('payroll:read')
  @Get('settings')
  getSettings(@Auth() a: AuthContext) {
    return this.config.settings(actorOf(a));
  }
  @RequirePermission('payroll:manage')
  @Put('settings')
  @HttpCode(204)
  async putSettings(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.config.saveSettings(actorOf(a), settings.parse(raw));
  }

  // ── Loans and advances ─────────────────────────────────────────────────
  @RequirePermission('payroll:read')
  @Get('loans')
  listLoans(@Auth() a: AuthContext, @Query() q: unknown) {
    const f = z
      .object({
        userId: uuid.optional(),
        status: z.enum(['active', 'settled', 'cancelled']).optional(),
      })
      .parse(q);
    return this.loans.list(actorOf(a), f);
  }
  @RequirePermission('payroll:read')
  @Get('loans/:id')
  getLoan(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.loans.get(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('payroll:manage')
  @Post('loans')
  @HttpCode(201)
  createLoan(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = loan.parse(raw);
    return this.loans.create(actorIn(a, b.campusId ?? a.campusId), b);
  }
  @RequirePermission('payroll:manage')
  @Post('loans/:id/cancel')
  @HttpCode(204)
  async cancelLoan(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.loans.cancel(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('payroll:manage')
  @Post('loans/:id/skip')
  @HttpCode(201)
  skip(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const b = z
      .object({ installmentId: uuid, reason: z.string().trim().min(3).max(300) })
      .parse(raw);
    return this.loans.requestSkip(actorOf(a), uuid.parse(id), b);
  }
  @RequirePermission('payroll:manage')
  @Post('loans/:id/settle')
  @HttpCode(201)
  settle(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const b = z
      .object({
        mode: z.enum(['deduct', 'cash']),
        period: month.optional(),
        method: z.enum(['cash', 'bank_transfer', 'mobile_wallet', 'cheque', 'other']).optional(),
        reference: text(100).optional(),
        paidOn: isoDate.optional(),
        reason: z.string().trim().min(3).max(300),
      })
      .parse(raw);
    return this.loans.requestSettle(actorOf(a), uuid.parse(id), b);
  }

  // ── Runs ───────────────────────────────────────────────────────────────
  @RequirePermission('payroll:read')
  @Get('runs')
  listRuns(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.runs.list(actorOf(a), runList.parse(q));
  }
  @RequirePermission('payroll:manage')
  @Post('runs')
  @HttpCode(201)
  createRun(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = run.parse(raw);
    return this.runs.create(actorIn(a, b.campusId ?? a.campusId), b);
  }
  @RequirePermission('payroll:read')
  @Get('runs/:id')
  getRun(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.runs.get(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('payroll:manage')
  @Post('runs/:id/recalculate')
  @HttpCode(204)
  async recalc(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.runs.recalculate(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('payroll:manage')
  @Delete('runs/:id')
  @HttpCode(204)
  async discard(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.runs.discard(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('payroll:manage')
  @Post('runs/:id/submit')
  @HttpCode(204)
  async submit(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.runs.submit(actorOf(a), uuid.parse(id));
  }
  @RequirePermission('payroll:manage')
  @Post('runs/:id/pay')
  @HttpCode(200)
  payRun(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.runs.pay(actorOf(a), uuid.parse(id), pay.parse(raw));
  }
  @RequirePermission('payroll:manage')
  @Post('runs/:id/adjustments')
  @HttpCode(201)
  addAdjustment(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.runs.addAdjustment(actorOf(a), uuid.parse(id), adjustment.parse(raw));
  }
  @RequirePermission('payroll:manage')
  @Delete('runs/:id/adjustments/:lineId')
  @HttpCode(204)
  async removeAdjustment(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('lineId') lineId: string,
  ) {
    await this.runs.removeAdjustment(actorOf(a), uuid.parse(id), uuid.parse(lineId));
  }
  @RequirePermission('payroll:read')
  @Get('runs/:id/slips/:slipId')
  slip(@Auth() a: AuthContext, @Param('id') id: string, @Param('slipId') slipId: string) {
    return this.runs.slip(actorOf(a), uuid.parse(id), uuid.parse(slipId));
  }
  @RequirePermission('payroll:read')
  @Get('runs/:id/slips/:slipId/pdf')
  async slipPdf(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('slipId') slipId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return sendPdf(
      reply,
      await this.runs.slipPdf(actorOf(a), uuid.parse(slipId), false, uuid.parse(id)),
    );
  }
  @RequirePermission('payroll:manage')
  @Get('runs/:id/bank-file')
  async bankFile(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = await this.runs.bankFile(actorOf(a), uuid.parse(id));
    reply.header('x-skipped-no-account', String(f.skipped));
    return csv(reply, f.file, f.name);
  }
  @RequirePermission('payroll:read')
  @Get('runs/:id/register')
  async register(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = await this.runs.register(actorOf(a), uuid.parse(id));
    reply
      .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', `attachment; filename="${f.name}"`)
      .header('cache-control', 'no-store');
    return f.file;
  }

  // ── Reports ────────────────────────────────────────────────────────────
  @RequirePermission('payroll:read')
  @Get('reports/cost')
  async cost(
    @Auth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = range.parse(q);
    if (f.format === 'csv')
      return csv(reply, await this.reports.costCsv(actorOf(a), f), 'payroll-cost.csv');
    return this.reports.cost(actorOf(a), f);
  }
  @RequirePermission('payroll:read')
  @Get('reports/components')
  async componentTotals(
    @Auth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = range.parse(q);
    if (f.format === 'csv')
      return csv(reply, await this.reports.componentsCsv(actorOf(a), f), 'payroll-components.csv');
    return this.reports.components(actorOf(a), f);
  }
  @RequirePermission('payroll:read')
  @Get('reports/loans')
  async loansReport(
    @Auth() a: AuthContext,
    @Query() q: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = z.object({ format: z.enum(['json', 'csv']).optional() }).parse(q);
    if (f.format === 'csv')
      return csv(reply, await this.reports.loansCsv(actorOf(a)), 'payroll-loans.csv');
    return this.reports.loansOutstanding(actorOf(a));
  }
}
