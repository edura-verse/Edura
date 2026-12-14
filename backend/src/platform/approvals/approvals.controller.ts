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
import { Auth, type AuthContext, RequirePermission, SessionOnly } from '../authz/access.js';
import { actorOf } from '../authz/actor.js';
import { PERMISSIONS } from '../authz/permissions.js';
import { type ExportColumn, sendExport } from '../export/table-export.js';
import { parseList } from '../http/list-query.js';
import { APPROVAL_LIST, ApprovalsService, type ApprovalView } from './approvals.service.js';
import { type ApprovalActor } from './engine.js';
import type { ApprovalStatus } from './registry.js';

const uuid = z.uuid();
const actor = (a: AuthContext): ApprovalActor => ({ ...actorOf(a), permissions: a.permissions });
const note = z.object({ note: z.string().trim().max(500).optional() });
const reason = z.object({ reason: z.string().trim().min(3).max(500) });
const filters = {
  kind: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,40}$/)
    .optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
};
const view = z.enum(['queue', 'mine', 'history']).default('queue');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const delegation = z.object({ toUserId: uuid, fromDate: date, toDate: date });

type Item = Awaited<ReturnType<ApprovalsService['list']>>['items'][number];
const COLS: ExportColumn<Item>[] = [
  { header: 'Request', value: (r) => r.summary },
  { header: 'Type', value: (r) => r.kindTitle },
  { header: 'Amount (PKR)', value: (r) => (r.amountMinor === null ? null : r.amountMinor / 100) },
  { header: 'Status', value: (r) => r.status },
  { header: 'Requested by', value: (r) => r.requester },
  { header: 'Requested', value: (r) => r.createdAt.slice(0, 10) },
  { header: 'Decided', value: (r) => r.decidedAt?.slice(0, 10) ?? '' },
];

/**
 * Approvals are available on every plan (spec D1), so no @RequireFeature. Who may decide what is
 * decided by the request's step permission inside the engine, not by a route permission.
 */
@Controller('approvals')
export class ApprovalsController {
  constructor(@Inject(ApprovalsService) private readonly svc: ApprovalsService) {}

  @SessionOnly()
  @Get()
  async list(
    @Auth() a: AuthContext,
    @Query() q: Record<string, unknown>,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const p = parseList<{ kind?: string; status?: ApprovalStatus }>(q, {
      ...APPROVAL_LIST,
      filters,
    });
    const page = await this.svc.list(actor(a), view.parse(q.view), p);
    return p.format ? sendExport(reply, p.format, 'approvals', COLS, page.items) : page;
  }

  // Static routes before ':id'.
  @RequirePermission('approvals:manage')
  @Get('rules')
  rules(@Auth() a: AuthContext) {
    return this.svc.rules(actor(a));
  }

  /** Every permission a step may name (for the Approval Rules form). */
  @RequirePermission('approvals:manage')
  @Get('rules/permissions')
  permissions() {
    return PERMISSIONS;
  }

  @RequirePermission('approvals:manage')
  @Put('rules/:kind')
  saveRule(@Auth() a: AuthContext, @Param('kind') kind: string, @Body() raw: unknown) {
    return this.svc.saveRule(actor(a), kind, raw);
  }

  @RequirePermission('approvals:manage')
  @Delete('rules/:kind')
  resetRule(@Auth() a: AuthContext, @Param('kind') kind: string) {
    return this.svc.resetRule(actor(a), kind);
  }

  @SessionOnly()
  @Get('delegations')
  delegations(@Auth() a: AuthContext) {
    return this.svc.delegations(actor(a));
  }

  @SessionOnly()
  @Get('delegates')
  delegates(@Auth() a: AuthContext) {
    return this.svc.delegates(actor(a));
  }

  @SessionOnly()
  @Post('delegations')
  @HttpCode(201)
  createDelegation(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createDelegation(actor(a), delegation.parse(raw));
  }

  @SessionOnly()
  @Delete('delegations/:id')
  @HttpCode(204)
  async revokeDelegation(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.revokeDelegation(actor(a), uuid.parse(id));
  }

  @SessionOnly()
  @Get(':id')
  detail(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.detail(actor(a), uuid.parse(id));
  }

  @SessionOnly()
  @Post(':id/approve')
  @HttpCode(200)
  async approve(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.svc.decide(actor(a), uuid.parse(id), 'approve', note.parse(raw ?? {}).note);
  }

  @SessionOnly()
  @Post(':id/reject')
  @HttpCode(200)
  async reject(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.svc.decide(actor(a), uuid.parse(id), 'reject', reason.parse(raw ?? {}).reason);
  }

  @SessionOnly()
  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.svc.cancel(actor(a), uuid.parse(id), note.parse(raw ?? {}).note);
  }

  @SessionOnly()
  @Post(':id/comment')
  @HttpCode(204)
  async comment(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.comment(
      actor(a),
      uuid.parse(id),
      z.object({ note: z.string().trim().min(1).max(500) }).parse(raw).note,
    );
  }
}
