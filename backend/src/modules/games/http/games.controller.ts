import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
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
import { GamesService, itemSchema } from '../application/games.service.js';

const id = z.string().uuid();
const title = z.object({ title: z.string().trim().min(1).max(200) });

/** Play & Learn. Teachers: course files, topics, levels, items. Students: under /games/play. */
@RequireFeature('games')
@Controller('games')
export class GamesController {
  constructor(@Inject(GamesService) private readonly svc: GamesService) {}

  private student(a: AuthContext) {
    if (!a.roles.includes('student')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    return actorOf(a);
  }

  // ── Student ────────────────────────────────────────────────────────────
  @SessionOnly()
  @Get('play')
  courses(@Auth() a: AuthContext) {
    return this.svc.courses(this.student(a));
  }

  @SessionOnly()
  @Get('play/courses/:courseId')
  topics(@Auth() a: AuthContext, @Param('courseId') c: string) {
    return this.svc.topics(this.student(a), id.parse(c));
  }

  @SessionOnly()
  @Get('play/topics/:topicId')
  topic(@Auth() a: AuthContext, @Param('topicId') t: string) {
    return this.svc.topic(this.student(a), id.parse(t));
  }

  @SessionOnly()
  @Post('play/levels/:levelId/start')
  @HttpCode(200)
  start(@Auth() a: AuthContext, @Param('levelId') l: string, @Body() raw: unknown) {
    const { game } = z.object({ game: z.string().max(20) }).parse(raw);
    return this.svc.start(this.student(a), id.parse(l), game);
  }

  @SessionOnly()
  @Post('play/topics/:topicId/quiz')
  @HttpCode(200)
  quiz(@Auth() a: AuthContext, @Param('topicId') t: string) {
    return this.svc.startQuiz(this.student(a), id.parse(t));
  }

  @SessionOnly()
  @Post('play/topics/:topicId/next')
  @HttpCode(200)
  keepGoing(@Auth() a: AuthContext, @Param('topicId') t: string) {
    return this.svc.next(this.student(a), id.parse(t));
  }

  @SessionOnly()
  @Get('play/plays/:playId')
  play(@Auth() a: AuthContext, @Param('playId') p: string) {
    return this.svc.play(this.student(a), id.parse(p));
  }

  @SessionOnly()
  @Post('play/plays/:playId/answers')
  @HttpCode(200)
  answer(@Auth() a: AuthContext, @Param('playId') p: string, @Body() raw: unknown) {
    const b = z.object({ round: z.number().int().min(0).max(50), answer: z.unknown() }).parse(raw);
    return this.svc.answer(this.student(a), id.parse(p), b.round, b.answer);
  }

  // ── Super admin: which classes have Play & Learn (per campus) ─────────
  @RequirePermission('settings:manage')
  @Get('classes')
  classes(@Auth() a: AuthContext) {
    return this.svc.classes(actorOf(a));
  }

  @RequirePermission('settings:manage')
  @Put('classes')
  setClasses(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { names } = z
      .object({ names: z.array(z.string().trim().min(1).max(200)).max(200) })
      .parse(raw);
    return this.svc.setClasses(actorOf(a), names);
  }

  // ── Teacher ────────────────────────────────────────────────────────────
  /** Raw file bytes (Content-Type: application/octet-stream), the file name in the query string. */
  @RequirePermission('games:manage')
  @Post('courses/:courseId/file')
  @HttpCode(201)
  upload(
    @Auth() a: AuthContext,
    @Param('courseId') c: string,
    @Body() body: unknown,
    @Query('name') name?: string,
  ) {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    return this.svc.upload(
      scopeOf(a),
      id.parse(c),
      z.string().trim().max(200).optional().parse(name) || 'Course file',
      new Uint8Array(body),
    );
  }

  @RequirePermission('games:manage')
  @Get('courses/:courseId')
  outline(@Auth() a: AuthContext, @Param('courseId') c: string) {
    return this.svc.outline(scopeOf(a), id.parse(c));
  }

  @RequirePermission('games:manage')
  @Post('courses/:courseId/topics')
  @HttpCode(201)
  createTopic(@Auth() a: AuthContext, @Param('courseId') c: string, @Body() raw: unknown) {
    return this.svc.createTopic(scopeOf(a), id.parse(c), title.parse(raw).title);
  }

  @RequirePermission('games:manage')
  @Patch('topics/:topicId')
  patchTopic(@Auth() a: AuthContext, @Param('topicId') t: string, @Body() raw: unknown) {
    return this.svc.patchTopic(
      scopeOf(a),
      id.parse(t),
      z
        .object({
          title: z.string().trim().min(1).max(200).optional(),
          status: z.enum(['draft', 'published', 'archived']).optional(),
          position: z.number().int().min(0).max(10000).optional(),
        })
        .parse(raw),
    );
  }

  @RequirePermission('games:manage')
  @Get('topics/:topicId/progress')
  progress(@Auth() a: AuthContext, @Param('topicId') t: string) {
    return this.svc.progress(scopeOf(a), id.parse(t));
  }

  @RequirePermission('games:manage')
  @Post('topics/:topicId/levels')
  @HttpCode(201)
  createLevel(@Auth() a: AuthContext, @Param('topicId') t: string, @Body() raw: unknown) {
    return this.svc.createLevel(scopeOf(a), id.parse(t), title.parse(raw).title);
  }

  @RequirePermission('games:manage')
  @Patch('levels/:levelId')
  patchLevel(@Auth() a: AuthContext, @Param('levelId') l: string, @Body() raw: unknown) {
    return this.svc.patchLevel(
      scopeOf(a),
      id.parse(l),
      z
        .object({
          title: z.string().trim().min(1).max(200).optional(),
          topicId: id.optional(),
          position: z.number().int().min(0).max(10000).optional(),
          archived: z.boolean().optional(),
        })
        .parse(raw),
    );
  }

  @RequirePermission('games:manage')
  @Post('levels/:levelId/merge')
  @HttpCode(200)
  merge(@Auth() a: AuthContext, @Param('levelId') l: string, @Body() raw: unknown) {
    return this.svc.mergeLevel(
      scopeOf(a),
      id.parse(l),
      z.object({ intoLevelId: id }).parse(raw).intoLevelId,
    );
  }

  @RequirePermission('games:manage')
  @Post('levels/:levelId/items')
  @HttpCode(201)
  addItem(@Auth() a: AuthContext, @Param('levelId') l: string, @Body() raw: unknown) {
    return this.svc.addItem(scopeOf(a), id.parse(l), itemSchema.parse(raw));
  }

  @RequirePermission('games:manage')
  @Patch('items/:itemId')
  patchItem(@Auth() a: AuthContext, @Param('itemId') i: string, @Body() raw: unknown) {
    return this.svc.patchItem(
      scopeOf(a),
      id.parse(i),
      z
        .object({
          item: itemSchema.optional(),
          levelId: id.optional(),
          archived: z.boolean().optional(),
        })
        .parse(raw),
    );
  }
}
