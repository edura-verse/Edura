import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { z } from 'zod';
import { Auth, type AuthContext, SessionOnly } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { DiscussionsService, type Who } from '../application/discussions.service.js';

const id = z.string().uuid();

/** Students of a course and its teachers (and administrators) take part; guardians do not. */
@RequireFeature('learning')
@Controller('discussions')
export class DiscussionsController {
  constructor(@Inject(DiscussionsService) private readonly svc: DiscussionsService) {}

  private who(a: AuthContext): Who {
    const student = a.roles.includes('student');
    if (!student && !a.permissions.has('assessments:read'))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    return { student, all: !student && a.permissions.has('courses:manage') };
  }

  @SessionOnly()
  @Get('channels')
  channels(@Auth() a: AuthContext) {
    return this.svc.channels(actorOf(a), this.who(a));
  }

  @SessionOnly()
  @Post('courses/:courseId/channels')
  @HttpCode(201)
  createChannel(@Auth() a: AuthContext, @Param('courseId') cid: string, @Body() raw: unknown) {
    return this.svc.createChannel(
      actorOf(a),
      this.who(a),
      id.parse(cid),
      z.object({ title: z.string().trim().min(2).max(80) }).parse(raw).title,
    );
  }

  @SessionOnly()
  @Get('channels/:channelId')
  channel(@Auth() a: AuthContext, @Param('channelId') cid: string) {
    return this.svc.channel(actorOf(a), this.who(a), id.parse(cid));
  }

  @SessionOnly()
  @Post('channels/:channelId/posts')
  @HttpCode(201)
  post(@Auth() a: AuthContext, @Param('channelId') cid: string, @Body() raw: unknown) {
    return this.svc.post(
      actorOf(a),
      this.who(a),
      id.parse(cid),
      z
        .object({
          title: z.string().trim().min(2).max(160).optional(),
          body: z.string().trim().min(1).max(4000),
          parentId: id.optional(),
        })
        .parse(raw),
    );
  }

  @SessionOnly()
  @Post('channels/:channelId/read')
  @HttpCode(204)
  async read(@Auth() a: AuthContext, @Param('channelId') cid: string) {
    await this.svc.markRead(actorOf(a), this.who(a), id.parse(cid));
  }

  @SessionOnly()
  @Delete('posts/:postId')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('postId') pid: string) {
    await this.svc.remove(actorOf(a), this.who(a), id.parse(pid));
  }

  @SessionOnly()
  @Post('posts/:postId/react')
  @HttpCode(200)
  react(@Auth() a: AuthContext, @Param('postId') pid: string, @Body() raw: unknown) {
    return this.svc.react(
      actorOf(a),
      this.who(a),
      id.parse(pid),
      z.object({ kind: z.enum(['like', 'helpful']) }).parse(raw).kind,
    );
  }

  @SessionOnly()
  @Post('posts/:postId/accept')
  @HttpCode(200)
  accept(@Auth() a: AuthContext, @Param('postId') pid: string) {
    return this.svc.accept(actorOf(a), this.who(a), id.parse(pid));
  }
}
