import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission, StepUp } from '../../platform/authz/access.js';
import { actorOf } from '../../platform/authz/actor.js';
import { RESERVED } from '../tenancy/http/signup.controller.js';
import { OrganizationsService } from './organizations.service.js';

const id = z.string().uuid();
const instituteBody = z.object({
  name: z.string().trim().min(2).max(120),
  // Same shape and reserved words as the school code at sign-up.
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'letters, digits and dashes')
    .refine((c) => !RESERVED.has(c), 'reserved'),
  type: z.enum(['school', 'college', 'academy', 'tuition_center', 'institute', 'other']),
});

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .optional();
const label = z.string().trim().min(2).max(60);
/** A bank account (as the 0050 school bank fields, plus branch) or a free-text note. */
const paymentBody = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('bank'),
      label,
      bankName: z.string().trim().min(2).max(80),
      branchName: opt(80),
      branchCode: opt(20),
      accountTitle: z.string().trim().min(2).max(120),
      accountNo: opt(40),
      iban: z
        .string()
        .trim()
        .transform((v) => v.replace(/\s+/g, '').toUpperCase() || null)
        .pipe(
          z
            .string()
            .regex(/^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$/, 'not an IBAN')
            .nullable(),
        )
        .nullable()
        .optional(),
    })
    .refine((b) => b.accountNo || b.iban, {
      path: ['accountNo'],
      message: 'enter the account number or the IBAN',
    }),
  z.object({ kind: z.literal('note'), label, note: z.string().trim().min(5).max(300) }),
]);

/**
 * Organization console (`/admin/organization`). billing:manage is held only by the Owner role, which
 * every Super Admin has (MFA required); the service also checks organization_admins on every call.
 */
@Controller('org')
export class OrganizationsController {
  constructor(@Inject(OrganizationsService) private readonly orgs: OrganizationsService) {}

  @RequirePermission('billing:manage')
  @Get()
  overview(@Auth() a: AuthContext) {
    return this.orgs.overview(actorOf(a));
  }

  @RequirePermission('billing:manage')
  @Patch()
  @HttpCode(204)
  async rename(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { name } = z.object({ name: z.string().trim().min(2).max(120) }).parse(raw);
    await this.orgs.rename(actorOf(a), name);
  }

  @RequirePermission('billing:manage')
  @Post('institutes')
  @HttpCode(201)
  createInstitute(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.orgs.createInstitute(actorOf(a), instituteBody.parse(raw));
  }

  @RequirePermission('billing:manage')
  @StepUp('risky')
  @Post('institutes/:id/admins')
  @HttpCode(201)
  appoint(@Auth() a: AuthContext, @Param('id') iid: string, @Body() raw: unknown) {
    const body = z
      .object({
        name: z.string().trim().min(2).max(100),
        email: z.string().trim().email().max(254),
      })
      .parse(raw);
    return this.orgs.appointInstituteAdmin(actorOf(a), id.parse(iid), body);
  }

  @RequirePermission('billing:manage')
  @StepUp()
  @Delete('institutes/:id/admins/:userId')
  @HttpCode(204)
  async removeAdmin(
    @Auth() a: AuthContext,
    @Param('id') iid: string,
    @Param('userId') userId: string,
  ) {
    await this.orgs.removeInstituteAdmin(actorOf(a), id.parse(iid), id.parse(userId));
  }

  @RequirePermission('billing:manage')
  @StepUp('risky')
  @Post('payment-details')
  @HttpCode(201)
  addPayment(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.orgs.addPaymentDetail(actorOf(a), paymentBody.parse(raw));
  }

  @RequirePermission('billing:manage')
  @StepUp('risky')
  @Patch('payment-details/:id')
  @HttpCode(204)
  async editPayment(@Auth() a: AuthContext, @Param('id') pid: string, @Body() raw: unknown) {
    await this.orgs.updatePaymentDetail(actorOf(a), id.parse(pid), paymentBody.parse(raw));
  }

  @RequirePermission('billing:manage')
  @StepUp('risky')
  @Delete('payment-details/:id')
  @HttpCode(204)
  async deletePayment(@Auth() a: AuthContext, @Param('id') pid: string) {
    await this.orgs.deletePaymentDetail(actorOf(a), id.parse(pid));
  }

  @RequirePermission('billing:manage')
  @StepUp('risky')
  @Post('payment-details/:id/default')
  @HttpCode(204)
  async defaultPayment(@Auth() a: AuthContext, @Param('id') pid: string) {
    await this.orgs.makeDefaultPayment(actorOf(a), id.parse(pid));
  }

  /** Which entry an institute (or one of its campuses) prints; null = fall back. */
  @RequirePermission('billing:manage')
  @StepUp('risky')
  @Put('institutes/:id/payment-detail')
  @HttpCode(204)
  async assignPayment(@Auth() a: AuthContext, @Param('id') iid: string, @Body() raw: unknown) {
    const b = z.object({ campusId: id.nullable().optional(), detailId: id.nullable() }).parse(raw);
    await this.orgs.assignPayment(actorOf(a), id.parse(iid), b.campusId ?? null, b.detailId);
  }

  @RequirePermission('billing:manage')
  @StepUp('risky')
  @Post('super-admins')
  @HttpCode(204)
  async addSuperAdmin(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { userId } = z.object({ userId: id }).parse(raw);
    await this.orgs.addSuperAdmin(actorOf(a), userId);
  }

  @RequirePermission('billing:manage')
  @StepUp()
  @Delete('super-admins/:userId')
  @HttpCode(204)
  async removeSuperAdmin(@Auth() a: AuthContext, @Param('userId') userId: string) {
    await this.orgs.removeSuperAdmin(actorOf(a), id.parse(userId));
  }
}
