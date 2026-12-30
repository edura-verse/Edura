import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, SessionOnly } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { uuid } from '../../academics/http/schemas.js';
import { CommunicationsService } from '../application/communications.service.js';
import { PreferencesService } from '../application/preferences.service.js';
import { EXTERNAL_CHANNELS } from '../domain/delivery.js';

@Controller('communications')
export class CommunicationsController {
  constructor(
    @Inject(CommunicationsService) private readonly svc: CommunicationsService,
    @Inject(PreferencesService) private readonly prefs: PreferencesService,
  ) {}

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

  /** Which outside channels may reach you (in-app notices always do). */
  @SessionOnly()
  @Get('preferences')
  myPrefs(@Auth() a: AuthContext) {
    return this.prefs.mine(actorOf(a));
  }

  @SessionOnly()
  @Put('preferences/:channel')
  @HttpCode(204)
  async setPref(@Auth() a: AuthContext, @Param('channel') ch: string, @Body() raw: unknown) {
    const b = z.object({ optedOut: z.boolean() }).parse(raw);
    await this.prefs.set(actorOf(a), z.enum(EXTERNAL_CHANNELS).parse(ch), b.optedOut);
  }
}
