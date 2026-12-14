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
import { actorOf } from '../../../platform/authz/actor.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { isoDate, name, phone, text, uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { AppraisalsService } from '../application/appraisals.service.js';
import { HrService } from '../application/hr.service.js';

const contractType = z.enum(['permanent', 'fixed_term', 'part_time', 'visiting']);
const nullableDate = isoDate.nullable();
const employment = z
  .object({
    contractType: contractType.nullable(),
    contractStart: nullableDate,
    contractEnd: nullableDate,
    probationEnd: nullableDate,
    status: z.enum(['active', 'probation']),
    reportingManagerUserId: uuid.nullable(),
    designation: text(100).nullable(),
    department: text(100).nullable(),
    effectiveFrom: isoDate.nullable(),
  })
  .partial()
  .strict();
const contact = z.object({ name, relationship: text(40).min(1), phone });
const exitStart = z.object({
  kind: z.enum(['resignation', 'termination', 'retirement', 'end_of_contract']),
  reason: text(500).optional(),
  noticeGivenOn: isoDate.optional(),
  lastWorkingDay: isoDate,
});
const itemAction = z.object({
  action: z.enum(['clear', 'waive', 'reopen']),
  note: text(300).optional(),
});
const key = z.string().regex(/^[a-z][a-z0-9_]{1,40}$/);
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(25);
const directoryQ = z.object({
  status: z.enum(['active', 'probation', 'notice', 'exited']).optional(),
  department: text(100).optional(),
  q: text(100).optional(),
  page,
  pageSize,
});
const docQ = z.object({
  type: z.enum(['cnic', 'degree', 'contract', 'other']).default('other'),
  title: text(120).min(1),
  name: text(200).optional(),
});

/** Streams a stored HR document: always a download, never rendered inside our origin. */
function sendFile(
  reply: FastifyReply,
  f: { body: Buffer; contentType: string; name: string },
): Buffer {
  reply
    .header('content-type', f.contentType)
    .header('content-disposition', `attachment; filename="${encodeURIComponent(f.name)}"`)
    .header('cache-control', 'no-store');
  return f.body;
}

/** HR records: Standard plan and up. Everything but the per-route permission is the same. */
@RequireFeature('hr')
@Controller('hr')
export class HrController {
  constructor(
    @Inject(HrService) private readonly hr: HrService,
    @Inject(AppraisalsService) private readonly appraisals: AppraisalsService,
  ) {}

  @RequirePermission('hr:read')
  @Get('dashboard')
  dashboard(@Auth() a: AuthContext) {
    return this.hr.dashboard(actorOf(a));
  }

  @RequirePermission('hr:read')
  @Get('staff')
  directory(@Auth() a: AuthContext, @Query() q: unknown) {
    return this.hr.directory(actorOf(a), directoryQ.parse(q));
  }

  @RequirePermission('hr:read')
  @Get('staff/:userId')
  profile(@Auth() a: AuthContext, @Param('userId') userId: string) {
    return this.hr.profile(actorOf(a), uuid.parse(userId));
  }

  @RequirePermission('hr:manage')
  @Put('staff/:userId/employment')
  saveEmployment(@Auth() a: AuthContext, @Param('userId') userId: string, @Body() raw: unknown) {
    return this.hr.saveEmployment(actorOf(a), uuid.parse(userId), employment.parse(raw));
  }

  @RequirePermission('hr:manage')
  @Post('staff/:userId/emergency-contacts')
  @HttpCode(201)
  addContact(@Auth() a: AuthContext, @Param('userId') userId: string, @Body() raw: unknown) {
    return this.hr.addContact(actorOf(a), uuid.parse(userId), contact.parse(raw));
  }

  @RequirePermission('hr:manage')
  @Delete('staff/:userId/emergency-contacts/:id')
  @HttpCode(204)
  async removeContact(
    @Auth() a: AuthContext,
    @Param('userId') userId: string,
    @Param('id') id: string,
  ) {
    await this.hr.removeContact(actorOf(a), uuid.parse(userId), uuid.parse(id));
  }

  /** Raw bytes in the body (Content-Type: application/octet-stream); type, title and file name in the query. */
  @RequirePermission('hr:manage')
  @Post('staff/:userId/documents')
  @HttpCode(201)
  addDocument(
    @Auth() a: AuthContext,
    @Param('userId') userId: string,
    @Query() q: unknown,
    @Body() body: unknown,
  ) {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    const m = docQ.parse(q);
    return this.hr.addDocument(actorOf(a), uuid.parse(userId), {
      docType: m.type,
      title: m.title,
      name: m.name ?? m.title,
      body,
    });
  }

  @RequirePermission('hr:manage')
  @Delete('staff/:userId/documents/:id')
  @HttpCode(204)
  async removeDocument(
    @Auth() a: AuthContext,
    @Param('userId') userId: string,
    @Param('id') id: string,
  ) {
    await this.hr.removeDocument(actorOf(a), uuid.parse(userId), uuid.parse(id));
  }

  /** HR (hr:read) or the person the document belongs to. Anyone else: not found. */
  @SessionOnly()
  @Get('documents/:id/file')
  async file(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return sendFile(
      reply,
      await this.hr.readDocument(actorOf(a), uuid.parse(id), a.permissions.has('hr:read')),
    );
  }

  // ── Exit ───────────────────────────────────────────────────────────────

  @RequirePermission('hr:read')
  @Get('staff/:userId/exit')
  exit(@Auth() a: AuthContext, @Param('userId') userId: string) {
    return this.hr.exit(actorOf(a), uuid.parse(userId));
  }

  @RequirePermission('hr:manage')
  @Post('staff/:userId/exit')
  @HttpCode(201)
  startExit(@Auth() a: AuthContext, @Param('userId') userId: string, @Body() raw: unknown) {
    return this.hr.startExit(actorOf(a), a.permissions, uuid.parse(userId), exitStart.parse(raw));
  }

  @RequirePermission('hr:manage')
  @Post('staff/:userId/exit/recheck')
  @HttpCode(200)
  recheck(@Auth() a: AuthContext, @Param('userId') userId: string) {
    return this.hr.recheck(actorOf(a), uuid.parse(userId));
  }

  @RequirePermission('hr:manage')
  @Post('staff/:userId/exit/items/:key')
  @HttpCode(200)
  resolveItem(
    @Auth() a: AuthContext,
    @Param('userId') userId: string,
    @Param('key') k: string,
    @Body() raw: unknown,
  ) {
    const b = itemAction.parse(raw);
    return this.hr.resolveItem(actorOf(a), uuid.parse(userId), key.parse(k), b.action, b.note);
  }

  @RequirePermission('hr:manage')
  @Post('staff/:userId/exit/complete')
  @HttpCode(200)
  complete(@Auth() a: AuthContext, @Param('userId') userId: string) {
    return this.hr.completeExit(actorOf(a), a.permissions, uuid.parse(userId));
  }

  @RequirePermission('hr:manage')
  @Post('staff/:userId/exit/cancel')
  @HttpCode(204)
  async cancel(@Auth() a: AuthContext, @Param('userId') userId: string) {
    await this.hr.cancelExit(actorOf(a), uuid.parse(userId));
  }

  @RequirePermission('hr:manage')
  @Post('staff/:userId/rehire')
  @HttpCode(204)
  async rehire(@Auth() a: AuthContext, @Param('userId') userId: string) {
    await this.hr.rehire(actorOf(a), uuid.parse(userId));
  }

  @RequirePermission('hr:read')
  @Get('staff/:userId/appraisals')
  history(@Auth() a: AuthContext, @Param('userId') userId: string) {
    return this.appraisals.historyFor(actorOf(a), uuid.parse(userId));
  }
}

/** What a staff member sees of their own HR record (view only). */
@RequireFeature('hr')
@Controller('me/hr')
export class MyHrController {
  constructor(@Inject(HrService) private readonly hr: HrService) {}

  @SessionOnly()
  @Get()
  async mine(@Auth() a: AuthContext) {
    const p = await this.hr.profile(actorOf(a), a.userId);
    return {
      employment: p.employment,
      designation: p.designation,
      department: p.department,
      joinedOn: p.joinedOn,
      emergencyContacts: p.emergencyContacts,
      documents: p.documents,
    };
  }

  @SessionOnly()
  @Get('documents/:id/file')
  async file(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    return sendFile(reply, await this.hr.readDocument(actorOf(a), uuid.parse(id), false));
  }
}
