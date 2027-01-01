import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorIn, actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { ExamBuilderService } from '../application/exam-builder.service.js';
import { GenerationService } from '../application/generation.service.js';
import { AiSettingsService, settingsInput } from '../application/settings.service.js';
import { TemplatesService, templateInput } from '../application/templates.service.js';
import { UsageService } from '../application/usage.service.js';
import { KINDS } from '../domain/kinds.js';

const pageNo = z.coerce.number().int().min(1).max(300).optional();
const sourceQuery = z.object({
  name: z.string().trim().max(200).optional(),
  from: pageNo,
  to: pageNo,
});
const createBody = z.object({
  kind: z.enum(KINDS),
  inputs: z.record(z.string(), z.unknown()),
  title: z.string().trim().min(1).max(200).optional(),
  /** Made when the form opens: a double click or a retry returns the first generation. */
  idempotencyKey: uuid,
  /** Organization level: which campus the generation belongs to (the campus menu does the same inside a campus). */
  campusId: uuid.optional(),
});
const listQuery = z.object({
  kind: z.enum(KINDS).optional(),
  status: z.enum(['queued', 'running', 'done', 'failed']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
const editBody = z
  .object({ title: z.string().trim().min(1).max(200).optional(), output: z.unknown().optional() })
  .refine(
    (v) => v.title !== undefined || v.output !== undefined,
    'change the title or the content',
  );
const bankBody = z.object({
  questionIds: z.array(z.string().max(40)).max(60).optional(),
  subjectId: uuid.nullable().optional(),
});

/**
 * The AI teacher suite (Enterprise plan feature `ai_teacher`, permission `ai:use`). Every generation
 * is private to the person who made it and carries the "AI-generated draft" label.
 */
@RequireFeature('ai_teacher')
@Controller('ai-tools')
export class AiToolsController {
  constructor(
    @Inject(GenerationService) private readonly gen: GenerationService,
    @Inject(AiSettingsService) private readonly settings: AiSettingsService,
    @Inject(TemplatesService) private readonly templates: TemplatesService,
    @Inject(UsageService) private readonly usage: UsageService,
    @Inject(ExamBuilderService) private readonly builder: ExamBuilderService,
  ) {}

  @RequirePermission('ai:use')
  @Get('status')
  status(@Auth() a: AuthContext) {
    return this.settings.status(actorOf(a));
  }

  /** Raw PDF bytes (Content-Type: application/octet-stream). Answers with its text; nothing is kept. */
  @RequirePermission('ai:use')
  @Post('source')
  @HttpCode(200)
  source(@Auth() a: AuthContext, @Body() body: unknown, @Query() raw: unknown) {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    const q = sourceQuery.parse(raw);
    return this.gen.readPdf(actorOf(a), new Uint8Array(body), q.name || 'PDF', q);
  }

  // ── generations ─────────────────────────────────────────────────────

  @RequirePermission('ai:use')
  @Post('generations')
  async create(
    @Auth() a: AuthContext,
    @Body() raw: unknown,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const b = createBody.parse(raw);
    const s = actorIn(a, b.campusId);
    // Suggestions for a paper are only for the teacher who is setting it.
    const paper = (b.inputs as { paper?: { examId?: string; subjectId?: string } }).paper;
    if (b.kind === 'exam_questions' && paper)
      await this.builder.assertCanSuggest(
        { ...s, reviewer: a.permissions.has('papers:review') },
        uuid.parse(paper.examId),
        uuid.parse(paper.subjectId),
      );
    const r = await this.gen.create(s, b);
    res.code(r.status === 'done' ? 201 : r.status === 'failed' ? 200 : 202);
    return r;
  }

  @RequirePermission('ai:use')
  @Get('generations')
  list(@Auth() a: AuthContext, @Query() raw: unknown) {
    return this.gen.list(actorOf(a), listQuery.parse(raw));
  }

  @RequirePermission('ai:use')
  @Get('generations/:id')
  get(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.gen.get(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('ai:use')
  @Patch('generations/:id')
  edit(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.gen.edit(actorOf(a), uuid.parse(id), editBody.parse(raw));
  }

  @RequirePermission('ai:use')
  @Delete('generations/:id')
  @HttpCode(204)
  async archive(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.gen.archive(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('ai:use')
  @Get('generations/:id/print')
  print(@Auth() a: AuthContext, @Param('id') id: string, @Query('key') key?: string) {
    return this.gen.print(actorOf(a), uuid.parse(id), key === '1');
  }

  @RequirePermission('ai:use')
  @Post('generations/:id/retry')
  @HttpCode(202)
  retry(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.gen.retry(actorOf(a), uuid.parse(id));
  }

  @RequirePermission('ai:use')
  @Post('generations/:id/regenerate')
  @HttpCode(200)
  regenerate(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const b = z.object({ part: z.string().trim().min(1).max(40) }).parse(raw);
    return this.gen.regenerate(actorOf(a), uuid.parse(id), b.part);
  }

  @RequirePermission('ai:use')
  @Post('generations/:id/save-to-bank')
  @HttpCode(200)
  saveToBank(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    return this.gen.saveToBank(actorOf(a), uuid.parse(id), bankBody.parse(raw ?? {}));
  }

  // ── template library ────────────────────────────────────────────────

  @RequirePermission('ai:use')
  @Get('templates')
  templateList(@Auth() a: AuthContext, @Query('kind') kind?: string) {
    return this.templates.list(actorOf(a), kind ? z.enum(KINDS).parse(kind) : undefined);
  }

  @RequirePermission('ai:use')
  @Post('templates')
  @HttpCode(201)
  templateCreate(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.templates.create(actorOf(a), templateInput.parse(raw));
  }

  @RequirePermission('ai:use')
  @Delete('templates/:id')
  @HttpCode(204)
  async templateRemove(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.templates.remove(actorOf(a), uuid.parse(id), a.permissions.has('settings:manage'));
  }

  // ── settings and analytics (administrators) ─────────────────────────

  @RequirePermission('settings:manage')
  @Get('settings')
  getSettings(@Auth() a: AuthContext) {
    return this.settings.settings(actorOf(a));
  }

  @RequirePermission('settings:manage')
  @Put('settings')
  @HttpCode(204)
  async putSettings(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.settings.update(actorOf(a), settingsInput.parse(raw));
  }

  @RequirePermission('settings:manage')
  @Get('usage')
  usageOf(@Auth() a: AuthContext, @Query('days') days?: string) {
    return this.usage.usage(
      actorOf(a),
      z.coerce.number().int().min(1).max(90).default(30).parse(days),
    );
  }
}
