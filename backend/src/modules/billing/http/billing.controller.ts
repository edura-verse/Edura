import { Body, Controller, Delete, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  Public,
  RequirePermission,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { BillingService } from '../application/billing.service.js';

export const planKey = z.string().regex(/^[a-z_]{2,30}$/);
/** How many students and teachers the school has, asked whenever a plan is picked. */
const n = z.number().int().min(0).max(100_000);
export const headcount = z.object({ students: n, teachers: n });

@Controller('billing')
export class BillingController {
  constructor(@Inject(BillingService) private readonly svc: BillingService) {}

  /** The public pricing page: plan names, features, campus limits and prices. Nothing per school. */
  @Public()
  @Get('plans')
  plans() {
    return this.svc.plans();
  }

  @RequirePermission('settings:read')
  @Get()
  overview(@Auth() a: AuthContext) {
    return this.svc.overview(actorOf(a));
  }

  @RequirePermission('billing:manage')
  @Post('plan')
  change(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { planKey: key, ...count } = z.object({ planKey, ...headcount.shape }).parse(raw);
    return this.svc.changePlan(actorOf(a), key, count);
  }

  /** Withdraw an upgrade request still waiting for Edura. */
  @RequirePermission('billing:manage')
  @Delete('plan/request')
  @HttpCode(204)
  async cancel(@Auth() a: AuthContext) {
    await this.svc.cancelRequest(actorOf(a));
  }
}
