import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { FilesService } from '../application/files.service.js';

/** Raw bytes in the body (Content-Type: application/octet-stream), the name in the query string. */
@Controller('files')
export class FilesController {
  constructor(@Inject(FilesService) private readonly files: FilesService) {}

  @RequirePermission('assessments:manage')
  @Post()
  @HttpCode(201)
  upload(@Auth() a: AuthContext, @Body() body: unknown, @Query('name') name?: string) {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    return this.files.upload(
      actorOf(a),
      z.string().trim().max(200).optional().parse(name) ?? 'file',
      body,
    );
  }

  @SessionOnly()
  @Get(':id')
  async get(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const staff = a.permissions.has('assessments:read');
    if (!staff && !a.roles.includes('student')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const f = await this.files.read(actorOf(a), z.string().uuid().parse(id), { staff });
    reply.header('content-type', f.contentType);
    // A PDF opens as a download, not inside our origin; images and audio display inline.
    reply.header(
      'content-disposition',
      `${f.kind === 'pdf' ? 'attachment' : 'inline'}; filename="${encodeURIComponent(f.name)}"`,
    );
    return f.body;
  }
}
