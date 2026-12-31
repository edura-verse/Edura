import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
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
import { RateLimits } from '../../../platform/http/rate-limits.js';
import { MessageEvents } from '../application/live.js';
import { MessagesService } from '../application/messages.service.js';

const HEARTBEAT_MS = 20_000; // under the API's 30 s socket timeout and Next's proxy timeout
const STREAM_MS = 5 * 60_000;
const id = z.string().uuid();
const body = z.string().trim().min(1).max(4000);
const to = { campusId: id.optional() };
/** `kind` left out means a role, as the first version of this screen sent it. */
const audience = z.preprocess(
  (v) => (v && typeof v === 'object' && !('kind' in v) ? { ...v, kind: 'role' } : v),
  z.discriminatedUnion('kind', [
    z.object({ ...to, kind: z.literal('role'), roleId: id }),
    z.object({ ...to, kind: z.enum(['staff', 'guardians', 'students']) }),
    z.object({ ...to, kind: z.enum(['class', 'class_guardians']), classId: id }),
    z.object({
      ...to,
      kind: z.enum(['year', 'year_guardians']),
      year: z.string().trim().min(1).max(100),
    }),
    z.object({ ...to, kind: z.literal('group'), groupId: id }),
  ]),
);
const group = z.object({
  name: z.string().trim().min(1).max(60),
  userIds: z.array(id).max(1000),
});
/** A message: text, a file I uploaded (the text is then its caption), or both. */
const message = z
  .object({ body: z.string().trim().max(4000).default(''), fileId: id.optional() })
  .refine((m) => m.body || m.fileId, {
    message: 'Write a message or attach a file',
    path: ['body'],
  });

/** Sends a stored chat file: inline for media, always a download for documents; byte ranges for video. */
function serve(
  reply: FastifyReply,
  range: string | undefined,
  f: { body: Buffer; kind: string; contentType: string; name: string },
) {
  const size = f.body.length;
  reply.header('content-type', f.contentType);
  reply.header(
    'content-disposition',
    `${f.kind === 'doc' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
  );
  reply.header('x-content-type-options', 'nosniff');
  reply.header('content-security-policy', "default-src 'none'; sandbox");
  reply.header('cache-control', 'private, max-age=86400, immutable'); // a sent file never changes
  reply.header('accept-ranges', 'bytes');
  const m = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return f.body;
  // ponytail: the whole file is read from storage for every range; pass the range to R2 if videos grow.
  let start = m[1] ? Number(m[1]) : Math.max(size - Number(m[2]), 0);
  let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size || start > end) {
    reply.code(416).header('content-range', `bytes */${size}`);
    return Buffer.alloc(0);
  }
  start = Math.max(start, 0);
  end = Math.max(end, start);
  reply.code(206).header('content-range', `bytes ${start}-${end}/${size}`);
  return f.body.subarray(start, end + 1);
}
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
    @Inject(RateLimits) private readonly limits: RateLimits,
  ) {}

  /**
   * A file for a chat message: raw bytes (application/octet-stream), its name in the query string.
   * `voice=1` with `duration` (seconds) for a recorded voice message. Send it with its id after.
   */
  @SessionOnly()
  @Post('upload')
  @HttpCode(201)
  upload(
    @Auth() a: AuthContext,
    @Body() raw: unknown,
    @Query('name') name?: string,
    @Query('voice') voice?: string,
    @Query('duration') duration?: string,
  ) {
    const r = this.limits.chatUploads.check(a.userId);
    if (!r.allowed) throw new AppError('RATE_LIMITED', undefined, r.retryAfterS);
    if (!Buffer.isBuffer(raw) || raw.length === 0) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    return this.svc.upload(
      actorOf(a),
      z.string().trim().max(200).optional().parse(name) ?? 'file',
      raw,
      voice === '1',
      z.coerce.number().min(0).max(3600).optional().parse(duration),
    );
  }

  @SessionOnly()
  @Get('files/:fileId')
  async file(
    @Auth() a: AuthContext,
    @Param('fileId') fid: string,
    @Headers('range') range: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return serve(reply, range, await this.svc.file(actorOf(a), id.parse(fid)));
  }

  /** What this server can do, so the screen offers only that (QA round 2, issue 26). */
  @SessionOnly()
  @Get('abilities')
  abilities() {
    return this.svc.abilities();
  }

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
    // An open stream means this person's Edura is online: what reaches it counts as delivered.
    const delivered = () => void this.svc.delivered(actorOf(a)).catch(() => undefined);
    const stop = this.live.subscribe(
      a.userId,
      (e) => {
        raw.write(`data: ${JSON.stringify(e)}\n\n`);
        if (!e.typing) delivered();
      },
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
    delivered();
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
    const b = message.and(z.object({ toUserId: id })).parse(raw);
    return this.svc.open(actorOf(a), b.toUserId, b.body, b.fileId);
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
    const m = message.parse(raw);
    await this.svc.send(actorOf(a), id.parse(tid), m.body, m.fileId);
  }

  /** "Typing…" for the other person's open chat. Sent at most every few seconds; nothing is stored. */
  @SessionOnly()
  @Post('threads/:threadId/typing')
  @HttpCode(204)
  async typing(@Auth() a: AuthContext, @Param('threadId') tid: string) {
    await this.svc.typing(actorOf(a), id.parse(tid));
  }

  /** What I can send one message to (nothing for students and guardians). */
  @SessionOnly()
  @Get('broadcast/options')
  broadcastOptions(@Auth() a: AuthContext) {
    return this.svc.broadcastOptions(actorOf(a));
  }

  /** How many people a choice reaches, before anything is sent. */
  @SessionOnly()
  @Post('broadcast/preview')
  @HttpCode(200)
  preview(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.preview(actorOf(a), audience.parse(raw));
  }

  @SessionOnly()
  @Post('broadcast')
  @HttpCode(201)
  broadcast(@Auth() a: AuthContext, @Body() raw: unknown) {
    const to = audience.parse(raw);
    return this.svc.broadcast(actorOf(a), to, z.object({ body }).parse(raw).body);
  }

  /** My own lists of people. */
  @SessionOnly()
  @Get('groups')
  groups(@Auth() a: AuthContext) {
    return this.svc.groups(actorOf(a));
  }

  @SessionOnly()
  @Post('groups')
  @HttpCode(201)
  addGroup(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.saveGroup(actorOf(a), group.parse(raw));
  }

  @SessionOnly()
  @Put('groups/:groupId')
  setGroup(@Auth() a: AuthContext, @Param('groupId') gid: string, @Body() raw: unknown) {
    return this.svc.saveGroup(actorOf(a), group.parse(raw), id.parse(gid));
  }

  @SessionOnly()
  @Delete('groups/:groupId')
  @HttpCode(204)
  async removeGroup(@Auth() a: AuthContext, @Param('groupId') gid: string) {
    await this.svc.deleteGroup(actorOf(a), id.parse(gid));
  }

  /** Super admin only: every conversation in the organization (spec §6). Each call is audited. */
  @RequirePermission('settings:manage')
  @Get('review')
  review(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.review(actorOf(a), reviewFilter.parse(q));
  }

  @RequirePermission('settings:manage')
  @Get('review/files/:fileId')
  async reviewFile(
    @Auth() a: AuthContext,
    @Param('fileId') fid: string,
    @Headers('range') range: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return serve(reply, range, await this.svc.file(actorOf(a), id.parse(fid), true));
  }

  @RequirePermission('settings:manage')
  @Get('review/:threadId')
  reviewThread(@Auth() a: AuthContext, @Param('threadId') tid: string) {
    return this.svc.reviewThread(actorOf(a), id.parse(tid));
  }
}
