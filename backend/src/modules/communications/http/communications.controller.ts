import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { CommunicationsService } from '../application/communications.service.js';

const channels = z
  .array(z.enum(['email', 'sms', 'whatsapp']))
  .max(3)
  .optional();
const send = z.object({
  kind: z.enum(['announcement', 'notice', 'class_message', 'event', 'exam']),
  title: z.string().trim().min(2).max(120),
  body: z.string().trim().min(2).max(2000),
  audience: z.array(z.enum(['staff', 'students', 'guardians'])).min(1),
  classId: uuid.optional(),
  channels,
});

@Controller('communications')
export class CommunicationsController {
  constructor(@Inject(CommunicationsService) private readonly svc: CommunicationsService) {}

  @RequirePermission('comms:send')
  @Post()
  @HttpCode(201)
  send(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = send.parse(raw);
    return this.svc.send(actorOf(a), b);
  }

  @RequirePermission('comms:send')
  @Get('history')
  history(@Auth() a: AuthContext) {
    return this.svc.history(actorOf(a));
  }

  @RequirePermission('finance:manage')
  @RequireFeature('finance')
  @Post('fee-reminders')
  @HttpCode(200)
  reminders(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.feeReminders(actorOf(a), z.object({ channels }).parse(raw ?? {}).channels);
  }

  /** Your own notifications: the scope is the session user, never an id from the client. */
  @SessionOnly()
  @Get('notifications')
  mine(@Auth() a: AuthContext) {
    return this.svc.mine(actorOf(a));
  }

  @SessionOnly()
  @Get('notifications/unread')
  unread(@Auth() a: AuthContext) {
    return this.svc.unread(actorOf(a));
  }

  @SessionOnly()
  @Post('notifications/read')
  @HttpCode(204)
  async readAll(@Auth() a: AuthContext) {
    await this.svc.markRead(actorOf(a));
  }

  @SessionOnly()
  @Post('notifications/:id/read')
  @HttpCode(204)
  async read(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.markRead(actorOf(a), uuid.parse(id));
  }
}
