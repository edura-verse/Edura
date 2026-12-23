import { createHash } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { studentForm } from '../../people/http/people.controller.js';
import { QuotesService } from '../application/quotes.service.js';

const uid = z.string().uuid();
// One enrolment form per student ordered; at organization level `campusId` says which campus
// (the AuthGuard narrows the session to it).
const forms = z
  .object({
    // New students: one enrolment form each.
    students: z.array(studentForm).max(200).default([]),
    // Students already added (pending payment, on no quote): nothing to fill in again.
    existing: z.array(z.string().uuid()).max(200).default([]),
  })
  .refine((b) => b.students.length + b.existing.length > 0, {
    message: 'add at least one student',
    path: ['students'],
  });
const isOwner = (a: AuthContext) => a.roles.includes('owner');
function ownerOnly(a: AuthContext) {
  if (!isOwner(a)) throw new AppError('AUTHZ_PERMISSION_DENIED');
}

/** Student Store and quotes, school side (spec 2026-11-09). */
@Controller('quotes')
export class QuotesController {
  constructor(@Inject(QuotesService) private readonly svc: QuotesService) {}

  @RequirePermission('people:manage')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.svc.list(actorOf(a), a.permissions.has('billing:manage'));
  }

  /**
   * Pending-payment reminder shown after sign-in to the super admin (whole organization) and vice
   * administrators (their campus). `seenKey` changes with each sign-in, so the page shows it once
   * per session; it is a hash, the session id itself never reaches the browser.
   */
  @RequirePermission('people:manage')
  @Get('reminder')
  async reminder(@Auth() a: AuthContext) {
    const owner = isOwner(a);
    // An Institute Administrator sees the whole institute, like the Super Admin.
    const wholeInstitute = owner || a.roles.includes('institute_admin');
    if (!wholeInstitute && !a.roles.includes('campus_admin')) return null;
    const actor = actorOf(a);
    const r = await this.svc.reminder(wholeInstitute ? { ...actor, campus: ALL_CAMPUSES } : actor);
    return {
      ...r,
      seenKey: createHash('sha256').update(`reminder:${a.sessionId}`).digest('hex').slice(0, 16),
    };
  }

  @RequirePermission('people:manage')
  @Get(':id')
  get(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.get(actorOf(a), isOwner(a), uid.parse(id), a.permissions.has('billing:manage'));
  }

  @RequirePermission('people:manage')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = forms.parse(raw);
    return this.svc.create(actorOf(a), isOwner(a), b.students, b.existing);
  }

  @RequirePermission('people:manage')
  @Post(':id/students')
  @HttpCode(201)
  addStudents(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const b = forms.parse(raw);
    return this.svc.addStudents(actorOf(a), isOwner(a), uid.parse(id), b.students, b.existing);
  }

  @RequirePermission('people:manage')
  @Delete(':id/students/:userId')
  @HttpCode(204)
  async removeStudent(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    await this.svc.removeStudent(actorOf(a), isOwner(a), uid.parse(id), uid.parse(userId));
  }

  @RequirePermission('people:manage')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.remove(actorOf(a), uid.parse(id));
  }

  /** Super admin: send a campus's quote on to Edura. */
  @RequirePermission('people:manage')
  @Post(':id/forward')
  @HttpCode(204)
  async forward(@Auth() a: AuthContext, @Param('id') id: string) {
    ownerOnly(a);
    await this.svc.forward(actorOf(a), uid.parse(id));
  }

  /** Super admin: return a quote to the campus with a reason. */
  @RequirePermission('people:manage')
  @Post(':id/return')
  @HttpCode(204)
  async sendBack(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    ownerOnly(a);
    const { reason } = z.object({ reason: z.string().trim().min(2).max(500) }).parse(raw);
    await this.svc.sendBack(actorOf(a), uid.parse(id), reason);
  }
}
