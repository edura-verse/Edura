import { Body, Controller, Get, HttpCode, Inject, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate, month, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import {
  DailyAttendanceService,
  type DailyScope,
} from '../application/daily-attendance.service.js';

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

/** Staff check-in is for people who work at the institution, not for students or guardians. */
function assertStaff(a: AuthContext) {
  if (a.roles.every((r) => r === 'student' || r === 'guardian'))
    throw new AppError('AUTHZ_PERMISSION_DENIED');
}

@Controller()
export class DailyAttendanceController {
  constructor(@Inject(DailyAttendanceService) private readonly svc: DailyAttendanceService) {}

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

  @SessionOnly()
  @RequireFeature('staff_attendance')
  @Post('staff-attendance/check-in')
  @HttpCode(200)
  checkIn(@Auth() a: AuthContext) {
    assertStaff(a);
    return this.svc.checkIn(actorOf(a));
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
  mine(@Auth() a: AuthContext) {
    assertStaff(a);
    return this.svc.myToday(actorOf(a));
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
