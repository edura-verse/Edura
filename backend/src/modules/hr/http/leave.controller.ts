import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate, name, text, uuid } from '../../academics/http/schemas.js';
import { LeaveService } from '../application/leave.service.js';

const halves = z
  .number()
  .min(0)
  .max(366)
  .refine((n) => n * 2 === Math.floor(n * 2), 'whole or half days only');
const type = z.object({
  name,
  paid: z.boolean(),
  annualDays: halves.nullish().transform((v) => v ?? null),
  carryForwardMax: halves,
  halfDayAllowed: z.boolean(),
  documentAfterDays: z
    .number()
    .int()
    .min(0)
    .max(365)
    .nullish()
    .transform((v) => v ?? null),
});
const apply = z.object({
  leaveTypeId: uuid,
  from: isoDate,
  to: isoDate,
  halfDay: z.boolean().default(false),
  reason: text(500).optional(),
  documentFileId: uuid.optional(),
  idempotencyKey: uuid,
});
const decide = z.object({ decision: z.enum(['approve', 'reject']), note: text(300).optional() });
const year = z.coerce.number().int().min(2000).max(2100);
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(25);
const listQ = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
  userId: uuid.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  page,
  pageSize,
});
const rangeQ = z.object({ from: isoDate, to: isoDate }).refine((r) => r.to >= r.from, 'to < from');
const adjust = z.object({
  userId: uuid,
  leaveTypeId: uuid,
  year,
  days: z
    .number()
    .min(-366)
    .max(366)
    .refine((n) => n !== 0 && n * 2 === Math.floor(n * 2), 'whole or half days, not zero'),
  note: text(300).min(3),
});

/** The actor the approvals engine wants: who they are plus what they may do right now. */
const approvalActor = (a: AuthContext) => ({ ...actorOf(a), permissions: a.permissions });

/** Anyone on staff applies for leave; a student or guardian does not. */
function staffOnly(a: AuthContext) {
  if (!a.roles.some((r) => r !== 'student' && r !== 'guardian'))
    throw new AppError('AUTHZ_PERMISSION_DENIED');
}

const thisYear = () =>
  Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric' }).format(
      new Date(),
    ),
  );

/** Leave is on every plan: no plan feature on these routes. */
@Controller('leave')
export class LeaveController {
  constructor(@Inject(LeaveService) private readonly leave: LeaveService) {}

  @RequirePermission('leave:approve')
  @Get('types')
  types(@Auth() a: AuthContext) {
    return this.leave.types(actorOf(a), true);
  }

  @RequirePermission('hr:manage')
  @Post('types')
  @HttpCode(201)
  createType(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.leave.createType(actorOf(a), type.parse(raw));
  }

  @RequirePermission('hr:manage')
  @Post('types/standard')
  @HttpCode(200)
  standardTypes(@Auth() a: AuthContext) {
    return this.leave.addStandardTypes(actorOf(a));
  }

  @RequirePermission('hr:manage')
  @Put('types/:id')
  @HttpCode(204)
  async updateType(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.leave.updateType(actorOf(a), uuid.parse(id), type.parse(raw));
  }

  @RequirePermission('hr:manage')
  @Post('types/:id/archive')
  @HttpCode(204)
  async archiveType(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.leave.setTypeArchived(actorOf(a), uuid.parse(id), true);
  }

  @RequirePermission('hr:manage')
  @Post('types/:id/restore')
  @HttpCode(204)
  async restoreType(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.leave.setTypeArchived(actorOf(a), uuid.parse(id), false);
  }

  @RequirePermission('leave:approve')
  @Get('applications')
  list(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.leave.list(actorOf(a), listQ.parse(q));
  }

  @RequirePermission('leave:approve')
  @Post('applications/:id/decide')
  @HttpCode(200)
  decide(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const b = decide.parse(raw);
    return this.leave.decide(approvalActor(a), uuid.parse(id), b.decision, b.note);
  }

  /** An approver cancels any pending or approved leave in their campus; days are given back. */
  @RequirePermission('leave:approve')
  @Post('applications/:id/cancel')
  @HttpCode(200)
  cancel(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.leave.cancel(approvalActor(a), uuid.parse(id), true);
  }

  @RequirePermission('leave:approve')
  @Get('calendar')
  calendar(@Auth() a: AuthContext, @Query() q: unknown) {
    const r = rangeQ.parse(q);
    return this.leave.calendar(actorOf(a), r.from, r.to);
  }

  @RequirePermission('leave:approve')
  @Get('report')
  report(@Auth() a: AuthContext, @Query() q: unknown) {
    const r = rangeQ.parse(q);
    return this.leave.absenceReport(actorOf(a), r.from, r.to);
  }

  @RequirePermission('hr:read')
  @Get('balances')
  allBalances(@Auth() a: AuthContext, @Query('year') y?: string) {
    return this.leave.allBalances(actorOf(a), y ? year.parse(y) : thisYear());
  }

  @RequirePermission('leave:approve')
  @Get('balances/:userId')
  balances(@Auth() a: AuthContext, @Param('userId') userId: string, @Query('year') y?: string) {
    return this.leave.balances(actorOf(a), uuid.parse(userId), y ? year.parse(y) : thisYear());
  }

  @RequirePermission('hr:manage')
  @Post('adjustments')
  @HttpCode(204)
  async adjust(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.leave.adjust(actorOf(a), adjust.parse(raw));
  }
}

/** A staff member's own leave: types, balance, applications. Scoped to the signed-in person. */
@Controller('me/leave')
export class MyLeaveController {
  constructor(@Inject(LeaveService) private readonly leave: LeaveService) {}

  @SessionOnly()
  @Get('types')
  types(@Auth() a: AuthContext) {
    staffOnly(a);
    return this.leave.types(actorOf(a));
  }

  @SessionOnly()
  @Get('balance')
  balance(@Auth() a: AuthContext, @Query('year') y?: string) {
    staffOnly(a);
    return this.leave.balances(actorOf(a), a.userId, y ? year.parse(y) : thisYear());
  }

  @SessionOnly()
  @Get('applications')
  mine(@Auth() a: AuthContext) {
    staffOnly(a);
    return this.leave.mine(actorOf(a));
  }

  @SessionOnly()
  @Post('applications')
  @HttpCode(201)
  apply(@Auth() a: AuthContext, @Body() raw: unknown) {
    staffOnly(a);
    return this.leave.apply(actorOf(a), apply.parse(raw), a.roles.includes('owner'));
  }

  @SessionOnly()
  @Post('applications/:id/cancel')
  @HttpCode(200)
  cancel(@Auth() a: AuthContext, @Param('id') id: string) {
    staffOnly(a);
    return this.leave.cancel(approvalActor(a), uuid.parse(id), false);
  }

  /** A supporting document (a medical certificate): raw bytes, an image or a PDF. */
  @SessionOnly()
  @Post('documents')
  @HttpCode(201)
  upload(@Auth() a: AuthContext, @Body() body: unknown, @Query('name') n?: string) {
    staffOnly(a);
    if (!Buffer.isBuffer(body) || body.length === 0) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    return this.leave.uploadDocument(actorOf(a), text(200).optional().parse(n) ?? 'document', body);
  }
}
