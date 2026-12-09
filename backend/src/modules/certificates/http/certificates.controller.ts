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
import {
  Auth,
  type AuthContext,
  RequirePermission,
  SessionOnly,
} from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { sendPdf } from '../../fees/http/fees.controller.js';
import { CertificatesService, type Issuer, KINDS } from '../application/certificates.service.js';

const id = z.string().uuid();
const field = z.object({
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  size: z.number().min(6).max(96),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});
const opt = field.nullable().optional();
const fields = z.object({
  name: field,
  title: opt,
  body: opt,
  date: opt,
  serial: opt,
  signature: opt,
});
const design = z.object({
  name: z.string().trim().min(1).max(120),
  fileId: id,
  orientation: z.enum(['landscape', 'portrait']),
  fields,
});
const issue = z.object({
  kind: z.enum(KINDS),
  templateKey: z.string().max(40).optional(),
  designId: id.optional(),
  body: z.string().trim().max(400).nullable().optional(),
  issuedOn: z.iso.date().optional(),
  classId: id.optional(),
  items: z
    .array(z.object({ studentUserId: id, title: z.string().trim().min(2).max(120) }))
    .min(1)
    .max(500),
});

/** Issuing needs results:enter (teachers: their classes' students) or results:manage (whole campus). */
function issuer(a: AuthContext): Issuer {
  const manage = a.permissions.has('results:manage');
  if (!manage && !a.permissions.has('results:enter')) throw new AppError('AUTHZ_PERMISSION_DENIED');
  return { ...actorOf(a), manage };
}

@Controller('certificates')
export class CertificatesController {
  constructor(@Inject(CertificatesService) private readonly svc: CertificatesService) {}

  // ── Templates, designs, settings (static paths before :id) ──────────────
  @SessionOnly()
  @Get('templates')
  templates(@Auth() a: AuthContext) {
    issuer(a);
    return this.svc.templates();
  }

  @SessionOnly()
  @Get('templates/:key/pdf')
  async templatePdf(
    @Auth() a: AuthContext,
    @Param('key') key: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return sendPdf(reply, await this.svc.previewTemplate(issuer(a), key));
  }

  @SessionOnly()
  @Get('designs')
  designs(@Auth() a: AuthContext) {
    return this.svc.designs(issuer(a));
  }

  @RequirePermission('results:manage')
  @Post('designs')
  @HttpCode(201)
  createDesign(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.createDesign(actorOf(a), design.parse(raw));
  }

  @RequirePermission('results:manage')
  @Post('designs/preview')
  async previewDesign(
    @Auth() a: AuthContext,
    @Body() raw: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return sendPdf(
      reply,
      await this.svc.previewDesign(actorOf(a), design.omit({ name: true }).parse(raw)),
    );
  }

  @RequirePermission('results:manage')
  @Patch('designs/:designId')
  @HttpCode(204)
  async updateDesign(@Auth() a: AuthContext, @Param('designId') d: string, @Body() raw: unknown) {
    await this.svc.updateDesign(actorOf(a), id.parse(d), design.partial().parse(raw));
  }

  @RequirePermission('results:manage')
  @Delete('designs/:designId')
  @HttpCode(204)
  async archiveDesign(@Auth() a: AuthContext, @Param('designId') d: string) {
    await this.svc.archiveDesign(actorOf(a), id.parse(d));
  }

  @SessionOnly()
  @Get('settings')
  settings(@Auth() a: AuthContext) {
    return this.svc.settings(issuer(a));
  }

  @RequirePermission('results:manage')
  @Put('settings')
  @HttpCode(204)
  async setSettings(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.svc.setSettings(
      actorOf(a),
      z.object({ defaultTemplate: z.string().max(40) }).parse(raw),
    );
  }

  // ── Certificates ───────────────────────────────────────────────────────
  @SessionOnly()
  @Get('mine')
  mine(@Auth() a: AuthContext, @Query('studentId') studentId?: string) {
    if (!a.roles.some((r) => r === 'student' || r === 'guardian'))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    return this.svc.mine(actorOf(a), studentId ? id.parse(studentId) : undefined);
  }

  @SessionOnly()
  @Post()
  @HttpCode(201)
  issue(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.issue(issuer(a), issue.parse(raw));
  }

  @SessionOnly()
  @Get()
  list(
    @Auth() a: AuthContext,
    @Query('classId') classId?: string,
    @Query('studentId') studentId?: string,
  ) {
    return this.svc.list(issuer(a), {
      classId: classId ? id.parse(classId) : undefined,
      studentId: studentId ? id.parse(studentId) : undefined,
    });
  }

  @SessionOnly()
  @Post('pdf')
  async pdfMany(
    @Auth() a: AuthContext,
    @Body() raw: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const ids = z.object({ ids: z.array(id).min(1).max(500) }).parse(raw).ids;
    const s = issuer(a);
    return sendPdf(reply, await this.svc.pdf(s, [...new Set(ids)], s));
  }

  /** The student, their guardians, and staff who may issue to that student. */
  @SessionOnly()
  @Get(':certId/pdf')
  async pdf(
    @Auth() a: AuthContext,
    @Param('certId') cid: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const staff =
      a.permissions.has('results:manage') || a.permissions.has('results:enter') ? issuer(a) : null;
    if (!staff && !a.roles.some((r) => r === 'student' || r === 'guardian'))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    return sendPdf(reply, await this.svc.pdf(actorOf(a), [id.parse(cid)], staff));
  }

  @SessionOnly()
  @Post(':certId/revoke')
  @HttpCode(204)
  async revoke(@Auth() a: AuthContext, @Param('certId') cid: string) {
    await this.svc.revoke(issuer(a), id.parse(cid));
  }
}
