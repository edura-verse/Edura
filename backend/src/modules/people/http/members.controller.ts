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
import { MembersService } from '../application/members.service.js';

const uid = z.string().uuid();

/** Users & Roles: platform accounts, role assignment, activation and sign-in history. */
@Controller('members')
export class MembersController {
  constructor(@Inject(MembersService) private readonly svc: MembersService) {}

  @RequirePermission('members:read')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.svc.list(actorOf(a));
  }

  @RequirePermission('roles:read')
  @Get('role-templates')
  templates(@Auth() a: AuthContext) {
    return this.svc.templates(actorOf(a));
  }

  @RequirePermission('roles:manage')
  @Post('role-templates/:key')
  @HttpCode(201)
  addTemplate(@Auth() a: AuthContext, @Param('key') key: string) {
    return this.svc.addTemplate(actorOf(a), z.string().max(40).parse(key), a.permissions);
  }

  @RequirePermission('members:manage')
  @Post(':userId/roles')
  @HttpCode(204)
  async assign(@Auth() a: AuthContext, @Param('userId') id: string, @Body() raw: unknown) {
    await this.svc.assignRole(
      actorOf(a),
      a.permissions,
      uid.parse(id),
      z.object({ roleId: uid }).parse(raw).roleId,
    );
  }

  @RequirePermission('members:manage')
  @Delete(':userId/roles/:roleId')
  @HttpCode(204)
  async unassign(
    @Auth() a: AuthContext,
    @Param('userId') id: string,
    @Param('roleId') roleId: string,
  ) {
    await this.svc.removeRole(actorOf(a), uid.parse(id), uid.parse(roleId));
  }

  @RequirePermission('members:manage')
  @Patch(':userId/status')
  @HttpCode(204)
  async status(@Auth() a: AuthContext, @Param('userId') id: string, @Body() raw: unknown) {
    await this.svc.setStatus(
      actorOf(a),
      uid.parse(id),
      z.object({ status: z.enum(['active', 'suspended']) }).parse(raw).status,
    );
  }

  @RequirePermission('members:manage')
  @Get(':userId/logins')
  logins(@Auth() a: AuthContext, @Param('userId') id: string) {
    return this.svc.loginHistory(actorOf(a), uid.parse(id));
  }
}
