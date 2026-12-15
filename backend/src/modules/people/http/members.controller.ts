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
import {
  Auth,
  type AuthContext,
  RequirePermission,
  StepUp,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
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
  @StepUp('risky')
  @Post('role-templates/:key')
  @HttpCode(201)
  addTemplate(@Auth() a: AuthContext, @Param('key') key: string) {
    return this.svc.addTemplate(actorOf(a), z.string().max(40).parse(key), a.permissions);
  }

  @RequirePermission('members:manage')
  @StepUp('risky')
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

  /** Moves a staff member to other campuses (organization level: Whole organization). */
  @RequirePermission('members:manage')
  @Put(':userId/campuses')
  @HttpCode(204)
  async campuses(@Auth() a: AuthContext, @Param('userId') id: string, @Body() raw: unknown) {
    const { campusIds } = z.object({ campusIds: z.array(uid).min(1).max(50) }).parse(raw);
    if (!a.orgLevel) throw new AppError('CAMPUS_NOT_ALLOWED');
    if (campusIds.some((c) => !a.campuses.some((x) => x.id === c)))
      throw new AppError('CAMPUS_NOT_ALLOWED');
    await this.svc.setStaffCampuses(actorOf(a), a.permissions, uid.parse(id), [
      ...new Set(campusIds),
    ]);
  }

  @RequirePermission('members:manage')
  @StepUp()
  @Delete(':userId/roles/:roleId')
  @HttpCode(204)
  async unassign(
    @Auth() a: AuthContext,
    @Param('userId') id: string,
    @Param('roleId') roleId: string,
  ) {
    await this.svc.removeRole(actorOf(a), a.permissions, uid.parse(id), uid.parse(roleId));
  }

  @RequirePermission('members:manage')
  @Patch(':userId/status')
  @HttpCode(204)
  async status(@Auth() a: AuthContext, @Param('userId') id: string, @Body() raw: unknown) {
    await this.svc.setStatus(
      actorOf(a),
      a.permissions,
      uid.parse(id),
      z.object({ status: z.enum(['active', 'suspended']) }).parse(raw).status,
    );
  }

  @RequirePermission('members:manage')
  @Get(':userId/logins')
  logins(@Auth() a: AuthContext, @Param('userId') id: string) {
    return this.svc.loginHistory(actorOf(a), a.permissions, uid.parse(id));
  }
}
