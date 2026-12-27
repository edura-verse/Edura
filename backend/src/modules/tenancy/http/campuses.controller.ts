import { isIP } from 'node:net';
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
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { networkKey } from '../../attendance/domain/presence.js';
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
  z.object({
    name: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(254).optional(),
  }),
]);
const id = z.string().uuid();
const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'a time like 08:00')
  .nullable();
const network = z
  .string()
  .trim()
  .refine((v) => isIP(v.replace(/::\/64$/, '::')) !== 0, 'an IP address')
  .transform((v) => (v.endsWith('::/64') ? v : networkKey(v)));
const locationBody = z
  .object({
    lat: z.number().min(-90).max(90).nullable(),
    lng: z.number().min(-180).max(180).nullable(),
    radiusM: z.number().int().min(50).max(1000),
    wifiIps: z.array(network).max(20),
    requireWifi: z.boolean(),
    staffArriveBy: clock,
    lateGraceMin: z.number().int().min(0).max(240),
    schoolStarts: clock,
    schoolEnds: clock,
  })
  .partial()
  .refine((b) => (b.lat === undefined) === (b.lng === undefined), 'give lat and lng together')
  .refine((b) => (b.lat === null) === (b.lng === null), 'give lat and lng together');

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

  /** Spec 2026-12-05: each campus's boundary, school networks and hours (settings:manage). */
  @RequirePermission('settings:manage')
  @Get('locations')
  locations(@Auth() a: AuthContext) {
    return this.campuses.locations(actorOf(a));
  }

  @RequirePermission('settings:manage')
  @Patch(':id/location')
  @HttpCode(204)
  async setLocation(@Auth() a: AuthContext, @Param('id') cid: string, @Body() raw: unknown) {
    await this.campuses.setLocation(actorOf(a), id.parse(cid), locationBody.parse(raw));
  }

  /** "Add this network": stores the address the request comes from (IPv6 as its /64). */
  @RequirePermission('settings:manage')
  @Post(':id/networks')
  @HttpCode(200)
  async addNetwork(@Auth() a: AuthContext, @Param('id') cid: string, @Req() req: FastifyRequest) {
    if (isIP(req.ip) === 0) throw new AppError('BAD_REQUEST');
    const key = networkKey(req.ip);
    await this.campuses.addNetwork(actorOf(a), id.parse(cid), key);
    return { network: key };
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
