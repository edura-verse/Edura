import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { MessagesService } from '../application/messages.service.js';

const id = z.string().uuid();
const body = z.string().trim().min(1).max(4000);
const blank = (v: unknown) => (v === '' ? undefined : v);
const isoDate = z.preprocess(
  blank,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
);
const reviewFilter = z.object({
  person: z.preprocess(blank, z.string().trim().max(60).optional()),
  roleId: z.preprocess(blank, id.optional()),
  campusId: z.preprocess(blank, id.optional()),
  from: isoDate,
  to: isoDate,
  q: z.preprocess(blank, z.string().trim().max(100).optional()),
});

@Controller('messages')
export class MessagesController {
  constructor(@Inject(MessagesService) private readonly svc: MessagesService) {}

  @SessionOnly()
  @Get('recipients')
  recipients(@Auth() a: AuthContext, @Query('q') q?: string) {
    return this.svc.recipients(actorOf(a), z.string().trim().max(60).optional().parse(q));
  }

  @SessionOnly()
  @Get('unread')
  unread(@Auth() a: AuthContext) {
    return this.svc.unread(actorOf(a));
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

  /** Roles and campuses I can message as a group (both empty unless I run a campus or more). */
  @SessionOnly()
  @Get('broadcast/options')
  broadcastOptions(@Auth() a: AuthContext) {
    return this.svc.broadcastOptions(actorOf(a));
  }

  @SessionOnly()
  @Post('broadcast')
  @HttpCode(201)
  broadcast(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = z.object({ roleId: id, campusId: id.optional(), body }).parse(raw);
    return this.svc.broadcast(actorOf(a), b.roleId, b.campusId, b.body);
  }

  /** Super admin only: every conversation in the organization (spec §6). Each call is audited. */
  @RequirePermission('settings:manage')
  @Get('review')
  review(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.review(actorOf(a), reviewFilter.parse(q));
  }

  @RequirePermission('settings:manage')
  @Get('review/:threadId')
  reviewThread(@Auth() a: AuthContext, @Param('threadId') tid: string) {
    return this.svc.reviewThread(actorOf(a), id.parse(tid));
  }
}
