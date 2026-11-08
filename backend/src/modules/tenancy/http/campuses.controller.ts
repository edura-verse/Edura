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
import { PeopleService } from '../../people/application/people.service.js';
import { CAMPUS_ADMIN, CampusesService } from '../application/campuses.service.js';

const name = z.string().trim().min(2).max(80);
const address = z.string().trim().max(300).nullable().optional();
const createBody = z.object({
  name,
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{0,30}$/, 'letters, digits and dashes'),
  address,
});
const updateBody = z
  .object({ name: name.optional(), address })
  .refine((b) => b.name !== undefined || b.address !== undefined, 'nothing to change');
// An existing staff member, or a new account created as the vice administrator.
const appointBody = z.union([
  z.object({ userId: z.string().uuid() }),
  z.object({ name: z.string().trim().min(2).max(100), email: z.string().trim().email().max(254) }),
]);
const id = z.string().uuid();

/** Spec §4.4: `/admin/campuses`. Owner only by default (`campuses:manage`). */
@Controller('campuses')
export class CampusesController {
  constructor(
    @Inject(CampusesService) private readonly campuses: CampusesService,
    @Inject(PeopleService) private readonly people: PeopleService,
  ) {}

  @RequirePermission('campuses:manage')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.campuses.list(actorOf(a));
  }

  /** Staff who could be appointed vice administrator. */
  @RequirePermission('campuses:manage')
  @Get('candidates')
  candidates(@Auth() a: AuthContext) {
    return this.campuses.candidates(actorOf(a));
  }

  @RequirePermission('campuses:manage')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.campuses.create(actorOf(a), createBody.parse(raw));
  }

  @RequirePermission('campuses:manage')
  @Patch(':id')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('id') cid: string, @Body() raw: unknown) {
    await this.campuses.update(actorOf(a), id.parse(cid), updateBody.parse(raw));
  }

  @RequirePermission('campuses:manage')
  @Post(':id/archive')
  @HttpCode(204)
  async archive(@Auth() a: AuthContext, @Param('id') cid: string) {
    await this.campuses.setArchived(actorOf(a), id.parse(cid), true);
  }

  @RequirePermission('campuses:manage')
  @Post(':id/restore')
  @HttpCode(204)
  async restore(@Auth() a: AuthContext, @Param('id') cid: string) {
    await this.campuses.setArchived(actorOf(a), id.parse(cid), false);
  }

  /**
   * Appoints a vice administrator. A new account is created inside that campus (it can sign in
   * straight away with the temporary password returned once); an existing staff member gains the
   * Campus Administrator role there and keeps their other roles.
   */
  @RequirePermission('campuses:manage')
  @Post(':id/administrators')
  @HttpCode(201)
  async appoint(@Auth() a: AuthContext, @Param('id') cid: string, @Body() raw: unknown) {
    const campusId = id.parse(cid);
    const body = appointBody.parse(raw);
    const actor = actorOf(a);
    if ('userId' in body) {
      await this.campuses.appointExisting(actor, campusId, body.userId);
      return { appointed: body.userId };
    }
    await this.campuses.assertActive(actor, campusId);
    await this.campuses.campusAdminRole(actor);
    return this.people.addStaff(
      { ...actor, campus: { campusId } },
      { name: body.name, email: body.email, roleKey: CAMPUS_ADMIN.key },
      a.permissions,
    );
  }

  @RequirePermission('campuses:manage')
  @Delete(':id/administrators/:userId')
  @HttpCode(204)
  async removeAdmin(
    @Auth() a: AuthContext,
    @Param('id') cid: string,
    @Param('userId') userId: string,
  ) {
    await this.campuses.removeAdmin(actorOf(a), id.parse(cid), id.parse(userId));
  }
}
