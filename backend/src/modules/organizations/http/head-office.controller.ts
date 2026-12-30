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
  StreamableFile,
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
import { idempotencyKeyOptional } from '../../../platform/http/idempotency.js';
import { isoDate } from '../../../platform/http/iso-date.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { FranchiseService } from '../application/franchise.service.js';
import { OrgReportsService } from '../application/org-reports.service.js';
import {
  DEFAULT_KEYS,
  type DefaultKey,
  OrgSettingsService,
} from '../application/org-settings.service.js';
import { POLICY_FILE_MAX, PoliciesService } from '../application/policies.service.js';
import { SharedLibraryService } from '../application/shared-library.service.js';
import { METRIC_KEYS } from '../domain/org-metrics.js';

const id = z.string().uuid();
const range = z.object({ from: isoDate.optional(), to: isoDate.optional() });
const text = (max: number) => z.string().trim().min(1).max(max);
const title = z.string().trim().min(2).max(120);

const newItem = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('letter_template'),
    title,
    audience: z.enum(['student', 'staff']),
    body: text(6000),
  }),
  z.object({ kind: z.literal('policy'), title, body: text(20000) }),
  z.object({
    kind: z.literal('message_template'),
    title,
    channel: z.enum(['in_app', 'email', 'sms', 'whatsapp']),
    body: text(2000),
  }),
  z.object({ kind: z.literal('course'), title: title.optional(), institutionId: id, courseId: id }),
]);
const defaults = z
  .object({
    passingPercent: z.number().int().min(1).max(100),
    libraryFinePerDayMinor: z.number().int().min(0).max(1_000_000),
    workingDays: z
      .array(z.number().int().min(1).max(7))
      .min(1)
      .max(7)
      .refine((d) => new Set(d).size === d.length, 'repeated day'),
    brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  })
  .partial()
  .strict();

/**
 * Head office (os-s10): Organization Dashboard, Campus Comparison, the shared library and the
 * defaults pushed to institutes. org:reports is held by Super Admins (the Owner role); every service
 * call also re-checks organization_admins, and the aggregates come from SECURITY DEFINER functions.
 */
@Controller('org')
@RequireFeature('org_reports')
export class HeadOfficeController {
  constructor(
    @Inject(OrgReportsService) private readonly reports: OrgReportsService,
    @Inject(SharedLibraryService) private readonly library: SharedLibraryService,
    @Inject(OrgSettingsService) private readonly settings: OrgSettingsService,
  ) {}

  @RequirePermission('org:reports')
  @Get('dashboard')
  dashboard(@Auth() a: AuthContext) {
    return this.reports.dashboard(actorOf(a));
  }

  @RequirePermission('org:reports')
  @Get('comparison')
  comparison(@Auth() a: AuthContext, @Query() raw: unknown) {
    const q = range
      .extend({ metrics: z.string().max(400).default(METRIC_KEYS.slice(0, 4).join(',')) })
      .parse(raw);
    return this.reports.comparison(actorOf(a), {
      ...q,
      metrics: q.metrics.split(',').filter(Boolean),
    });
  }

  @RequirePermission('org:reports')
  @Get('metrics')
  metrics() {
    return this.reports.metrics();
  }

  // ── Shared library ───────────────────────────────────────────────────────────────────
  @RequirePermission('org:reports')
  @Get('library')
  items(@Auth() a: AuthContext, @Query() raw: unknown) {
    const q = z
      .object({
        kind: z.enum(['letter_template', 'message_template', 'policy', 'course']).optional(),
      })
      .parse(raw);
    return this.library.list(actorOf(a), q.kind);
  }

  @RequirePermission('org:reports')
  @Post('library')
  @HttpCode(201)
  addItem(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.library.create(actorOf(a), newItem.parse(raw));
  }

  @RequirePermission('org:reports')
  @Get('library/:id')
  item(@Auth() a: AuthContext, @Param('id') iid: string) {
    return this.library.get(actorOf(a), id.parse(iid));
  }

  @RequirePermission('org:reports')
  @Delete('library/:id')
  @HttpCode(204)
  async archive(@Auth() a: AuthContext, @Param('id') iid: string) {
    await this.library.archive(actorOf(a), id.parse(iid));
  }

  @RequirePermission('org:reports')
  @Post('library/:id/copy')
  @HttpCode(200)
  copy(@Auth() a: AuthContext, @Param('id') iid: string, @Body() raw: unknown) {
    const b = z.object({ institutionId: id, campusId: id.optional() }).strict().parse(raw);
    return this.library.copy(actorOf(a), id.parse(iid), b);
  }

  // ── Defaults ─────────────────────────────────────────────────────────────────────────
  @RequirePermission('org:reports')
  @Get('settings')
  getSettings(@Auth() a: AuthContext) {
    return this.settings.get(actorOf(a));
  }

  @RequirePermission('org:reports')
  @Put('settings')
  @HttpCode(204)
  async saveSettings(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.settings.save(actorOf(a), defaults.parse(raw));
  }

  @RequirePermission('org:reports')
  @Post('settings/push')
  @HttpCode(200)
  pushSettings(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = z
      .object({
        institutionIds: z.array(id).min(1).max(100),
        keys: z.array(z.enum(DEFAULT_KEYS)).min(1),
      })
      .strict()
      .parse(raw);
    return this.settings.push(actorOf(a), {
      institutionIds: b.institutionIds,
      keys: b.keys as DefaultKey[],
    });
  }
}

const minor = z.number().int().min(0).max(2_147_483_647);
const agreement = z.object({
  institutionId: id,
  royaltyBps: z.number().int().min(0).max(10000),
  perStudentMinor: minor,
  billingDay: z.number().int().min(1).max(28),
  startsOn: isoDate,
  endsOn: isoDate.optional(),
});
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** Franchise billing (D6): head office bills each franchised institute from its real fee collections. */
@Controller('org/franchise')
@RequireFeature('franchise')
export class FranchiseController {
  constructor(@Inject(FranchiseService) private readonly franchise: FranchiseService) {}

  @RequirePermission('org:reports')
  @Get('agreements')
  agreements(@Auth() a: AuthContext) {
    return this.franchise.agreements(actorOf(a));
  }

  @RequirePermission('org:reports')
  @Post('agreements')
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    const b = agreement
      .refine((x) => x.royaltyBps > 0 || x.perStudentMinor > 0, {
        message: 'set a royalty or an amount per student',
        path: ['royaltyBps'],
      })
      .parse(raw);
    return this.franchise.createAgreement(actorOf(a), b);
  }

  @RequirePermission('org:reports')
  @Put('agreements/:id')
  @HttpCode(204)
  async update(@Auth() a: AuthContext, @Param('id') gid: string, @Body() raw: unknown) {
    const b = z
      .object({
        royaltyBps: z.number().int().min(0).max(10000),
        perStudentMinor: minor,
        billingDay: z.number().int().min(1).max(28),
        endsOn: isoDate.nullable(),
        active: z.boolean(),
      })
      .partial()
      .strict()
      .parse(raw);
    await this.franchise.updateAgreement(actorOf(a), id.parse(gid), b);
  }

  @RequirePermission('org:reports')
  @Get('preview')
  preview(@Auth() a: AuthContext, @Query() raw: unknown) {
    const q = z.object({ agreementId: id, period }).parse(raw);
    return this.franchise.preview(actorOf(a), q.agreementId, q.period);
  }

  @RequirePermission('org:reports')
  @Get('invoices')
  invoices(@Auth() a: AuthContext, @Query() raw: unknown) {
    const q = z
      .object({
        institutionId: id.optional(),
        status: z.enum(['open', 'part_paid', 'paid', 'void']).optional(),
      })
      .parse(raw);
    return this.franchise.invoices(actorOf(a), q);
  }

  @RequirePermission('org:reports')
  @Post('invoices')
  @HttpCode(201)
  issue(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.franchise.issue(
      actorOf(a),
      z.object({ agreementId: id, period }).strict().parse(raw),
    );
  }

  @RequirePermission('org:reports')
  @Get('invoices/:id')
  invoice(@Auth() a: AuthContext, @Param('id') iid: string) {
    return this.franchise.invoice(actorOf(a), id.parse(iid));
  }

  @RequirePermission('org:reports')
  @Post('invoices/:id/payments')
  @HttpCode(201)
  pay(@Auth() a: AuthContext, @Param('id') iid: string, @Body() raw: unknown) {
    const b = z
      .object({
        amountMinor: z.number().int().min(1).max(2_147_483_647),
        receivedOn: isoDate,
        method: z.enum(['cash', 'bank_transfer', 'cheque', 'other']),
        reference: z.string().trim().max(80).optional(),
        idempotencyKey: idempotencyKeyOptional,
      })
      .strict()
      .parse(raw);
    return this.franchise.pay(actorOf(a), id.parse(iid), b);
  }

  @RequirePermission('org:reports')
  @Post('invoices/:id/adjustments')
  @HttpCode(201)
  adjust(@Auth() a: AuthContext, @Param('id') iid: string, @Body() raw: unknown) {
    const b = z
      .object({
        amountMinor: z
          .number()
          .int()
          .min(-2_147_483_647)
          .max(2_147_483_647)
          .refine((v) => v !== 0, 'not zero'),
        reason: text(300),
        idempotencyKey: idempotencyKeyOptional,
      })
      .strict()
      .parse(raw);
    return this.franchise.adjust(actorOf(a), id.parse(iid), b);
  }

  @RequirePermission('org:reports')
  @Post('invoices/:id/void')
  @HttpCode(204)
  async voidInvoice(@Auth() a: AuthContext, @Param('id') iid: string, @Body() raw: unknown) {
    const b = z
      .object({ reason: text(300) })
      .strict()
      .parse(raw);
    await this.franchise.void(actorOf(a), id.parse(iid), b.reason);
  }
}

const policy = z
  .object({
    title: z.string().trim().min(2).max(150),
    body: z.string().trim().max(20_000).default(''),
    roles: z
      .array(z.string().regex(/^[a-z][a-z0-9_]{1,40}$/))
      .max(40)
      .default([]),
    /** A file is attached next, so the text may be empty. */
    withFile: z.boolean().default(false),
    /** New version: carry the current document over. */
    keepFile: z.boolean().default(false),
  })
  .refine((p) => p.body || p.withFile || p.keepFile, {
    path: ['body'],
    message: 'write the policy or attach its document',
  });
const reader = (a: AuthContext) => ({
  manage: a.permissions.has('settings:manage'),
  roles: a.roles,
});
const POLICY_FILES: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};
/** The extension picks the type; the first bytes must agree with it. */
function policyFileType(name: string, body: Buffer): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const magic: Record<string, number[]> = {
    pdf: [0x25, 0x50, 0x44, 0x46],
    docx: [0x50, 0x4b],
    png: [0x89, 0x50, 0x4e, 0x47],
    jpg: [0xff, 0xd8, 0xff],
    jpeg: [0xff, 0xd8, 0xff],
  };
  if (!POLICY_FILES[ext] || !magic[ext]?.every((b, i) => body[i] === b))
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  return POLICY_FILES[ext];
}

/** The institute's policy documents: its own and the ones head office shared. */
@Controller('policies')
export class PoliciesController {
  constructor(@Inject(PoliciesService) private readonly svc: PoliciesService) {}

  /** Everyone signed in; each sees the policies meant for their role. */
  @SessionOnly()
  @Get()
  list(@Auth() a: AuthContext) {
    return this.svc.list(actorOf(a), reader(a));
  }

  @RequirePermission('settings:manage')
  @Post()
  @HttpCode(201)
  add(@Auth() a: AuthContext, @Body() raw: unknown) {
    const { withFile: _w, keepFile: _k, ...input } = policy.parse(raw);
    return this.svc.add(actorOf(a), input);
  }

  @RequirePermission('settings:manage')
  @Get(':id/versions')
  history(@Auth() a: AuthContext, @Param('id') pid: string) {
    return this.svc.history(actorOf(a), id.parse(pid));
  }

  @RequirePermission('settings:manage')
  @Post(':id/versions')
  @HttpCode(201)
  replace(@Auth() a: AuthContext, @Param('id') pid: string, @Body() raw: unknown) {
    const { withFile: _w, keepFile, ...input } = policy.parse(raw);
    return this.svc.replace(actorOf(a), id.parse(pid), input, keepFile);
  }

  @RequirePermission('settings:manage')
  @Patch(':id')
  @HttpCode(204)
  async setRoles(@Auth() a: AuthContext, @Param('id') pid: string, @Body() raw: unknown) {
    const { roles } = z.object({ roles: z.array(z.string().max(41)).max(40) }).parse(raw);
    await this.svc.setRoles(actorOf(a), id.parse(pid), roles);
  }

  /** The document itself: raw PDF, Word, PNG or JPEG bytes, at most 2 MB. */
  @RequirePermission('settings:manage')
  @Put(':id/file')
  @HttpCode(204)
  async attach(
    @Auth() a: AuthContext,
    @Param('id') pid: string,
    @Query('name') name: string,
    @Body() body: unknown,
  ) {
    if (!Buffer.isBuffer(body) || !body.length) throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    if (body.length > POLICY_FILE_MAX) throw new AppError('PAYLOAD_TOO_LARGE');
    const file = z.string().trim().min(3).max(120).parse(name);
    await this.svc.attach(actorOf(a), id.parse(pid), body, file, policyFileType(file, body));
  }

  @SessionOnly()
  @Get(':id/file')
  async file(
    @Auth() a: AuthContext,
    @Param('id') pid: string,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = await this.svc.file(actorOf(a), reader(a), id.parse(pid));
    reply
      .header('content-type', f.type)
      .header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, no-store');
    return new StreamableFile(f.file);
  }

  @RequirePermission('settings:manage')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('id') pid: string) {
    await this.svc.remove(actorOf(a), id.parse(pid));
  }
}
