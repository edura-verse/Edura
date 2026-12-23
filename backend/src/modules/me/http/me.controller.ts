import { Body, Controller, Get, HttpCode, Inject, Param, Post, Res } from '@nestjs/common';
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
import { OnlinePaymentsService } from '../../fees/application/online-payments.service.js'; // os-s2
import { ReceiptsService } from '../../fees/application/receipts.service.js'; // os-s2
import { sendPdf } from '../../fees/http/fees.controller.js';
import { PeopleService } from '../../people/application/people.service.js';
import { ResultsService } from '../../results/application/results.service.js';
import { ExamScheduleService } from '../../results/application/schedule.service.js';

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
    @Inject(ExamScheduleService) private readonly examDates: ExamScheduleService,
    @Inject(DailyAttendanceService) private readonly daily: DailyAttendanceService,
    @Inject(PromotionsService) private readonly promotions: PromotionsService,
    @Inject(ReceiptsService) private readonly receipts: ReceiptsService, // os-s2
    @Inject(OnlinePaymentsService) private readonly online: OnlinePaymentsService, // os-s2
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

  // os-s2: payments, receipts and Pay online, for the caller's own or linked students only.
  @SessionOnly()
  @Get('fees/:id/payments')
  async myFeePayments(@Auth() a: AuthContext, @Param('id') id: string) {
    const s = await this.scope(a);
    return this.receipts.paymentsOfVoucher(s.actor, z.string().uuid().parse(id), s.ids);
  }

  @SessionOnly()
  @Get('receipts')
  async myReceipts(@Auth() a: AuthContext) {
    const s = await this.scope(a);
    return this.receipts.list(s.actor, { onlyStudents: s.ids });
  }

  @SessionOnly()
  @Get('receipts/:no')
  async myReceipt(@Auth() a: AuthContext, @Param('no') no: string) {
    const s = await this.scope(a);
    return this.receipts.byNo(
      s.actor,
      z.coerce.number().int().min(1).max(2_147_483_647).parse(no),
      s.ids,
    );
  }

  @SessionOnly()
  @Get('receipts/:no/pdf')
  async myReceiptPdf(
    @Auth() a: AuthContext,
    @Param('no') no: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const s = await this.scope(a);
    const n = z.coerce.number().int().min(1).max(2_147_483_647).parse(no);
    return sendPdf(reply, await this.receipts.pdf(s.actor, n, s.ids));
  }

  @SessionOnly()
  @Get('payments/status')
  async payStatus(@Auth() a: AuthContext) {
    return this.online.availability((await this.scope(a)).actor);
  }

  @SessionOnly()
  @Post('fees/:id/pay-online')
  @HttpCode(201)
  async payOnline(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const s = await this.scope(a);
    const b = z
      .object({
        amountMinor: z.number().int().min(1).max(2_147_483_647).optional(),
        idempotencyKey: z.string().uuid(),
      })
      .parse(raw);
    return this.online.createIntent(s.actor, s.ids, z.string().uuid().parse(id), b);
  }

  @SessionOnly()
  @Get('payments/:intentId')
  async myPayment(@Auth() a: AuthContext, @Param('intentId') id: string) {
    const s = await this.scope(a);
    return this.online.intent(s.actor, s.ids, z.string().uuid().parse(id));
  }

  /** Sandbox only (refused in production): stands in for the provider and settles the payment. */
  @SessionOnly()
  @Post('payments/:intentId/sandbox')
  @HttpCode(200)
  async sandboxPay(@Auth() a: AuthContext, @Param('intentId') id: string, @Body() raw: unknown) {
    const s = await this.scope(a);
    const b = z.object({ outcome: z.enum(['success', 'fail']) }).parse(raw);
    return this.online.sandboxComplete(s.actor, s.ids, z.string().uuid().parse(id), b.outcome);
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

  /** Announced exam date sheets of the caller's own or linked students' classes. */
  @SessionOnly()
  @Get('exam-dates')
  async myExamDates(@Auth() a: AuthContext) {
    const s = await this.scope(a);
    return this.examDates.datesForStudents(s.actor, s.ids);
  }

  /** Published exam results and report cards only. */
  @SessionOnly()
  @Get('exam-results')
  async myExamResults(@Auth() a: AuthContext) {
    const s = await this.scope(a);
    return this.exams.forStudents(s.actor, s.ids);
  }
}
