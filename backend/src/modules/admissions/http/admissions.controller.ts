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
import { isoDate } from '../../../platform/http/iso-date.js';
import { phone } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { studentForm } from '../../people/http/people.controller.js';
import { AdmissionDecisionService } from '../application/decision.service.js';
import { EnquiriesService } from '../application/enquiries.service.js';
import { AdmissionEnrolService } from '../application/enrol.service.js';
import { AdmissionExtrasService } from '../application/extras.service.js';
import { AdmissionReportsService } from '../application/reports.service.js';
import { AdmissionSettingsService } from '../application/settings.service.js';
import { ACTIVITY_KINDS_MANUAL, DOC_TYPES, suggestUsername } from '../domain/rules.js';
import { STAGE_KINDS } from '../infrastructure/schema.js';

const id = z.string().uuid();
/** A web form sends "" for a field left empty. */
const opt = <T extends z.ZodTypeAny>(s: T) =>
  z.preprocess((v) => (v === '' ? null : v), s.nullable().optional());
const name = z.string().trim().min(2).max(100);
const today = () => new Date().toISOString().slice(0, 10);
/** A child: born after 1995 and not in the future (the date is the institute's, checked loosely here). */
const childDob = isoDate.refine(
  (d) => d >= '1995-01-01' && d <= today(),
  'not a real date of birth',
);
const gender = z.enum(['male', 'female', 'other']);

const enquiryFields = {
  childName: name,
  dateOfBirth: opt(childDob),
  gender: opt(gender),
  bForm: opt(z.string().trim().max(20)),
  desiredClass: opt(z.string().trim().max(60)),
  source: z.string().trim().min(1).max(60),
  guardianName: name,
  guardianPhone: phone,
  guardianEmail: opt(z.string().trim().email().max(254)),
  ownerUserId: opt(id),
  nextFollowUpOn: opt(isoDate),
};
const newEnquiry = z
  .object({
    ...enquiryFields,
    note: opt(z.string().trim().max(2000)),
    idempotencyKey: opt(id),
    campusId: id.optional(),
  })
  .strict();
const patchEnquiry = z.object(enquiryFields).strict().partial();

const listQuery = z.object({
  view: z.enum(['open', 'closed', 'all']).default('open'),
  stage: id.optional(),
  campus: id.optional(),
  owner: z.union([z.literal('me'), z.literal('none'), id]).optional(),
  source: z.string().trim().max(60).optional(),
  followUp: z.enum(['overdue', 'today', 'due', 'week', 'none']).optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(['created', 'name', 'followUp', 'stage']).default('created'),
  dir: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const toFilter = (q: z.infer<typeof listQuery>) => ({
  view: q.view,
  stageId: q.stage,
  campusId: q.campus,
  owner: q.owner,
  source: q.source,
  followUp: q.followUp,
  q: q.q,
  sort: q.sort,
  dir: q.dir,
  page: q.page,
  pageSize: q.pageSize,
});

const score = z.object({
  subject: z.string().trim().min(1).max(60),
  score: z.number().int().min(0).max(1000),
  outOf: z.number().int().min(1).max(1000),
});
const assessment = z
  .object({
    heldOn: isoDate,
    assessorUserId: opt(id),
    scores: z.array(score).max(12).default([]),
    result: z.enum(['pending', 'pass', 'fail', 'waitlist']),
    notes: opt(z.string().trim().max(1000)),
  })
  .refine((a) => a.scores.every((s) => s.score <= s.outOf), {
    path: ['scores'],
    message: 'a score cannot be above its total',
  });

const settingsBody = z.object({
  decisionApproval: z.boolean().optional(),
  publicFormEnabled: z.boolean().optional(),
  sources: z.array(z.string().trim().min(1).max(60)).min(1).max(20).optional(),
});

const enrolBody = z.object({ idempotencyKey: id, student: studentForm });

const dateRange = z.object({ from: isoDate.optional(), to: isoDate.optional() });

@RequireFeature('admissions')
@Controller('admissions')
export class AdmissionsController {
  constructor(
    @Inject(EnquiriesService) private readonly enquiries: EnquiriesService,
    @Inject(AdmissionSettingsService) private readonly settings: AdmissionSettingsService,
    @Inject(AdmissionExtrasService) private readonly extras: AdmissionExtrasService,
    @Inject(AdmissionDecisionService) private readonly decisions: AdmissionDecisionService,
    @Inject(AdmissionEnrolService) private readonly enrolment: AdmissionEnrolService,
    @Inject(AdmissionReportsService) private readonly reports: AdmissionReportsService,
  ) {}

  // ── Settings and stages ──────────────────────────────────────────────

  @RequirePermission('admissions:read')
  @Get('settings')
  getSettings(@Auth() a: AuthContext) {
    return this.settings.get(actorOf(a));
  }

  /** Decision approval and the public form switch are control settings: not for an officer to flip. */
  @RequirePermission('settings:manage')
  @Put('settings')
  async putSettings(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.settings.update(actorOf(a), settingsBody.parse(raw));
  }

  @RequirePermission('settings:manage')
  @Post('stages')
  @HttpCode(201)
  createStage(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.settings.createStage(
      actorOf(a),
      z.object({ name: z.string().trim().min(2).max(60), kind: z.enum(STAGE_KINDS) }).parse(raw),
    );
  }

  @RequirePermission('settings:manage')
  @Put('stages/order')
  async order(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.settings.reorder(actorOf(a), z.object({ ids: z.array(id).max(60) }).parse(raw).ids);
  }

  @RequirePermission('settings:manage')
  @Patch('stages/:id')
  async renameStage(@Auth() a: AuthContext, @Param('id') sid: string, @Body() raw: unknown) {
    await this.settings.renameStage(
      actorOf(a),
      id.parse(sid),
      z.object({ name: z.string().trim().min(2).max(60) }).parse(raw).name,
    );
  }

  @RequirePermission('settings:manage')
  @Delete('stages/:id')
  @HttpCode(204)
  async archiveStage(@Auth() a: AuthContext, @Param('id') sid: string) {
    await this.settings.archiveStage(actorOf(a), id.parse(sid));
  }

  // ── Reports ──────────────────────────────────────────────────────────

  @RequirePermission('admissions:read')
  @Get('dashboard')
  dashboard(@Auth() a: AuthContext, @Query() raw: unknown) {
    const q = dateRange.extend({ campus: id.optional() }).parse(raw);
    return this.reports.dashboard(actorOf(a), { from: q.from, to: q.to, campusId: q.campus });
  }

  @RequirePermission('admissions:read')
  @Get('pipeline')
  pipeline(@Auth() a: AuthContext, @Query() raw: unknown) {
    const q = z
      .object({
        owner: z.union([z.literal('me'), z.literal('none'), id]).optional(),
        q: z.string().trim().max(100).optional(),
      })
      .parse(raw);
    return this.reports.pipeline(actorOf(a), q);
  }

  @RequirePermission('admissions:read')
  @Get('follow-ups')
  followUps(@Auth() a: AuthContext, @Query() raw: unknown) {
    const q = dateRange.extend({ owner: z.union([z.literal('me'), id]).optional() }).parse(raw);
    return this.reports.followUps(actorOf(a), q);
  }

  @RequirePermission('admissions:read')
  @Get('review')
  review(@Auth() a: AuthContext) {
    return this.reports.review(actorOf(a));
  }

  @RequirePermission('admissions:read')
  @Get('officers')
  officers(@Auth() a: AuthContext) {
    return this.enquiries.officers(actorOf(a));
  }

  // ── Enquiries ────────────────────────────────────────────────────────

  @RequirePermission('admissions:read')
  @Get('enquiries')
  list(@Auth() a: AuthContext, @Query() raw: unknown) {
    return this.enquiries.list(actorOf(a), toFilter(listQuery.parse(raw)));
  }

  @RequirePermission('admissions:read')
  @Get('enquiries/export')
  async exportCsv(
    @Auth() a: AuthContext,
    @Query() raw: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const body = await this.enquiries.csv(actorOf(a), toFilter(listQuery.parse(raw)));
    reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="enquiries.csv"')
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff');
    return body;
  }

  @RequirePermission('admissions:manage')
  @Post('enquiries')
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { campusId, ...body } = newEnquiry.parse(raw);
    return this.enquiries.create(actorIn(a, campusId), body);
  }

  @RequirePermission('admissions:read')
  @Get('enquiries/:id')
  detail(@Auth() a: AuthContext, @Param('id') eid: string) {
    return this.enquiries.detail(actorOf(a), id.parse(eid));
  }

  @RequirePermission('admissions:manage')
  @Patch('enquiries/:id')
  async update(@Auth() a: AuthContext, @Param('id') eid: string, @Body() raw: unknown) {
    await this.enquiries.update(actorOf(a), id.parse(eid), patchEnquiry.parse(raw));
  }

  @RequirePermission('admissions:manage')
  @Post('enquiries/:id/stage')
  @HttpCode(204)
  async move(@Auth() a: AuthContext, @Param('id') eid: string, @Body() raw: unknown) {
    const b = z.object({ stageId: id, note: opt(z.string().trim().max(500)) }).parse(raw);
    await this.enquiries.moveStage(actorOf(a), id.parse(eid), b.stageId, b.note);
  }

  @RequirePermission('admissions:manage')
  @Post('enquiries/:id/activities')
  @HttpCode(204)
  async log(@Auth() a: AuthContext, @Param('id') eid: string, @Body() raw: unknown) {
    const b = z
      .object({
        kind: z.enum(ACTIVITY_KINDS_MANUAL),
        body: z.string().trim().min(1).max(2000),
        nextFollowUpOn: opt(isoDate),
      })
      .parse(raw);
    await this.enquiries.logActivity(actorOf(a), id.parse(eid), b);
  }

  @RequirePermission('admissions:manage')
  @Post('enquiries/:id/merge')
  @HttpCode(204)
  async merge(@Auth() a: AuthContext, @Param('id') eid: string, @Body() raw: unknown) {
    await this.enquiries.merge(
      actorOf(a),
      id.parse(eid),
      z.object({ intoId: id }).parse(raw).intoId,
    );
  }

  @RequirePermission('admissions:manage')
  @Post('enquiries/:id/decision')
  decide(@Auth() a: AuthContext, @Param('id') eid: string, @Body() raw: unknown) {
    const b = z
      .object({ decision: z.enum(['approve', 'reject']), note: opt(z.string().trim().max(500)) })
      .parse(raw);
    return this.decisions.decide(actorOf(a), id.parse(eid), b);
  }

  /** What the "Enrol" page starts from: the enquiry's details as a student form, nothing saved. */
  @RequirePermission('admissions:manage')
  @Get('enquiries/:id/enrol-draft')
  async draft(@Auth() a: AuthContext, @Param('id') eid: string) {
    const e = await this.enquiries.detail(actorOf(a), id.parse(eid));
    return {
      enquiryId: e.id,
      campusId: e.campusId,
      stageKind: e.stageKind,
      alreadyEnrolled: Boolean(e.studentId),
      student: { name: e.childName, username: suggestUsername(e.childName) },
      guardian: { name: e.guardianName, email: e.guardianEmail ?? '', phone: e.guardianPhone },
      desiredClass: e.desiredClass,
      dateOfBirth: e.dateOfBirth,
      gender: e.gender,
    };
  }

  @RequirePermission('admissions:manage')
  @Post('enquiries/:id/enrol')
  @HttpCode(201)
  async enrol(@Auth() a: AuthContext, @Param('id') eid: string, @Body() raw: unknown) {
    const body = enrolBody.parse(raw);
    const eId = id.parse(eid);
    // The student joins the enquiry's own campus, whichever campus the officer has open.
    const campusId = await this.enquiries.campusOf(actorOf(a), eId);
    return this.enrolment.enrol(actorIn(a, campusId), eId, body);
  }

  // ── Assessments ──────────────────────────────────────────────────────

  @RequirePermission('admissions:manage')
  @Post('enquiries/:id/assessments')
  @HttpCode(201)
  addAssessment(@Auth() a: AuthContext, @Param('id') eid: string, @Body() raw: unknown) {
    return this.extras.addAssessment(actorOf(a), id.parse(eid), assessment.parse(raw));
  }

  @RequirePermission('admissions:manage')
  @Put('assessments/:id')
  async editAssessment(@Auth() a: AuthContext, @Param('id') aid: string, @Body() raw: unknown) {
    await this.extras.updateAssessment(actorOf(a), id.parse(aid), assessment.parse(raw));
  }

  @RequirePermission('admissions:manage')
  @Delete('assessments/:id')
  @HttpCode(204)
  async removeAssessment(@Auth() a: AuthContext, @Param('id') aid: string) {
    await this.extras.removeAssessment(actorOf(a), id.parse(aid));
  }

  // ── Documents (raw bytes in the body, like Files) ───────────────────

  @RequirePermission('admissions:manage')
  @Post('enquiries/:id/documents')
  @HttpCode(201)
  upload(
    @Auth() a: AuthContext,
    @Param('id') eid: string,
    @Body() body: unknown,
    @Query('type') type?: string,
    @Query('name') name?: string,
  ) {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    return this.extras.uploadDocument(
      actorOf(a),
      id.parse(eid),
      z.enum(DOC_TYPES).parse(type ?? 'other'),
      z.string().trim().max(200).optional().parse(name) ?? 'document',
      body,
    );
  }

  @RequirePermission('admissions:read')
  @Get('documents/:id')
  async download(
    @Auth() a: AuthContext,
    @Param('id') did: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = await this.extras.readDocument(actorOf(a), id.parse(did));
    reply
      .header('content-type', f.contentType)
      .header('content-disposition', `attachment; filename="${encodeURIComponent(f.name)}"`)
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff');
    return f.body;
  }

  @RequirePermission('admissions:manage')
  @Delete('documents/:id')
  @HttpCode(204)
  async removeDocument(@Auth() a: AuthContext, @Param('id') did: string) {
    await this.extras.removeDocument(actorOf(a), id.parse(did));
  }
}
