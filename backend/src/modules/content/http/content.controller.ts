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
import { scopeOf } from '../../courses/http/courses.controller.js';
import { ContentService } from '../application/content.service.js';

const id = z.string().uuid();
const when = z.iso.datetime({ offset: true });
const nodeBody = z.object({
  kind: z.enum(['chapter', 'section', 'lesson']),
  parentId: id.nullable().optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable().optional(),
  skill: z.string().trim().max(60).nullable().optional(),
});
const patchBody = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  skill: z.string().trim().max(60).nullable().optional(),
  status: z.enum(['draft', 'published']).optional(),
  visibleFrom: when.nullable().optional(),
});
const blocksBody = z.object({
  blocks: z
    .array(
      z.object({
        kind: z.enum(['text', 'image', 'audio', 'pdf', 'link', 'quiz']),
        body: z.string().trim().max(20_000).nullable().optional(),
        caption: z.string().trim().max(500).nullable().optional(),
        fileId: id.nullable().optional(),
        assessmentId: id.nullable().optional(),
      }),
    )
    .max(100),
});

/** Course outlines and lessons. Static paths first, then the `:id` ones. */
@Controller('content')
export class ContentController {
  constructor(@Inject(ContentService) private readonly content: ContentService) {}

  private student(a: AuthContext) {
    if (!a.roles.includes('student')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    return actorOf(a);
  }

  // ── Student ────────────────────────────────────────────────────────────
  @SessionOnly()
  @Get('mine/courses/:courseId')
  myCourse(@Auth() a: AuthContext, @Param('courseId') courseId: string) {
    return this.content.myCourse(this.student(a), id.parse(courseId));
  }

  @SessionOnly()
  @Get('mine/lessons/:nodeId')
  myLesson(@Auth() a: AuthContext, @Param('nodeId') nodeId: string) {
    return this.content.myLesson(this.student(a), id.parse(nodeId));
  }

  @SessionOnly()
  @Post('mine/lessons/:nodeId/complete')
  @HttpCode(200)
  complete(@Auth() a: AuthContext, @Param('nodeId') nodeId: string) {
    return this.content.complete(this.student(a), id.parse(nodeId));
  }

  @SessionOnly()
  @Post('mine/lessons/:nodeId/ping')
  @HttpCode(204)
  async ping(@Auth() a: AuthContext, @Param('nodeId') nodeId: string, @Body() raw: unknown) {
    await this.content.ping(
      this.student(a),
      id.parse(nodeId),
      z.object({ seconds: z.number().int().min(0).max(60) }).parse(raw).seconds,
    );
  }

  // ── Teacher ────────────────────────────────────────────────────────────
  @RequirePermission('assessments:read')
  @Get('library')
  library(@Auth() a: AuthContext) {
    return this.content.library(scopeOf(a));
  }

  @RequirePermission('assessments:read')
  @Get('courses/:courseId')
  tree(@Auth() a: AuthContext, @Param('courseId') courseId: string) {
    return this.content.tree(scopeOf(a), id.parse(courseId));
  }

  @RequirePermission('assessments:manage')
  @Post('courses/:courseId/nodes')
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Param('courseId') courseId: string, @Body() raw: unknown) {
    return this.content.createNode(scopeOf(a), id.parse(courseId), nodeBody.parse(raw));
  }

  @RequirePermission('assessments:manage')
  @Post('courses/:courseId/share')
  @HttpCode(204)
  async share(@Auth() a: AuthContext, @Param('courseId') courseId: string, @Body() raw: unknown) {
    await this.content.share(
      scopeOf(a),
      id.parse(courseId),
      z.object({ shared: z.boolean() }).parse(raw).shared,
    );
  }

  @RequirePermission('assessments:manage')
  @Post('courses/:courseId/copy-from/:sourceId')
  @HttpCode(200)
  copy(
    @Auth() a: AuthContext,
    @Param('courseId') courseId: string,
    @Param('sourceId') sourceId: string,
  ) {
    return this.content.copyFrom(scopeOf(a), id.parse(courseId), id.parse(sourceId));
  }

  @RequirePermission('assessments:read')
  @Get('nodes/:nodeId')
  lesson(@Auth() a: AuthContext, @Param('nodeId') nodeId: string) {
    return this.content.getLesson(scopeOf(a), id.parse(nodeId));
  }

  @RequirePermission('assessments:manage')
  @Patch('nodes/:nodeId')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('nodeId') nodeId: string, @Body() raw: unknown) {
    await this.content.updateNode(scopeOf(a), id.parse(nodeId), patchBody.parse(raw));
  }

  @RequirePermission('assessments:manage')
  @Post('nodes/:nodeId/move')
  @HttpCode(204)
  async move(@Auth() a: AuthContext, @Param('nodeId') nodeId: string, @Body() raw: unknown) {
    await this.content.moveNode(
      scopeOf(a),
      id.parse(nodeId),
      z.object({ direction: z.enum(['up', 'down']) }).parse(raw).direction,
    );
  }

  @RequirePermission('assessments:manage')
  @Delete('nodes/:nodeId')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('nodeId') nodeId: string) {
    await this.content.deleteNode(scopeOf(a), id.parse(nodeId));
  }

  @RequirePermission('assessments:manage')
  @Put('nodes/:nodeId/blocks')
  @HttpCode(200)
  blocks(@Auth() a: AuthContext, @Param('nodeId') nodeId: string, @Body() raw: unknown) {
    return this.content.saveBlocks(scopeOf(a), id.parse(nodeId), blocksBody.parse(raw).blocks);
  }
}
