import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { ContactChangesService } from '../application/contact-changes.service.js';

const uid = z.string().uuid();
const approveBody = z.object({ value: z.string().trim().min(3).max(254) });

/** Wrong emails and numbers reported at first sign-in: the Super Admin's alone to decide. */
@Controller('people/contact-changes')
export class ContactChangesController {
  constructor(@Inject(ContactChangesService) private readonly changes: ContactChangesService) {}

  private owner(a: AuthContext) {
    if (!a.roles.includes('owner')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    return actorOf(a);
  }

  @RequirePermission('people:manage')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.changes.list(this.owner(a));
  }

  @RequirePermission('people:manage')
  @Post(':id/approve')
  @HttpCode(204)
  async approve(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const { value } = approveBody.parse(raw);
    await this.changes.approve(this.owner(a), uid.parse(id), value);
  }

  @RequirePermission('people:manage')
  @Post(':id/reject')
  @HttpCode(204)
  async reject(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.changes.reject(this.owner(a), uid.parse(id));
  }
}
