import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, SessionOnly } from '../../../platform/authz/access.js';
import { ALL_CAMPUSES } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { PromotionsService } from '../../academics/application/promotions.service.js';
import { TimetableService } from '../../academics/application/timetable.service.js';
import { AssessmentsService } from '../../assessments/application/assessments.service.js';
import { AttendanceService } from '../../attendance/application/attendance.service.js';
import { DailyAttendanceService } from '../../attendance/application/daily-attendance.service.js';
import { CoursesService } from '../../courses/application/courses.service.js';
import { FeesService } from '../../fees/application/fees.service.js';
import { sendPdf } from '../../fees/http/fees.controller.js';
import { PeopleService } from '../../people/application/people.service.js';
import { ResultsService } from '../../results/application/results.service.js';

/**
 * What a student, or a guardian for their children, may see. Scope comes from the verified session
 * (own record / linked children) and never from a client-supplied id.
 */
@Controller('me')
export class MeController {
  constructor(
    @Inject(PeopleService) private readonly people: PeopleService,
    @Inject(CoursesService) private readonly courses: CoursesService,
    @Inject(AttendanceService) private readonly attendance: AttendanceService,
    @Inject(AssessmentsService) private readonly assessments: AssessmentsService,
    @Inject(FeesService) private readonly fees: FeesService,
    @Inject(TimetableService) private readonly timetable: TimetableService,
    @Inject(ResultsService) private readonly exams: ResultsService,
    @Inject(DailyAttendanceService) private readonly daily: DailyAttendanceService,
    @Inject(PromotionsService) private readonly promotions: PromotionsService,
  ) {}

  private async scope(a: AuthContext) {
    if (!a.institutionId) throw new AppError('TENANT_NOT_SELECTED');
    // Family reads: services filter to the caller's own/linked students; children may be in
    // different campuses.
    const actor = { institutionId: a.institutionId, userId: a.userId, campus: ALL_CAMPUSES };
    // Graduated students (and their guardians) keep read-only access to their records.
    const students = [
      ...(await this.people.ownedStudents(actor)),
      ...(await this.promotions.ownedAlumni(actor)),
    ];
    return { actor, students, ids: students.map((s) => s.userId) };
  }

  @SessionOnly()
  @Get('students')
  async students(@Auth() a: AuthContext) {
    return (await this.scope(a)).students;
  }

  @SessionOnly()
  @Get('courses')
  async myCourses(@Auth() a: AuthContext) {
    const s = await this.scope(a);
    return this.courses.forStudents(s.actor, s.ids);
  }

  @SessionOnly()
  @Get('attendance')
  async myAttendance(@Auth() a: AuthContext) {
    const s = await this.scope(a);
    return this.attendance.forStudents({ ...s.actor, all: false }, s.ids);
  }

  @SessionOnly()
  @Get('results')
  async myResults(@Auth() a: AuthContext) {
    const s = await this.scope(a);
    return this.assessments.forStudents({ ...s.actor, all: false }, s.ids);
  }

  @SessionOnly()
  @Get('fees')
  async myFees(@Auth() a: AuthContext) {
    const s = await this.scope(a);
    return this.fees.forStudents(s.actor, s.ids);
  }

  /** A voucher PDF, only for the caller's own or linked students. */
  @SessionOnly()
  @Get('fees/:id/pdf')
  async myFeePdf(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const s = await this.scope(a);
    return sendPdf(reply, await this.fees.pdf(s.actor, [z.string().uuid().parse(id)], s.ids));
  }

  @SessionOnly()
  @Get('class-attendance')
  async myClassAttendance(@Auth() a: AuthContext) {
    const s = await this.scope(a);
    return this.daily.forStudents(s.actor, s.ids);
  }

  @SessionOnly()
  @Get('timetable')
  async myTimetable(@Auth() a: AuthContext) {
    const s = await this.scope(a);
    return Promise.all(
      s.students.map(async (st) => ({
        studentUserId: st.userId,
        studentName: st.name,
        entries: await this.timetable.view(s.actor, { studentUserId: st.userId }),
      })),
    );
  }

  /** Published exam results and report cards only. */
  @SessionOnly()
  @Get('exam-results')
  async myExamResults(@Auth() a: AuthContext) {
    const s = await this.scope(a);
    return this.exams.forStudents(s.actor, s.ids);
  }
}
