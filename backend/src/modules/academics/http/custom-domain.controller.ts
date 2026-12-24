import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  Public,
  RequirePermission,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { CustomDomainService } from '../application/custom-domain.service.js';

const connect = z.object({ domain: z.string().trim().min(3).max(300) });

/**
 * The Branding tab's "Your own domain" block: type a domain, add the two DNS records, check. Only
 * people who may manage settings can change it; anyone who can read settings can see its state.
 */
@Controller('settings/domain')
export class CustomDomainController {
  constructor(@Inject(CustomDomainService) private readonly svc: CustomDomainService) {}

  @RequirePermission('settings:read')
  @Get()
  status(@Auth() a: AuthContext) {
    return this.svc.status(actorOf(a));
  }

  @RequirePermission('settings:manage')
  @Put()
  connect(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.connect(actorOf(a), connect.parse(raw).domain);
  }

  @RequirePermission('settings:manage')
  @Post('verify')
  @HttpCode(200)
  verify(@Auth() a: AuthContext) {
    return this.svc.verify(actorOf(a));
  }

  @RequirePermission('settings:manage')
  @Delete()
  remove(@Auth() a: AuthContext) {
    return this.svc.remove(actorOf(a));
  }
}

/**
 * Which organization owns a verified own domain: the web server asks this for every request that
 * arrives on an address like edura.zenithofficial.com. It answers with the organization code and
 * nothing else, and only for domains whose owner proved control.
 */
@Controller('host-lookup')
export class HostLookupController {
  constructor(@Inject(CustomDomainService) private readonly svc: CustomDomainService) {}

  @Public()
  @Get(':domain')
  async get(@Param('domain') domain: string) {
    const code = await this.svc.slugForDomain(domain);
    if (!code) throw new AppError('RESOURCE_NOT_FOUND');
    return { code };
  }
}
