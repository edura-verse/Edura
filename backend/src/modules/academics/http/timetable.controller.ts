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
} from '@nestjs/common';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { TimetableService } from '../application/timetable.service.js';
import { hhmm, name, uuid } from './schemas.js';

const period = z
  .object({
    periodNo: z.number().int().min(1).max(30),
    name,
    startsAt: hhmm,
    endsAt: hhmm,
    isBreak: z.boolean().optional(),
  })
  .refine((p) => p.endsAt > p.startsAt, { message: 'must end after it starts', path: ['endsAt'] });
const day = z.number().int().min(1).max(7);
/** A lesson is either a course, or a class and a subject. */
const entry = z
  .object({
    courseId: uuid.optional(),
    classId: uuid.optional(),
    subjectId: uuid.optional(),
    day,
    periodId: uuid,
    teacherUserId: uuid.nullable().optional(),
    roomId: uuid.nullable().optional(),
  })
  .refine((e) => e.courseId || (e.classId && e.subjectId), {
    message: 'choose a course, or a class and a subject',
    path: ['courseId'],
  });
const slot = z.object({
  classId: uuid,
  day: z.coerce.number().int().min(1).max(7),
  periodId: uuid,
});
const viewQ = z.object({
  classId: uuid.optional(),
  teacherUserId: uuid.optional(),
  roomId: uuid.optional(),
});

@Controller('timetable')
export class TimetableController {
  constructor(@Inject(TimetableService) private readonly svc: TimetableService) {}

  /** Working days of the institute (ISO weekdays). Any signed-in member: the grid needs it. */
  @SessionOnly()
  @Get('days')
  async days(@Auth() a: AuthContext) {
    return { days: await this.svc.workingDays(actorOf(a)) };
  }

  /** The bell times. Any signed-in member: students' and parents' timetables are drawn from them. */
  @SessionOnly()
  @Get('periods')
  periods(@Auth() a: AuthContext) {
    return this.svc.listPeriods(actorOf(a));
  }

  @RequirePermission('academics:manage')
  @Post('periods')
  @HttpCode(201)
  createPeriod(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createPeriod(actorOf(a), period.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Delete('periods/:id')
  @HttpCode(204)
  async deletePeriod(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.deletePeriod(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('academics:manage')
  @Put('entries')
  setEntry(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.setEntry(actorOf(a), entry.parse(raw));
  }

  @RequirePermission('academics:manage')
  @Delete('entries')
  @HttpCode(204)
  async clear(@Auth() a: AuthContext, @Query() q: unknown) {
    const s = slot.parse(q);
    await this.svc.clearEntry(actorOf(a), s.classId, s.day, s.periodId);
  }

  @RequirePermission('academics:read')
  @Get('view')
  view(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.svc.view(actorOf(a), viewQ.parse(q));
  }
}
