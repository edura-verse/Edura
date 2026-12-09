import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  LiveWrites,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { opSchema } from '../application/board.js';
import { MeetingsService, type Who } from '../application/meetings.service.js';
import { contentDisposition } from '../application/recording-files.js';
import { RecordingsService } from '../application/recordings.service.js';

const HEARTBEAT_MS = 20_000; // under the API's 30 s socket timeout and Next's proxy timeout
// Each stream ends after this and the browser reconnects (within the grace), re-checking the session and ban.
const STREAM_MS = 5 * 60_000;
const id = z.string().uuid();
const ids = z.array(id).max(1000).default([]);
const sdp = z.object({ type: z.enum(['offer', 'answer']), sdp: z.string().min(10).max(200_000) });
const kind = z.enum(['audio', 'video', 'screen']);
const mid = z.string().min(1).max(16);

const createSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(2000).optional(),
    now: z.boolean().default(false),
    startsAt: z.string().datetime({ offset: true }).optional(),
    durationMin: z.number().int().min(5).max(600).optional(),
    sectionIds: ids,
    classIds: ids,
    studentIds: ids,
    waitingRoom: z.boolean().optional(),
  })
  .refine((v) => v.now || v.startsAt, { message: 'startsAt is required for a scheduled meeting' });

const hostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.enum([
      'admit',
      'reject',
      'mute',
      'remove',
      'ban',
      'unban',
      'share_allow',
      'share_deny',
    ]),
    userId: id,
  }),
  z.object({ action: z.enum(['mute_all', 'share_stop', 'end']) }),
  z.object({
    action: z.enum(['lock', 'waiting_room', 'chat', 'board', 'board_edit']),
    on: z.boolean(),
  }),
]);

/**
 * Live Meetings (Enterprise). Teachers (meetings:host) create meetings for their classes; invited
 * students join. Signed-in only; the meeting code in a link is just a lookup, never a pass.
 */
@RequireFeature('meetings')
@Controller('meetings')
export class MeetingsController {
  constructor(
    @Inject(MeetingsService) private readonly svc: MeetingsService,
    @Inject(RecordingsService) private readonly rec: RecordingsService,
  ) {}

  private who(a: AuthContext): Who {
    const student = a.roles.includes('student');
    if (!student && !a.permissions.has('meetings:host') && !a.permissions.has('academics:manage'))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    return { student, all: !student && a.permissions.has('academics:manage') };
  }

  @SessionOnly()
  @Get()
  list(@Auth() a: AuthContext) {
    return this.svc.list(actorOf(a), this.who(a));
  }

  @RequirePermission('meetings:host')
  @Get('audience')
  audience(@Auth() a: AuthContext) {
    return this.svc.audience(actorOf(a), a.permissions.has('academics:manage'));
  }

  @RequirePermission('meetings:host')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.create(
      actorOf(a),
      a.permissions.has('academics:manage'),
      createSchema.parse(raw),
    );
  }

  @SessionOnly()
  @Get('join/:code')
  async join(@Auth() a: AuthContext, @Param('code') code: string) {
    this.who(a);
    return {
      ...(await this.svc.join(
        actorOf(a),
        z
          .string()
          .regex(/^[A-Za-z0-9_-]{22}$/)
          .parse(code),
      )),
      recording: this.rec.enabled,
    };
  }

  @SessionOnly()
  @Get(':id')
  detail(@Auth() a: AuthContext, @Param('id') mid_: string) {
    return this.svc.detail(actorOf(a), this.who(a), id.parse(mid_));
  }

  @RequirePermission('meetings:host')
  @Post(':id/start')
  @HttpCode(200)
  start(@Auth() a: AuthContext, @Param('id') mid_: string) {
    return this.svc.start(actorOf(a), id.parse(mid_));
  }

  @RequirePermission('meetings:host')
  @Post(':id/cancel')
  @HttpCode(204)
  async cancel(@Auth() a: AuthContext, @Param('id') mid_: string) {
    await this.svc.cancel(actorOf(a), id.parse(mid_));
  }

  /**
   * The room's live events (server-sent): who is here, settings, chat, whiteboard ops, and
   * messages to me (muted, removed, share allowed...). The open stream is my presence in the room.
   */
  @SessionOnly()
  @Get(':id/stream')
  async stream(@Auth() a: AuthContext, @Param('id') mid_: string, @Res() reply: FastifyReply) {
    this.who(a);
    const raw = reply.raw;
    let open = true;
    const send = (e: Record<string, unknown>) => {
      if (open) raw.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    const end = () => {
      if (open) raw.end();
      open = false;
    };
    // Checks (invite, ban, lock, live) run before any byte is sent, so a refusal is a normal error.
    const headers = () => {
      void reply.hijack();
      raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store, no-transform',
        'x-content-type-options': 'nosniff',
        'x-accel-buffering': 'no',
      });
      raw.write('retry: 3000\n\n');
    };
    const buffered: Record<string, unknown>[] = [];
    let ready = false;
    const close = await this.svc.open(
      actorOf(a),
      id.parse(mid_),
      (e) => (ready ? send(e) : buffered.push(e)),
      end,
    );
    if (raw.destroyed) {
      close(); // the browser went away while the checks ran
      return;
    }
    headers();
    ready = true;
    for (const e of buffered) send(e);
    const beat = setInterval(() => open && raw.write(': ping\n\n'), HEARTBEAT_MS);
    const stop = setTimeout(end, STREAM_MS);
    raw.on('close', () => {
      open = false;
      clearInterval(beat);
      clearTimeout(stop);
      close();
    });
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/host')
  @HttpCode(200)
  host(@Auth() a: AuthContext, @Param('id') mid_: string, @Body() raw: unknown) {
    return this.svc.hostAction(actorOf(a), id.parse(mid_), hostSchema.parse(raw));
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/share-request')
  @HttpCode(200)
  shareRequest(@Auth() a: AuthContext, @Param('id') mid_: string, @Body() raw: unknown) {
    return this.svc.shareRequest(
      actorOf(a),
      id.parse(mid_),
      z.object({ on: z.boolean() }).parse(raw).on,
    );
  }

  @SessionOnly()
  @Get(':id/chat')
  chatHistory(@Auth() a: AuthContext, @Param('id') mid_: string) {
    return this.svc.chatHistory(actorOf(a), id.parse(mid_));
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/chat')
  @HttpCode(201)
  chat(@Auth() a: AuthContext, @Param('id') mid_: string, @Body() raw: unknown) {
    return this.svc.chat(
      actorOf(a),
      id.parse(mid_),
      z.object({ body: z.string().trim().min(1).max(1000) }).parse(raw).body,
    );
  }

  @SessionOnly()
  @Get(':id/board')
  board(@Auth() a: AuthContext, @Param('id') mid_: string) {
    return this.svc.board(actorOf(a), this.who(a), id.parse(mid_));
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/board')
  @HttpCode(200)
  boardOps(@Auth() a: AuthContext, @Param('id') mid_: string, @Body() raw: unknown) {
    return this.svc.boardOps(
      actorOf(a),
      id.parse(mid_),
      z.object({ ops: z.array(opSchema).min(1).max(50) }).parse(raw).ops,
    );
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/rtc/session')
  @HttpCode(200)
  rtcSession(@Auth() a: AuthContext, @Param('id') mid_: string) {
    return this.svc.rtcSession(actorOf(a), id.parse(mid_));
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/rtc/push')
  @HttpCode(200)
  rtcPush(@Auth() a: AuthContext, @Param('id') mid_: string, @Body() raw: unknown) {
    const b = z
      .object({
        offer: sdp,
        tracks: z.array(z.object({ mid, kind })).min(1).max(3),
      })
      .parse(raw);
    return this.svc.rtcPush(actorOf(a), id.parse(mid_), b.offer, b.tracks);
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/rtc/pull')
  @HttpCode(200)
  rtcPull(@Auth() a: AuthContext, @Param('id') mid_: string, @Body() raw: unknown) {
    const b = z
      .object({
        tracks: z
          .array(z.object({ userId: id, kind }))
          .min(1)
          .max(100),
      })
      .parse(raw);
    return this.svc.rtcPull(actorOf(a), id.parse(mid_), b.tracks);
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/rtc/renegotiate')
  @HttpCode(200)
  rtcRenegotiate(@Auth() a: AuthContext, @Param('id') mid_: string, @Body() raw: unknown) {
    return this.svc.rtcRenegotiate(
      actorOf(a),
      id.parse(mid_),
      z.object({ answer: sdp }).parse(raw).answer,
    );
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/rtc/close')
  @HttpCode(200)
  rtcClose(@Auth() a: AuthContext, @Param('id') mid_: string, @Body() raw: unknown) {
    return this.svc.rtcClose(
      actorOf(a),
      id.parse(mid_),
      z.object({ mids: z.array(mid).min(1).max(100) }).parse(raw).mids,
    );
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/recordings')
  @HttpCode(201)
  startRecording(@Auth() a: AuthContext, @Param('id') mid_: string) {
    this.who(a);
    return this.rec.start(actorOf(a), id.parse(mid_));
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/recordings/:rid/part')
  @HttpCode(200)
  recordingPart(
    @Auth() a: AuthContext,
    @Param('id') mid_: string,
    @Param('rid') rid: string,
    @Body() raw: unknown,
  ) {
    this.who(a);
    return this.rec.part(
      actorOf(a),
      id.parse(mid_),
      id.parse(rid),
      z.object({ n: z.number().int().min(1).max(10_000) }).parse(raw).n,
    );
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/recordings/:rid/complete')
  @HttpCode(200)
  recordingComplete(@Auth() a: AuthContext, @Param('id') mid_: string, @Param('rid') rid: string) {
    this.who(a);
    return this.rec.complete(actorOf(a), id.parse(mid_), id.parse(rid));
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/captions')
  @HttpCode(204)
  async caption(@Auth() a: AuthContext, @Param('id') mid_: string, @Body() raw: unknown) {
    this.who(a);
    const text = z
      .object({
        text: z
          .string()
          .max(2000)
          .transform((s) => s.replace(/\s+/g, ' ').trim())
          .pipe(z.string().min(1).max(500)),
      })
      .parse(raw).text;
    await this.rec.caption(actorOf(a), id.parse(mid_), text);
  }

  @SessionOnly()
  @Get(':id/recordings')
  recordings(@Auth() a: AuthContext, @Param('id') mid_: string) {
    return this.rec.list(actorOf(a), this.who(a), id.parse(mid_));
  }

  @SessionOnly()
  @Get(':id/recordings/:rid/video')
  recordingVideo(
    @Auth() a: AuthContext,
    @Param('id') mid_: string,
    @Param('rid') rid: string,
    @Query('download') download?: string,
  ) {
    return this.rec.video(actorOf(a), this.who(a), id.parse(mid_), id.parse(rid), download === '1');
  }

  @SessionOnly()
  @Get(':id/recordings/:rid/captions')
  async recordingCaptions(
    @Auth() a: AuthContext,
    @Param('id') mid_: string,
    @Param('rid') rid: string,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = z.enum(['json', 'vtt', 'srt']).default('json').parse(format);
    const r = await this.rec.captions(actorOf(a), this.who(a), id.parse(mid_), id.parse(rid), f);
    if (f === 'json') return r.body;
    reply.header(
      'content-type',
      f === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8',
    );
    if (f === 'srt') reply.header('content-disposition', contentDisposition(r.name));
    return r.body;
  }
}
