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
import { AppError } from '../../../platform/errors/app-error.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { scopeOf } from '../../courses/http/courses.controller.js';
import { QUESTION_TYPES } from '../application/question-types.js';
import { QuizTakingService } from '../application/quiz-taking.service.js';
import { QuizzesService } from '../application/quizzes.service.js';

const id = z.string().uuid();
const when = z.iso.datetime({ offset: true });

const settingsBody = z
  .object({
    instructions: z.string().trim().max(4000).nullable().optional(),
    opensAt: when.nullable().optional(),
    closesAt: when.nullable().optional(),
    durationMinutes: z.number().int().min(1).max(600).nullable().optional(),
    maxAttempts: z.number().int().min(1).max(20).default(1),
    shuffleQuestions: z.boolean().default(false),
    shuffleOptions: z.boolean().default(false),
    scoring: z.enum(['highest', 'latest', 'first']).default('highest'),
    showAnswers: z.boolean().default(false),
    studentIds: z.array(id).max(500).optional(),
  })
  .refine((b) => !b.opensAt || !b.closesAt || new Date(b.closesAt) > new Date(b.opensAt), {
    message: 'closes before it opens',
    path: ['closesAt'],
  });

const questionBody = z.object({
  ref: z.string().trim().min(1).max(40),
  parentRef: z.string().trim().min(1).max(40).nullable().optional(),
  type: z.enum(QUESTION_TYPES),
  prompt: z.string().trim().min(1).max(4000),
  // The shape of `body` depends on `type`; the question-type registry validates it.
  body: z.unknown(),
  points: z.number().int().min(0).max(100),
  explanation: z.string().trim().max(2000).nullable().optional(),
  mediaFileId: id.nullable().optional(),
  skill: z.string().trim().max(60).nullable().optional(),
});
const questionsBody = z.object({ questions: z.array(questionBody).max(100) });

const marksBody = z.object({
  marks: z
    .array(
      z.object({
        questionId: id,
        points: z.number().min(0).max(100),
        feedback: z.string().trim().max(2000).nullable().optional(),
      }),
    )
    .max(100),
  feedback: z.string().trim().max(4000).nullable().optional(),
});

const answersBody = z.object({
  answers: z
    .record(id, z.unknown())
    .refine((a) => Object.keys(a).length <= 100, 'too many answers'),
});

const bankBody = z.object({
  type: z.enum(QUESTION_TYPES),
  prompt: z.string().trim().min(1).max(4000),
  body: z.unknown(),
  points: z.number().int().min(1).max(100),
  explanation: z.string().trim().max(2000).nullable().optional(),
  subjectId: id.nullable().optional(),
  mediaFileId: id.nullable().optional(),
  skill: z.string().trim().max(60).nullable().optional(),
  difficulty: z.enum(['easy', 'medium', 'hard']).nullable().optional(), // os-s9
  tags: z.array(z.string().trim().min(1).max(30)).max(10).optional(),
});

/**
 * Online quizzes. Teacher routes are tied to the existing course ownership check; student routes
 * are session-only and require the student role, then act only on the caller's own rows.
 * Static paths come before the `:id` ones so they are not captured by them.
 */
@RequireFeature('learning')
@Controller('quizzes')
export class QuizzesController {
  constructor(
    @Inject(QuizzesService) private readonly teacher: QuizzesService,
    @Inject(QuizTakingService) private readonly taking: QuizTakingService,
  ) {}

  /** Students only: a quiz is taken by the person it is assigned to, never on their behalf. */
  private student(a: AuthContext) {
    if (!a.roles.includes('student')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    return actorOf(a);
  }

  // ── Student ────────────────────────────────────────────────────────────

  @SessionOnly()
  @Get('mine')
  mine(@Auth() a: AuthContext) {
    return this.taking.listMine(this.student(a));
  }

  @SessionOnly()
  @Get('mine/:quizId')
  info(@Auth() a: AuthContext, @Param('quizId') quizId: string) {
    return this.taking.info(this.student(a), id.parse(quizId));
  }

  @SessionOnly()
  @Post('mine/:quizId/start')
  @HttpCode(200)
  start(@Auth() a: AuthContext, @Param('quizId') quizId: string) {
    return this.taking.start(this.student(a), id.parse(quizId));
  }

  @SessionOnly()
  @Get('my-attempts/:attemptId')
  attempt(@Auth() a: AuthContext, @Param('attemptId') attemptId: string) {
    return this.taking.attempt(this.student(a), id.parse(attemptId));
  }

  @SessionOnly()
  @Put('my-attempts/:attemptId/answers')
  @HttpCode(200)
  save(@Auth() a: AuthContext, @Param('attemptId') attemptId: string, @Body() raw: unknown) {
    return this.taking.saveAnswers(
      this.student(a),
      id.parse(attemptId),
      answersBody.parse(raw).answers,
    );
  }

  @SessionOnly()
  @Post('my-attempts/:attemptId/submit')
  @HttpCode(200)
  submit(@Auth() a: AuthContext, @Param('attemptId') attemptId: string) {
    return this.taking.submit(this.student(a), id.parse(attemptId));
  }

  // ── Question bank ──────────────────────────────────────────────────────

  @RequirePermission('assessments:manage')
  @Get('bank')
  bank(
    @Auth() a: AuthContext,
    @Query('subjectId') subjectId?: string,
    @Query('type') type?: string,
    @Query('q') q?: string,
  ) {
    return this.teacher.listBank(scopeOf(a), {
      subjectId: subjectId ? id.parse(subjectId) : undefined,
      type: type ? z.enum(QUESTION_TYPES).parse(type) : undefined,
      q: q ? z.string().trim().max(100).parse(q) : undefined,
    });
  }

  @RequirePermission('assessments:manage')
  @Post('bank')
  @HttpCode(201)
  addToBank(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.teacher.addToBank(scopeOf(a), bankBody.parse(raw));
  }

  @RequirePermission('assessments:manage')
  @Delete('bank/:bankId')
  @HttpCode(204)
  async archiveBank(@Auth() a: AuthContext, @Param('bankId') bankId: string) {
    await this.teacher.archiveBank(scopeOf(a), id.parse(bankId));
  }

  // ── Teacher: attempts and marking ──────────────────────────────────────

  @RequirePermission('assessments:read')
  @Get('attempts/:attemptId')
  review(@Auth() a: AuthContext, @Param('attemptId') attemptId: string) {
    return this.teacher.review(scopeOf(a), id.parse(attemptId));
  }

  @RequirePermission('assessments:manage')
  @Put('attempts/:attemptId/marks')
  @HttpCode(200)
  mark(@Auth() a: AuthContext, @Param('attemptId') attemptId: string, @Body() raw: unknown) {
    return this.teacher.mark(scopeOf(a), id.parse(attemptId), marksBody.parse(raw));
  }

  // ── Teacher: building ──────────────────────────────────────────────────

  @RequirePermission('assessments:read')
  @Get('by-assessment/:assessmentId')
  get(@Auth() a: AuthContext, @Param('assessmentId') assessmentId: string) {
    return this.teacher.get(scopeOf(a), id.parse(assessmentId));
  }

  @RequirePermission('assessments:manage')
  @Put('by-assessment/:assessmentId/settings')
  @HttpCode(200)
  settings(
    @Auth() a: AuthContext,
    @Param('assessmentId') assessmentId: string,
    @Body() raw: unknown,
  ) {
    return this.teacher.saveSettings(scopeOf(a), id.parse(assessmentId), settingsBody.parse(raw));
  }

  @RequirePermission('assessments:manage')
  @Put('by-assessment/:assessmentId/questions')
  @HttpCode(200)
  questions(
    @Auth() a: AuthContext,
    @Param('assessmentId') assessmentId: string,
    @Body() raw: unknown,
  ) {
    return this.teacher.saveQuestions(
      scopeOf(a),
      id.parse(assessmentId),
      questionsBody.parse(raw).questions,
    );
  }

  @RequirePermission('assessments:manage')
  @Post('by-assessment/:assessmentId/go-live')
  @HttpCode(200)
  goLive(@Auth() a: AuthContext, @Param('assessmentId') assessmentId: string) {
    return this.teacher.goLive(scopeOf(a), id.parse(assessmentId));
  }

  @RequirePermission('assessments:manage')
  @Post('by-assessment/:assessmentId/close')
  @HttpCode(200)
  close(@Auth() a: AuthContext, @Param('assessmentId') assessmentId: string) {
    return this.teacher.close(scopeOf(a), id.parse(assessmentId));
  }

  @RequirePermission('assessments:read')
  @Get('by-assessment/:assessmentId/attempts')
  attempts(@Auth() a: AuthContext, @Param('assessmentId') assessmentId: string) {
    return this.teacher.attempts(scopeOf(a), id.parse(assessmentId));
  }

  @RequirePermission('assessments:read')
  @Get('by-assessment/:assessmentId/analytics')
  analytics(@Auth() a: AuthContext, @Param('assessmentId') assessmentId: string) {
    return this.teacher.analytics(scopeOf(a), id.parse(assessmentId));
  }
}
