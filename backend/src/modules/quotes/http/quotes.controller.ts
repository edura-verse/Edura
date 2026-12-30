import { createHash } from 'node:crypto';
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
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { Auth, type AuthContext, RequirePermission } from '../../../platform/authz/access.js';
import { actorOf } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { studentForm } from '../../people/http/people.controller.js';
import { QuotesService } from '../application/quotes.service.js';

const uid = z.string().uuid();
// One enrolment form per student ordered; at organization level `campusId` says which campus
// (the AuthGuard narrows the session to it).
const forms = z
  .object({
    // New students: one enrolment form each.
    students: z.array(studentForm).max(200).default([]),
    // Students already added (pending payment, on no quote): nothing to fill in again.
    existing: z.array(z.string().uuid()).max(200).default([]),
  })
  .refine((b) => b.students.length + b.existing.length > 0, {
    message: 'add at least one student',
    path: ['students'],
  });
const isOwner = (a: AuthContext) => a.roles.includes('owner');
function ownerOnly(a: AuthContext) {
  if (!isOwner(a)) throw new AppError('AUTHZ_PERMISSION_DENIED');
}

const PROOF_MAX = 2 * 1024 * 1024;
/** Judged by the file's own bytes rather than what the browser claims. */
export function proofType(body: unknown): string {
  if (!Buffer.isBuffer(body)) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  if (body.length > PROOF_MAX) throw new AppError('PAYLOAD_TOO_LARGE');
  if (body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) return 'image/jpeg';
  if (body.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  throw new AppError('UNSUPPORTED_MEDIA_TYPE');
}

/** Student Store and quotes, school side (spec 2026-11-09). */
@Controller('quotes')
export class QuotesController {
  constructor(@Inject(QuotesService) private readonly svc: QuotesService) {}

  @RequirePermission('people:manage')
  @Get()
  list(@Auth() a: AuthContext) {
    return this.svc.list(actorOf(a), a.permissions.has('billing:manage'));
  }

  /**
   * Pending-payment reminder shown after sign-in to the super admin (whole organization) and vice
   * administrators (their campus). `seenKey` changes with each sign-in, so the page shows it once
   * per session; it is a hash, the session id itself never reaches the browser.
   */
  @RequirePermission('people:manage')
  @Get('reminder')
  async reminder(@Auth() a: AuthContext) {
    const owner = isOwner(a);
    // An Institute Administrator sees the whole institute, like the Super Admin.
    const wholeInstitute = owner || a.roles.includes('institute_admin');
    if (!wholeInstitute && !a.roles.includes('campus_admin')) return null;
    const actor = actorOf(a);
    const r = await this.svc.reminder(wholeInstitute ? { ...actor, campus: ALL_CAMPUSES } : actor);
    return {
      ...r,
      seenKey: createHash('sha256').update(`reminder:${a.sessionId}`).digest('hex').slice(0, 16),
    };
  }

  /** Free trial: how many more students can be enrolled without a quote. */
  @RequirePermission('people:manage')
  @Get('trial')
  trial(@Auth() a: AuthContext) {
    return this.svc.trialOffer(actorOf(a));
  }

  /** After the trial: who was enrolled free and is still to be paid for, per campus. */
  @RequirePermission('people:manage')
  @Get('trial-owed')
  trialOwed(@Auth() a: AuthContext) {
    return this.svc.trialOwed(actorOf(a));
  }

  /** Students waiting for payment who are on no quote yet, per campus. */
  @RequirePermission('people:manage')
  @Get('waiting')
  waiting(@Auth() a: AuthContext) {
    return this.svc.waiting(actorOf(a));
  }

  /** Puts all of them on a quote, one per campus (server-side: any number of students). */
  @RequirePermission('people:manage')
  @Post('waiting')
  @HttpCode(200)
  quoteWaiting(@Auth() a: AuthContext) {
    return this.svc.quoteWaiting(actorOf(a), isOwner(a));
  }

  @RequirePermission('people:manage')
  @Get(':id')
  get(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.svc.get(actorOf(a), isOwner(a), uid.parse(id), a.permissions.has('billing:manage'));
  }

  @RequirePermission('people:manage')
  @Post()
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = forms.parse(raw);
    return this.svc.create(actorOf(a), isOwner(a), b.students, b.existing);
  }

  @RequirePermission('people:manage')
  @Post(':id/students')
  @HttpCode(201)
  addStudents(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const b = forms.parse(raw);
    return this.svc.addStudents(actorOf(a), isOwner(a), uid.parse(id), b.students, b.existing);
  }

  @RequirePermission('people:manage')
  @Delete(':id/students/:userId')
  @HttpCode(204)
  async removeStudent(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Param('userId') userId: string,
  ) {
    await this.svc.removeStudent(actorOf(a), isOwner(a), uid.parse(id), uid.parse(userId));
  }

  @RequirePermission('people:manage')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.svc.remove(actorOf(a), uid.parse(id));
  }

  /** Super admin: during the trial, take an unpaid quote's students free instead. */
  @RequirePermission('people:manage')
  @Post(':id/free')
  @HttpCode(204)
  async takeFree(@Auth() a: AuthContext, @Param('id') id: string) {
    ownerOnly(a);
    await this.svc.takeFree(actorOf(a), uid.parse(id));
  }

  /** Proof of payment: raw PNG, JPEG or PDF bytes, at most 2 MB. */
  @RequirePermission('people:manage')
  @Put(':id/proof')
  @HttpCode(204)
  async putProof(@Auth() a: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    ownerOnly(a);
    const type = proofType(body);
    await this.svc.saveProof(
      actorOf(a),
      a.permissions.has('billing:manage'),
      uid.parse(id),
      body as Buffer,
      type,
    );
  }

  @RequirePermission('people:manage')
  @Get(':id/proof')
  async getProof(
    @Auth() a: AuthContext,
    @Param('id') id: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    ownerOnly(a);
    const p = await this.svc.proof(actorOf(a), a.permissions.has('billing:manage'), uid.parse(id));
    reply.header('content-type', p.type).header('content-disposition', 'inline');
    reply.header('x-content-type-options', 'nosniff').header('cache-control', 'private, no-store');
    return new StreamableFile(p.file);
  }

  /** Super admin: send a campus's quote on to Edura. */
  @RequirePermission('people:manage')
  @Post(':id/forward')
  @HttpCode(204)
  async forward(@Auth() a: AuthContext, @Param('id') id: string) {
    ownerOnly(a);
    await this.svc.forward(actorOf(a), uid.parse(id));
  }

  /** Super admin: return a quote to the campus with a reason. */
  @RequirePermission('people:manage')
  @Post(':id/return')
  @HttpCode(204)
  async sendBack(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    ownerOnly(a);
    const { reason } = z.object({ reason: z.string().trim().min(2).max(500) }).parse(raw);
    await this.svc.sendBack(actorOf(a), uid.parse(id), reason);
  }
}
