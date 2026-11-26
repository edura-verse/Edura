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
import { Auth, type AuthContext, RequirePermission } from '../../platform/authz/access.js';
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
  @Post('super-admins')
  @HttpCode(204)
  async addSuperAdmin(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { userId } = z.object({ userId: id }).parse(raw);
    await this.orgs.addSuperAdmin(actorOf(a), userId);
  }

  @RequirePermission('billing:manage')
  @Delete('super-admins/:userId')
  @HttpCode(204)
  async removeSuperAdmin(@Auth() a: AuthContext, @Param('userId') userId: string) {
    await this.orgs.removeSuperAdmin(actorOf(a), id.parse(userId));
  }
}
