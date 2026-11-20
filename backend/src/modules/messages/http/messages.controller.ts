import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, SessionOnly } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { MessagesService } from '../application/messages.service.js';

const id = z.string().uuid();
const body = z.string().trim().min(1).max(4000);

@Controller('messages')
export class MessagesController {
  constructor(@Inject(MessagesService) private readonly svc: MessagesService) {}

  @SessionOnly()
  @Get('recipients')
  recipients(@Auth() a: AuthContext, @Query('q') q?: string) {
    return this.svc.recipients(actorOf(a), z.string().trim().max(60).optional().parse(q));
  }

  @SessionOnly()
  @Get('threads')
  threads(@Auth() a: AuthContext) {
    return this.svc.threads(actorOf(a));
  }

  @SessionOnly()
  @Post('threads')
  @HttpCode(201)
  open(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = z.object({ toUserId: id, body }).parse(raw);
    return this.svc.open(actorOf(a), b.toUserId, b.body);
  }

  @SessionOnly()
  @Get('threads/:threadId')
  thread(@Auth() a: AuthContext, @Param('threadId') tid: string) {
    return this.svc.thread(actorOf(a), id.parse(tid));
  }

  @SessionOnly()
  @Post('threads/:threadId/messages')
  @HttpCode(204)
  async send(@Auth() a: AuthContext, @Param('threadId') tid: string, @Body() raw: unknown) {
    await this.svc.send(actorOf(a), id.parse(tid), z.object({ body }).parse(raw).body);
  }
}
