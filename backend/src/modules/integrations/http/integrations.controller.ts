import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { name, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { IntegrationsService } from '../application/integrations.service.js';

const newKey = z.object({ label: name });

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
    return this.svc.createKey(actorOf(a), newKey.parse(raw).label);
  }

  @RequirePermission('integrations:manage')
  @Post('keys/:id/revoke')
  @HttpCode(204)
  async revokeKey(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.revokeKey(actorOf(a), uuid.parse(id));
  }
}
