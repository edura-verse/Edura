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
} from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { name, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { API_SCOPES } from '../application/api-keys.js';
import { IntegrationsService } from '../application/integrations.service.js';
import { WEBHOOK_EVENTS } from '../application/webhooks.js';

const newKey = z.object({
  label: name,
  // The lists this key may read (fixed at creation: make a new key to change them).
  scopes: z
    .array(z.enum(API_SCOPES))
    .min(1)
    .max(API_SCOPES.length)
    .refine((s) => new Set(s).size === s.length, 'each list once'),
});
const url = z.string().trim().url().max(500);
const events = z
  .array(z.enum(WEBHOOK_EVENTS))
  .min(1)
  .max(WEBHOOK_EVENTS.length)
  .transform((e) => [...new Set(e)]);
const newHook = z.object({ url, events });
const editHook = z
  .object({ url: url.optional(), events: events.optional(), active: z.boolean().optional() })
  .refine((v) => v.url !== undefined || v.events !== undefined || v.active !== undefined, {
    message: 'change at least one of url, events or active',
  });

@RequireFeature('integrations')
@Controller('integrations')
export class IntegrationsController {
  constructor(@Inject(IntegrationsService) private readonly svc: IntegrationsService) {}

  @RequirePermission('integrations:manage')
  @Get('keys')
  keys(@Auth() a: AuthContext) {
    return this.svc.listKeys(actorOf(a));
  }

  @RequirePermission('integrations:manage')
  @Post('keys')
  @HttpCode(201)
  createKey(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = newKey.parse(raw);
    return this.svc.createKey(actorOf(a), b.label, b.scopes);
  }

  /** Calls per list per day (UTC), last 30 days, newest first. */
  @RequirePermission('integrations:manage')
  @Get('keys/:id/usage')
  usage(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.keyUsage(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('integrations:manage')
  @Post('keys/:id/revoke')
  @HttpCode(204)
  async revokeKey(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.revokeKey(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('integrations:manage')
  @Get('webhooks')
  webhooks(@Auth() a: AuthContext) {
    return this.svc.listWebhooks(actorOf(a));
  }

  @RequirePermission('integrations:manage')
  @Post('webhooks')
  @HttpCode(201)
  createWebhook(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createWebhook(actorOf(a), newHook.parse(raw));
  }

  @RequirePermission('integrations:manage')
  @Patch('webhooks/:id')
  @HttpCode(204)
  async updateWebhook(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.svc.updateWebhook(actorOf(a), uuid.parse(id), editHook.parse(raw));
  }

  @RequirePermission('integrations:manage')
  @Delete('webhooks/:id')
  @HttpCode(204)
  async deleteWebhook(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.deleteWebhook(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('integrations:manage')
  @Get('webhooks/:id/deliveries')
  deliveries(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.deliveries(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('integrations:manage')
  @Post('webhooks/:id/test')
  @HttpCode(202)
  async test(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.sendTest(actorOf(a), uuid.parse(id));
  }
}
