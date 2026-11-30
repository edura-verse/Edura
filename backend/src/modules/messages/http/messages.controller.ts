import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { MessageEvents } from '../application/live.js';
import { MessagesService } from '../application/messages.service.js';

const HEARTBEAT_MS = 20_000; // under the API's 30 s socket timeout and Next's proxy timeout
const STREAM_MS = 5 * 60_000;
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
  // 3+ characters: the message search index can only serve words that long.
  q: z.preprocess(blank, z.string().trim().min(3).max(100).optional()),
});

@Controller('messages')
export class MessagesController {
  constructor(
    @Inject(MessagesService) private readonly svc: MessagesService,
    @Inject(MessageEvents) private readonly live: MessageEvents,
  ) {}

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

  /**
   * Live updates for open chat screens (server-sent events): `{threadId}` whenever one of my
   * conversations gets a message; the screen then re-reads it through the normal routes. Each
   * stream ends after STREAM_MS and the browser reconnects, which re-checks the session.
   */
  @SessionOnly()
  @Get('stream')
  stream(@Auth() a: AuthContext, @Res() reply: FastifyReply) {
    const raw = reply.raw;
    const stop = this.live.subscribe(
      a.userId,
      (threadId) => raw.write(`data: ${JSON.stringify({ threadId })}\n\n`),
      () => raw.end(),
    );
    if (!stop) throw new AppError('RATE_LIMITED');
    void reply.hijack();
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      // no-transform: the web server's gzip would otherwise hold events back in its buffer.
      'cache-control': 'no-store, no-transform',
      'x-content-type-options': 'nosniff',
      'x-accel-buffering': 'no',
    });
    raw.write('retry: 3000\n\n');
    // Comment lines keep the connection (and every proxy's idle timer) alive.
    const beat = setInterval(() => raw.write(': ping\n\n'), HEARTBEAT_MS);
    const end = setTimeout(() => raw.end(), STREAM_MS);
    raw.on('close', () => {
      clearInterval(beat);
      clearTimeout(end);
      stop();
    });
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
