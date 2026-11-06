import { Body, Controller, Get, HttpCode, Inject, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { scopeOf } from '../../courses/http/courses.controller.js';
import { AttendanceService } from '../application/attendance.service.js';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), 'not a real date');
const sheetQuery = z.object({ courseId: z.string().uuid(), date: isoDate });
const summaryQuery = z.object({ courseId: z.string().uuid() });
const markBody = z.object({
  courseId: z.string().uuid(),
  date: isoDate,
  marks: z
    .array(
      z.object({
        studentUserId: z.string().uuid(),
        status: z.enum(['present', 'absent', 'late', 'leave']),
      }),
    )
    .max(500),
});

@Controller('attendance')
export class AttendanceController {
  constructor(@Inject(AttendanceService) private readonly attendance: AttendanceService) {}

  @RequirePermission('attendance:read')
  @Get('sheet')
  sheet(@Auth() a: AuthContext, @Query() q: unknown) {
    const { courseId, date } = sheetQuery.parse(q);
    return this.attendance.sheet(scopeOf(a), courseId, date);
  }

  @RequirePermission('attendance:mark')
  @Put()
  @HttpCode(200)
  mark(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.attendance.mark(scopeOf(a), markBody.parse(raw));
  }

  @RequirePermission('attendance:read')
  @Get('summary')
  summary(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.attendance.summary(scopeOf(a), summaryQuery.parse(q).courseId);
  }
}
