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
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { type Actor, actorOf } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate } from '../../../platform/http/iso-date.js';
import { sendPdf } from '../../fees/http/fees.controller.js';
import { LettersService } from '../application/letters.service.js';

const id = z.string().uuid();
const key = z.string().regex(/^[a-z0-9_]{1,60}$/);
const title = z.string().trim().min(2).max(120);
const body = z.string().trim().min(1).max(6000);
const inputs = z.object({
  reason: z.string().trim().max(300).optional(),
  conduct: z.string().trim().max(100).optional(),
  leaving_date: isoDate.optional(),
  note: z.string().trim().max(1000).optional(),
  // os-s3: HR letters
  new_designation: z.string().trim().max(100).optional(),
  effective_date: isoDate.optional(),
  new_contract_end: isoDate.optional(),
});
const newTemplate = z.object({ title, audience: z.enum(['student', 'staff']), body });
const editTemplate = z.object({ title, body });
const preview = z.object({ templateKey: key, userId: id, inputs: inputs.default({}) });
const issue = z.object({ templateKey: key, userId: id, title, body });

/** A student or guardian has no campus: they read their own letters across the organization. */
function family(a: AuthContext): Actor {
  if (!a.institutionId) throw new AppError('TENANT_NOT_SELECTED');
  return { institutionId: a.institutionId, userId: a.userId, campus: ALL_CAMPUSES };
}

@Controller('letters')
export class LettersController {
  constructor(@Inject(LettersService) private readonly letters: LettersService) {}

  @RequirePermission('letters:issue')
  @Get('templates')
  templates(@Auth() a: AuthContext) {
    return this.letters.templates(actorOf(a));
  }

  @RequirePermission('letters:manage')
  @Post('templates')
  createTemplate(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.letters.createTemplate(actorOf(a), newTemplate.parse(raw));
  }

  @RequirePermission('letters:manage')
  @Put('templates/:key')
  async editTemplate(@Auth() a: AuthContext, @Param('key') k: string, @Body() raw: unknown) {
    await this.letters.updateTemplate(actorOf(a), key.parse(k), editTemplate.parse(raw));
  }

  @RequirePermission('letters:manage')
  @Delete('templates/:key')
  @HttpCode(204)
  async removeTemplate(@Auth() a: AuthContext, @Param('key') k: string) {
    await this.letters.removeTemplate(actorOf(a), key.parse(k));
  }

  @RequirePermission('letters:issue')
  @Post('preview')
  @HttpCode(200)
  preview(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.letters.preview(actorOf(a), preview.parse(raw));
  }

  @RequirePermission('letters:issue')
  @Post()
  @HttpCode(201)
  issue(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.letters.issue(actorOf(a), issue.parse(raw));
  }

  @RequirePermission('letters:issue')
  @Get()
  list(@Auth() a: AuthContext, @Query('userId') userId: unknown) {
    return this.letters.listFor(actorOf(a), id.parse(userId));
  }

  /** A student's, or a guardian's child's, letters that have not been revoked. */
  @SessionOnly()
  @Get('mine')
  mine(@Auth() a: AuthContext, @Query('studentId') studentId: unknown) {
    return this.letters.forFamily(family(a), id.parse(studentId));
  }

  @SessionOnly()
  @Get(':id/pdf')
  async pdf(
    @Auth() a: AuthContext,
    @Param('id') letterId: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const issuer = a.permissions.has('letters:issue');
    return sendPdf(
      reply,
      await this.letters.pdf(issuer ? actorOf(a) : family(a), id.parse(letterId), issuer),
    );
  }

  @RequirePermission('letters:issue')
  @Post(':id/revoke')
  @HttpCode(204)
  async revoke(@Auth() a: AuthContext, @Param('id') letterId: string) {
    await this.letters.revoke(actorOf(a), id.parse(letterId));
  }
}
