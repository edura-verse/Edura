import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Auth, type AuthContext, SessionOnly } from '../../../platform/authz/access.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES } from '../../../platform/db/db.js';
import { uuid } from '../../academics/http/schemas.js';
import { sendPdf } from '../../fees/http/fees.controller.js';
import { PayrollRunsService } from '../application/runs.service.js';

/**
 * A staff member's own payslips (os-s4). Scoped to the signed-in person by the session, never by an
 * id the client sends, and only runs that have been approved. No permission is needed, and no plan
 * feature either: a payslip is the employee's own record, even after a plan change.
 */
/** The signed-in person across every campus: they are paid by one campus but may sign in to any. */
const self = (a: AuthContext): Actor => ({
  institutionId: a.institutionId as string,
  userId: a.userId,
  campus: ALL_CAMPUSES,
});

@Controller('me/payslips')
export class PayslipsController {
  constructor(@Inject(PayrollRunsService) private readonly runs: PayrollRunsService) {}

  @SessionOnly()
  @Get()
  mine(@Auth() a: AuthContext) {
    return this.runs.mine(self(a));
  }

  @SessionOnly()
  @Get(':id')
  one(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.runs.mineDetail(self(a), uuid.parse(id));
  }

  @SessionOnly()
  @Get(':id/pdf')
  async pdf(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return sendPdf(reply, await this.runs.slipPdf(self(a), uuid.parse(id), true));
  }
}
