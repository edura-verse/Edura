import { Body, Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { BillingService } from '../application/billing.service.js';

@Controller('billing')
export class BillingController {
  constructor(@Inject(BillingService) private readonly svc: BillingService) {}

  @RequirePermission('settings:read')
  @Get()
  overview(@Auth() a: AuthContext) {
    return this.svc.overview(actorOf(a));
  }

  @RequirePermission('settings:read')
  @Get('entitlements')
  async entitlements(@Auth() a: AuthContext) {
    return { features: await this.svc.features(actorOf(a)) };
  }

  @RequirePermission('settings:manage')
  @Post('change-request')
  @HttpCode(204)
  async change(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.svc.requestChange(
      actorOf(a),
      z.object({ planKey: z.string().regex(/^[a-z_]{2,30}$/) }).parse(raw).planKey,
    );
  }
}
