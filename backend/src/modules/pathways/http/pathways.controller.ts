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
import { RequireFeature } from '../../billing/http/require-feature.js';
import { CertificatesService } from '../../certificates/application/certificates.service.js';
import { scopeOf } from '../../courses/http/courses.controller.js';
import { sendPdf } from '../../fees/http/fees.controller.js';
import { PathwaysService } from '../application/pathways.service.js';

const id = z.string().uuid();
const link = z.string().trim().max(500);

@RequireFeature('learning')
@Controller('pathways')
export class PathwaysController {
  constructor(
    @Inject(PathwaysService) private readonly svc: PathwaysService,
    @Inject(CertificatesService) private readonly certs: CertificatesService,
  ) {}

  private student(a: AuthContext) {
    if (!a.roles.includes('student')) throw new AppError('AUTHZ_PERMISSION_DENIED');
    return actorOf(a);
  }

  // ── Student (static paths before :id) ──────────────────────────────────
  @SessionOnly()
  @Get('mine')
  mine(@Auth() a: AuthContext) {
    return this.svc.mine(this.student(a));
  }

  @SessionOnly()
  @Get('mine/:pathwayId')
  myDetail(@Auth() a: AuthContext, @Param('pathwayId') pid: string) {
    return this.svc.myDetail(this.student(a), id.parse(pid));
  }

  @SessionOnly()
  @Post('mine/:pathwayId/certificate')
  @HttpCode(200)
  certificate(@Auth() a: AuthContext, @Param('pathwayId') pid: string) {
    return this.svc.issueCertificate(this.student(a), id.parse(pid));
  }

  /** The student, their guardians and staff may open a certificate. */
  @SessionOnly()
  @Get('certificates/:certId')
  showCertificate(@Auth() a: AuthContext, @Param('certId') cid: string) {
    const staff = a.permissions.has('assessments:read');
    if (!staff && !a.roles.some((r) => r === 'student' || r === 'guardian'))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    return this.svc.certificate(actorOf(a), id.parse(cid), { staff });
  }

  /** The same certificate as a PDF, in the school's default certificate template. */
  @SessionOnly()
  @Get('certificates/:certId/pdf')
  async certificatePdf(
    @Auth() a: AuthContext,
    @Param('certId') cid: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const c = await this.showCertificate(a, cid);
    return sendPdf(reply, await this.certs.pathwayPdf(actorOf(a), c));
  }

  // ── Teacher ────────────────────────────────────────────────────────────
  @RequirePermission('assessments:read')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.svc.list(scopeOf(a));
  }

  @RequirePermission('assessments:manage')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.svc.create(
      scopeOf(a),
      z
        .object({
          title: z.string().trim().min(2).max(160),
          description: z.string().trim().max(2000).nullable().optional(),
        })
        .parse(raw),
    );
  }

  @RequirePermission('assessments:read')
  @Get(':pathwayId')
  detail(@Auth() a: AuthContext, @Param('pathwayId') pid: string) {
    return this.svc.detail(scopeOf(a), id.parse(pid));
  }

  @RequirePermission('assessments:manage')
  @Patch(':pathwayId')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('pathwayId') pid: string, @Body() raw: unknown) {
    await this.svc.update(
      scopeOf(a),
      id.parse(pid),
      z
        .object({
          title: z.string().trim().min(2).max(160).optional(),
          description: z.string().trim().max(2000).nullable().optional(),
          status: z.enum(['draft', 'published']).optional(),
        })
        .parse(raw),
    );
  }

  @RequirePermission('assessments:manage')
  @Put(':pathwayId/courses')
  @HttpCode(200)
  courses(@Auth() a: AuthContext, @Param('pathwayId') pid: string, @Body() raw: unknown) {
    return this.svc.setCourses(
      scopeOf(a),
      id.parse(pid),
      z.object({ courseIds: z.array(id).max(30) }).parse(raw).courseIds,
    );
  }

  @RequirePermission('assessments:manage')
  @Put(':pathwayId/resources')
  @HttpCode(200)
  resources(@Auth() a: AuthContext, @Param('pathwayId') pid: string, @Body() raw: unknown) {
    return this.svc.setResources(
      scopeOf(a),
      id.parse(pid),
      z
        .object({
          resources: z
            .array(
              z.object({
                title: z.string().trim().min(1).max(160),
                url: link.nullable().optional(),
                fileId: id.nullable().optional(),
              }),
            )
            .max(30),
        })
        .parse(raw).resources,
    );
  }

  @RequirePermission('assessments:manage')
  @Post(':pathwayId/assign')
  @HttpCode(200)
  assign(@Auth() a: AuthContext, @Param('pathwayId') pid: string, @Body() raw: unknown) {
    return this.svc.assign(
      scopeOf(a),
      id.parse(pid),
      z.object({ classId: id.optional(), studentIds: z.array(id).max(500).optional() }).parse(raw),
    );
  }

  @RequirePermission('assessments:manage')
  @Delete(':pathwayId/students/:userId')
  @HttpCode(204)
  async unassign(
    @Auth() a: AuthContext,
    @Param('pathwayId') pid: string,
    @Param('userId') uid: string,
  ) {
    await this.svc.unassign(scopeOf(a), id.parse(pid), id.parse(uid));
  }
}
