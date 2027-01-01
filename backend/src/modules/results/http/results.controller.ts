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
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { isoDate, name, text, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { sendPdf } from '../../fees/http/fees.controller.js';
import { RemarksService } from '../application/remarks.service.js';
import { ResultsService } from '../application/results.service.js';
import { ExamScheduleService } from '../application/schedule.service.js';

const scope = (a: AuthContext) => ({
  ...actorOf(a),
  admin:
    a.permissions.has('results:manage') ||
    a.permissions.has('results:approve') ||
    a.permissions.has('results:publish'),
});

const exam = z.object({
  name,
  type: z.enum(['monthly', 'midterm', 'final', 'annual', 'custom']),
  sessionId: uuid,
  termId: uuid.optional(),
  classId: uuid,
  papers: z
    .array(
      z
        .object({
          subjectId: uuid,
          maxMarks: z.number().int().min(1).max(1000),
          passMarks: z.number().int().min(0).max(1000),
          examDate: isoDate.optional(),
        })
        .refine((p) => p.passMarks <= p.maxMarks, 'pass marks cannot exceed maximum marks'),
    )
    .min(1)
    .max(40),
});
const sheetPdf = z.object({
  exam: z.string().trim().min(1).max(120),
  classes: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(80),
        rows: z
          .array(
            z.object({
              date: isoDate,
              subject: z.string().max(120).optional(),
              startTime: z.string().max(8).optional(),
              endTime: z.string().max(8).optional(),
              format: z.string().max(20).optional(),
              holiday: z.string().max(120).optional(),
            }),
          )
          .max(120),
      }),
    )
    .min(1)
    .max(80),
});
const holiday = z.object({ date: isoDate, name: name });
const notifyWho = z.object({
  students: z.boolean(),
  guardians: z.boolean(),
  teachers: z.boolean(),
  sms: z.boolean().default(false),
});
const generate = z.object({
  classIds: z.array(uuid).min(1).max(60),
  startDate: isoDate,
  skipWeekends: z.boolean().default(true),
  skipCalendarHolidays: z.boolean().default(true),
  holidays: z.array(holiday).max(40).default([]),
  papersPerDay: z.number().int().min(1).max(3).default(1),
  // Per grade name: do the sections sit the same paper on a day, or different papers?
  modes: z.record(z.string().max(100), z.enum(['same', 'rotate'])).default({}),
  seed: z.number().int().min(0).max(2_147_483_647),
  random: z.boolean().default(true),
});
const batch = z.object({
  name,
  type: z.enum(['monthly', 'midterm', 'final', 'annual', 'custom']),
  sessionId: uuid,
  termId: uuid.optional(),
  holidays: z.array(holiday).max(40).default([]),
  classes: z
    .array(
      z.object({
        classId: uuid,
        papers: z
          .array(
            z
              .object({
                subjectId: uuid,
                maxMarks: z.number().int().min(1).max(1000),
                passMarks: z.number().int().min(0).max(1000),
                examDate: isoDate,
                startTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
                durationMin: z.number().int().min(5).max(600),
                format: z.enum(['written', 'oral', 'practical', 'mcq']),
              })
              .refine((p) => p.passMarks <= p.maxMarks, 'pass marks cannot exceed maximum marks'),
          )
          .min(1)
          .max(40),
      }),
    )
    .min(1)
    .max(60)
    .refine((c) => new Set(c.map((x) => x.classId)).size === c.length, 'a class is listed twice'),
  // null = save the dates as a draft; nothing is announced yet.
  announce: notifyWho.nullable().default(null),
});
const marks = z.object({
  subjectId: uuid,
  marks: z
    .array(
      z.object({
        studentUserId: uuid,
        marks: z.number().min(0).max(1000).nullable(),
        absent: z.boolean().optional(),
      }),
    )
    .max(500),
});
const bands = z
  .object({
    bands: z
      .array(
        z.object({
          minPercent: z.number().int().min(0).max(100),
          grade: z.string().trim().min(1).max(15),
          remark: text(60).optional(),
        }),
      )
      .min(2)
      .max(15),
  })
  .refine(
    (b) =>
      new Set(b.bands.map((x) => x.minPercent)).size === b.bands.length &&
      new Set(b.bands.map((x) => x.grade)).size === b.bands.length,
    'grades and boundaries must be unique',
  );
const remark = z.object({
  studentUserId: uuid,
  sessionId: uuid,
  termId: uuid.optional(),
  category: z.enum([
    'academic',
    'behavior',
    'discipline',
    'participation',
    'attendance',
    'improvement',
    'general',
  ]),
  remark: z.string().trim().min(2).max(1000),
});
const comment = z.object({
  category: z.enum(['positive', 'improvement', 'academic', 'behavior', 'custom']),
  text: z.string().trim().min(2).max(500),
});
const skill = z.object({ name, maxRating: z.number().int().min(2).max(10).default(5) });
const rating = z.object({
  skillId: uuid,
  studentUserId: uuid,
  termId: uuid,
  rating: z.number().int().min(1).max(10),
  // A blank comment arrives as null from the form (PUT clears it).
  comment: text(300).nullish(),
});

@Controller('results')
export class ResultsController {
  constructor(
    @Inject(ResultsService) private readonly svc: ResultsService,
    @Inject(RemarksService) private readonly remarks: RemarksService,
    @Inject(ExamScheduleService) private readonly schedule: ExamScheduleService,
  ) {}

  @RequirePermission('results:read')
  @Get('exams')
  list(@Auth() a: AuthContext) {
    return this.svc.list(scope(a));
  }

  @RequirePermission('results:manage')
  @Post('exams')
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.create(actorOf(a), exam.parse(raw));
  }

  /** "Schedule exams": the classes to pick from, a random date sheet, and one exam per class. */
  @RequirePermission('results:manage')
  @Get('schedule/classes')
  scheduleClasses(@Auth() a: AuthContext) {
    return this.schedule.classes(actorOf(a));
  }

  @RequirePermission('results:manage')
  @Post('schedule/generate')
  @HttpCode(200)
  generateSheet(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.schedule.generate(actorOf(a), generate.parse(raw));
  }

  /** Download the date sheet as a PDF: one page for each class, so each class has its own. */
  @RequirePermission('results:manage')
  @Post('schedule/pdf')
  @HttpCode(200)
  async sheetPdf(
    @Auth() a: AuthContext,
    @Body() raw: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const b = sheetPdf.parse(raw);
    return sendPdf(reply, await this.schedule.sheetPdf(actorOf(a), b.exam, b.classes));
  }

  @RequirePermission('results:manage')
  @Get('schedule/pending')
  pendingBatches(@Auth() a: AuthContext) {
    return this.schedule.pendingBatches(actorOf(a));
  }

  @RequirePermission('results:manage')
  @Post('exams/batch')
  @HttpCode(201)
  createBatch(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.schedule.createBatch(actorOf(a), batch.parse(raw));
  }

  @RequirePermission('results:manage')
  @Post('exams/batch/:batchId/announce')
  @HttpCode(200)
  announceBatch(@Auth() a: AuthContext, @Param('batchId') batchId: string, @Body() raw: unknown) {
    return this.schedule.announce(actorOf(a), uuid.parse(batchId), notifyWho.parse(raw));
  }

  @RequirePermission('results:read')
  @Get('exams/:id/sheet')
  sheet(@Auth() a: AuthContext, @Param('id') id: string, @Query('subjectId') subjectId: string) {
    return this.svc.sheet(scope(a), uuid.parse(id), uuid.parse(subjectId));
  }

  @RequirePermission('results:enter')
  @Put('exams/:id/marks')
  save(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const b = marks.parse(raw);
    return this.svc.saveMarks(scope(a), uuid.parse(id), b.subjectId, b.marks);
  }

  @RequirePermission('results:enter')
  @Post('exams/:id/submit')
  @HttpCode(204)
  async submit(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.submit(scope(a), uuid.parse(id));
  }

  @RequirePermission('results:approve')
  @Post('exams/:id/return')
  @HttpCode(204)
  async back(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.returnToDraft(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('results:approve')
  @Post('exams/:id/approve')
  @HttpCode(204)
  async approve(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.approve(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('results:publish')
  @Post('exams/:id/publish')
  @HttpCode(204)
  async publish(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.publish(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('results:read')
  @Get('exams/:id/broadsheet')
  broadsheet(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.broadsheet(scope(a), uuid.parse(id));
  }

  @RequirePermission('results:read')
  @Get('exams/:id/report-card/:studentUserId')
  card(@Auth() a: AuthContext, @Param('id') id: string, @Param('studentUserId') sid: string) {
    return this.svc.reportCard(scope(a), uuid.parse(id), uuid.parse(sid));
  }

  @RequirePermission('results:read')
  @RequireFeature('report_cards')
  @Get('gradebook')
  gradebook(@Auth() a: AuthContext, @Query('classId') classId: string) {
    return this.svc.gradebook(scope(a), uuid.parse(classId));
  }

  @RequirePermission('results:read')
  @Get('grading-scale')
  getBands(@Auth() a: AuthContext) {
    return this.svc.getBands(actorOf(a));
  }

  @RequirePermission('results:manage')
  @Put('grading-scale')
  @HttpCode(204)
  async setBands(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.svc.setBands(actorOf(a), bands.parse(raw).bands);
  }

  @RequirePermission('results:read')
  @RequireFeature('report_cards')
  @Get('remarks')
  remarkList(@Auth() a: AuthContext, @Query('studentUserId') id: string) {
    return this.remarks.listRemarks(scope(a), uuid.parse(id));
  }

  @RequirePermission('results:enter')
  @RequireFeature('report_cards')
  @Post('remarks')
  @HttpCode(201)
  addRemark(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.remarks.addRemark(scope(a), remark.parse(raw));
  }

  @RequirePermission('results:read')
  @RequireFeature('report_cards')
  @Get('comments')
  comments(@Auth() a: AuthContext) {
    return this.remarks.listComments(actorOf(a));
  }

  @RequirePermission('results:enter')
  @RequireFeature('report_cards')
  @Post('comments')
  @HttpCode(201)
  addComment(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.remarks.addComment(actorOf(a), comment.parse(raw));
  }

  @RequirePermission('results:enter')
  @RequireFeature('report_cards')
  @Put('comments/:id')
  @HttpCode(204)
  async updateComment(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.remarks.updateComment(scope(a), uuid.parse(id), comment.parse(raw));
  }

  @RequirePermission('results:enter')
  @RequireFeature('report_cards')
  @Delete('comments/:id')
  @HttpCode(204)
  async removeComment(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.remarks.removeComment(scope(a), uuid.parse(id));
  }

  @RequirePermission('results:read')
  @RequireFeature('report_cards')
  @Get('skills')
  skills(@Auth() a: AuthContext) {
    return this.remarks.listSkills(actorOf(a));
  }

  @RequirePermission('results:manage')
  @RequireFeature('report_cards')
  @Post('skills')
  @HttpCode(201)
  addSkill(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.remarks.addSkill(actorOf(a), skill.parse(raw));
  }

  @RequirePermission('results:enter')
  @RequireFeature('report_cards')
  @Put('ratings')
  @HttpCode(204)
  async rate(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.remarks.rate(scope(a), rating.parse(raw));
  }

  @RequirePermission('results:read')
  @RequireFeature('report_cards')
  @Get('ratings')
  ratings(
    @Auth() a: AuthContext,
    @Query('studentUserId') sid: string,
    @Query('termId') tid: string,
  ) {
    return this.remarks.ratings(scope(a), uuid.parse(sid), uuid.parse(tid));
  }
}
