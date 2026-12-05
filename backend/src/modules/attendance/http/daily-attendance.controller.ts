import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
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
import { isoDate, month, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import {
  DailyAttendanceService,
  type DailyScope,
} from '../application/daily-attendance.service.js';
import { FaceCheckInService } from '../application/face-check-in.service.js';

const status = z.enum(['present', 'absent', 'late', 'leave']);
const scope = (a: AuthContext): DailyScope => ({
  ...actorOf(a),
  admin: a.permissions.has('academics:manage'),
});
const sheetQ = z.object({ classId: uuid, date: isoDate });
const reportQ = z.object({ classId: uuid, from: isoDate, to: isoDate });
const markBody = z.object({
  classId: uuid,
  date: isoDate,
  finalize: z.boolean().optional(),
  marks: z.array(z.object({ studentUserId: uuid, status })).max(500),
});
const recordBody = z.object({ userId: uuid, date: isoDate, status });
// A JPEG frame as base64 (640 px wide is about 60 KiB).
const frame = z
  .string()
  .max(400_000)
  .transform((v) => Buffer.from(v.replace(/^data:image\/jpeg;base64,/, ''), 'base64'));
const enrolBody = z.object({ consent: z.literal(true), frames: z.array(frame).length(3) });
const checkInBody = z.object({
  challengeId: uuid,
  frames: z.array(frame).length(3),
  location: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      accuracy: z.number().min(0).max(100_000),
    })
    .nullable(),
});
const photoId = z.string().uuid();

/** Cloudflare's visitor-location headers (added at the edge once the domain is live). */
function ipPoint(req: FastifyRequest) {
  const lat = Number(req.headers['cf-iplatitude']);
  const lng = Number(req.headers['cf-iplongitude']);
  return req.headers['cf-iplatitude'] && Number.isFinite(lat) && Number.isFinite(lng)
    ? { lat, lng }
    : undefined;
}

/** Staff check-in is for people who work at the institution, not for students or guardians. */
function assertStaff(a: AuthContext) {
  if (a.roles.every((r) => r === 'student' || r === 'guardian'))
    throw new AppError('AUTHZ_PERMISSION_DENIED');
}

@Controller()
export class DailyAttendanceController {
  constructor(
    @Inject(DailyAttendanceService) private readonly svc: DailyAttendanceService,
    @Inject(FaceCheckInService) private readonly faces: FaceCheckInService,
    @Inject(RateLimits) private readonly limits: RateLimits,
  ) {}

  private limitFace(a: AuthContext) {
    const r = this.limits.faceCheckIn.check(a.userId);
    if (!r.allowed) throw new AppError('RATE_LIMITED', undefined, r.retryAfterS);
  }

  @RequirePermission('attendance:read')
  @Get('class-attendance/sheet')
  sheet(@Auth() a: AuthContext, @Query() q: unknown) {
    const p = sheetQ.parse(q);
    return this.svc.sheet(scope(a), p.classId, p.date);
  }

  @RequirePermission('attendance:mark')
  @Put('class-attendance')
  mark(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.mark(scope(a), markBody.parse(raw));
  }

  @RequirePermission('attendance:read')
  @Get('class-attendance/report')
  report(@Auth() a: AuthContext, @Query() q: unknown) {
    const p = reportQ.parse(q);
    return this.svc.report(scope(a), p.classId, p.from, p.to);
  }

  /**
   * Plain check-in while the campus has no location yet (rollout); with a challenge id and three
   * frames, the face + location check-in (spec 2026-12-05).
   */
  @SessionOnly()
  @RequireFeature('staff_attendance')
  @Post('staff-attendance/check-in')
  @HttpCode(200)
  async checkIn(@Auth() a: AuthContext, @Body() raw: unknown, @Req() req: FastifyRequest) {
    assertStaff(a);
    const actor = actorOf(a);
    if (raw && typeof raw === 'object' && 'challengeId' in raw) {
      this.limitFace(a);
      const b = checkInBody.parse(raw);
      return this.faces.checkIn(actor, { ...b, ip: req.ip, ipPoint: ipPoint(req) });
    }
    await this.faces.assertPlainAllowed(actor);
    return this.svc.checkIn(actor);
  }

  /** A one-time head-turn challenge for the next check-in (60 s). */
  @SessionOnly()
  @RequireFeature('staff_attendance')
  @Get('staff-attendance/challenge')
  challenge(@Auth() a: AuthContext) {
    assertStaff(a);
    return this.faces.challenge(actorOf(a));
  }

  /** Face enrolment (first time, or once after the Owner allows a re-scan). */
  @SessionOnly()
  @RequireFeature('staff_attendance')
  @Post('staff-attendance/face')
  @HttpCode(204)
  async enrol(@Auth() a: AuthContext, @Body() raw: unknown) {
    assertStaff(a);
    this.limitFace(a);
    await this.faces.enrol(actorOf(a), enrolBody.parse(raw).frames);
  }

  /** A staff member's face status, for their page (Owner buttons). */
  @RequirePermission('faces:manage')
  @Get('staff-attendance/faces/:userId')
  faceOf(@Auth() a: AuthContext, @Param('userId') userId: string) {
    return this.faces.faceOf(actorOf(a), uuid.parse(userId));
  }

  @RequirePermission('faces:manage')
  @Post('staff-attendance/faces/:userId/rescan')
  @HttpCode(204)
  async grantRescan(@Auth() a: AuthContext, @Param('userId') userId: string) {
    await this.faces.grantRescan(actorOf(a), uuid.parse(userId));
  }

  @RequirePermission('faces:manage')
  @Delete('staff-attendance/faces/:userId')
  @HttpCode(204)
  async deleteFace(@Auth() a: AuthContext, @Param('userId') userId: string) {
    await this.faces.deleteFace(actorOf(a), uuid.parse(userId));
  }

  /** One day's check-ins with selfies and evidence, and the refused attempts. */
  @RequirePermission('staffattendance:manage')
  @RequireFeature('staff_attendance')
  @Get('staff-attendance/day')
  day(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.faces.day(actorOf(a), z.object({ date: isoDate }).parse(q).date);
  }

  @RequirePermission('staffattendance:manage')
  @RequireFeature('staff_attendance')
  @Get('staff-attendance/photos/:id')
  async photo(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const body = await this.faces.photo(actorOf(a), photoId.parse(id));
    reply.header('content-type', 'image/jpeg');
    reply.header('content-security-policy', "default-src 'none'; sandbox");
    return body;
  }

  @SessionOnly()
  @RequireFeature('staff_attendance')
  @Post('staff-attendance/check-out')
  @HttpCode(204)
  async checkOut(@Auth() a: AuthContext) {
    assertStaff(a);
    await this.svc.checkOut(actorOf(a));
  }

  @SessionOnly()
  @RequireFeature('staff_attendance')
  @Get('staff-attendance/me')
  async mine(@Auth() a: AuthContext) {
    assertStaff(a);
    const actor = actorOf(a);
    return { ...(await this.svc.myToday(actor)), ...(await this.faces.status(actor)) };
  }

  @RequirePermission('staffattendance:manage')
  @RequireFeature('staff_attendance')
  @Get('staff-attendance')
  month(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.staffMonth(actorOf(a), z.object({ month }).parse(q).month);
  }

  @RequirePermission('staffattendance:manage')
  @RequireFeature('staff_attendance')
  @Put('staff-attendance')
  @HttpCode(204)
  async record(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.svc.record(actorOf(a), recordBody.parse(raw));
  }
}
