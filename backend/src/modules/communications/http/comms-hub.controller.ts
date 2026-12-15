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
import { uuid } from '../../academics/http/schemas.js';
import { RequireFeature } from '../../billing/http/require-feature.js';
import { AutomationsService } from '../application/automations.js';
import { CampaignsService } from '../application/campaigns.service.js';
import { PreferencesService } from '../application/preferences.service.js';
import { ProvidersService } from '../application/providers.service.js';
import { type TemplateInput, TemplatesService } from '../application/templates.service.js';
import { EXTERNAL_CHANNELS, type ExternalChannel } from '../domain/delivery.js';

const page = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const template = z.object({
  channel: z.enum(['in_app', 'email', 'sms', 'whatsapp']),
  purpose: z
    .enum(['general', 'fee_reminder', 'absence', 'exam', 'result', 'holiday', 'emergency'])
    .default('general'),
  name: z.string().trim().min(2).max(80),
  language: z.enum(['en', 'ur']).default('en'),
  subject: z.string().trim().max(150).nullish(),
  body: z.string().trim().min(2).max(2000),
  providerTemplate: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{1,200}$/, 'lowercase letters, numbers and underscores only')
    .nullish(),
  providerStatus: z.enum(['draft', 'submitted', 'approved', 'rejected']).nullish(),
});
const channel = z.enum(EXTERNAL_CHANNELS);

/** Who sees what: a sender sees their own campaigns; Owners and Institute Administrators see them all. */
const ownOnly = (a: AuthContext) => !a.permissions.has('comms:configure');

/** The communication hub (spec 2026-12-13 stage 6): templates, audiences, campaigns, reports, providers. */
@Controller('communications')
export class CommsHubController {
  constructor(
    @Inject(CampaignsService) private readonly campaigns: CampaignsService,
    @Inject(TemplatesService) private readonly templates: TemplatesService,
    @Inject(ProvidersService) private readonly providers: ProvidersService,
    @Inject(PreferencesService) private readonly prefs: PreferencesService,
    @Inject(AutomationsService) private readonly automations: AutomationsService,
  ) {}

  // ── Compose ───────────────────────────────────────────────────────────────
  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Get('options')
  options(@Auth() a: AuthContext) {
    return this.campaigns.options(actorOf(a));
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Post('audience/preview')
  @HttpCode(200)
  preview(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.campaigns.preview(actorOf(a), raw, { fees: a.permissions.has('fees:read') });
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Get('dashboard')
  dashboard(@Auth() a: AuthContext) {
    return this.campaigns.dashboard(actorOf(a), ownOnly(a));
  }

  // ── Templates ─────────────────────────────────────────────────────────────
  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Get('templates')
  listTemplates(@Auth() a: AuthContext, @Query('archived') archived?: string) {
    return this.templates.list(actorOf(a), archived === '1');
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Post('templates')
  @HttpCode(201)
  createTemplate(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.templates.create(actorOf(a), this.templateOf(a, raw));
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Put('templates/:id')
  @HttpCode(204)
  async updateTemplate(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    await this.templates.update(actorOf(a), uuid.parse(id), this.templateOf(a, raw));
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Post('templates/:id/archive')
  @HttpCode(204)
  async archiveTemplate(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const b = z.object({ archived: z.boolean().default(true) }).parse(raw ?? {});
    await this.templates.archive(actorOf(a), uuid.parse(id), b.archived);
  }

  /** Whether Meta approved a WhatsApp template is a statement about the outside world: only an administrator makes it. */
  private templateOf(a: AuthContext, raw: unknown): TemplateInput {
    const t = template.parse(raw) as TemplateInput;
    if (t.providerStatus && t.providerStatus !== 'draft' && !a.permissions.has('comms:configure'))
      throw new AppError('AUTHZ_PERMISSION_DENIED');
    return t;
  }

  // ── Campaigns ─────────────────────────────────────────────────────────────
  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Post('campaigns')
  @HttpCode(201)
  create(@Auth() a: AuthContext, @Body() raw: unknown) {
    return this.campaigns.create(actorOf(a), raw, {
      fees: a.permissions.has('fees:read'),
      configure: a.permissions.has('comms:configure'),
    });
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Get('campaigns')
  list(@Auth() a: AuthContext, @Query() q: Record<string, string>) {
    const status = z
      .enum(['draft', 'scheduled', 'sending', 'done', 'cancelled'])
      .optional()
      .parse(q.status);
    return this.campaigns.list(actorOf(a), { status, ...page.parse(q) }, ownOnly(a));
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Get('campaigns/:id')
  get(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.campaigns.get(actorOf(a), uuid.parse(id), ownOnly(a));
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Get('campaigns/:id/recipients')
  recipients(@Auth() a: AuthContext, @Param('id') id: string, @Query() q: Record<string, string>) {
    const f = z
      .object({
        channel: z.enum(['in_app', 'email', 'sms', 'whatsapp']).optional(),
        status: z
          .enum(['queued', 'sent', 'delivered', 'failed', 'unknown', 'skipped', 'not_configured'])
          .optional(),
      })
      .parse(q);
    return this.campaigns.recipients(
      actorOf(a),
      uuid.parse(id),
      { ...f, ...page.parse(q) },
      ownOnly(a),
    );
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Post('campaigns/:id/send')
  @HttpCode(200)
  sendNow(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.campaigns.send(actorOf(a), uuid.parse(id), ownOnly(a));
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Post('campaigns/:id/schedule')
  @HttpCode(204)
  async schedule(@Auth() a: AuthContext, @Param('id') id: string, @Body() raw: unknown) {
    const b = z.object({ scheduledAt: z.string() }).parse(raw);
    await this.campaigns.schedule(actorOf(a), uuid.parse(id), b.scheduledAt, ownOnly(a));
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Post('campaigns/:id/cancel')
  @HttpCode(204)
  async cancel(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.campaigns.cancel(actorOf(a), uuid.parse(id), ownOnly(a));
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Post('campaigns/:id/retry-failed')
  @HttpCode(200)
  retry(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.campaigns.retryFailed(actorOf(a), uuid.parse(id), ownOnly(a));
  }

  @RequirePermission('comms:send')
  @RequireFeature('comms_channels')
  @Delete('campaigns/:id')
  @HttpCode(204)
  async remove(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.campaigns.remove(actorOf(a), uuid.parse(id), ownOnly(a));
  }

  // ── Providers and automations (administrators) ────────────────────────────
  @RequirePermission('comms:configure')
  @RequireFeature('comms_channels')
  @Get('providers')
  providerList(@Auth() a: AuthContext) {
    return this.providers.list(actorOf(a));
  }

  @RequirePermission('comms:configure')
  @RequireFeature('comms_channels')
  @Put('providers/:channel')
  @HttpCode(204)
  async providerSave(@Auth() a: AuthContext, @Param('channel') ch: string, @Body() raw: unknown) {
    await this.providers.save(actorOf(a), channel.parse(ch) as ExternalChannel, raw);
  }

  @RequirePermission('comms:configure')
  @RequireFeature('comms_channels')
  @Get('automations')
  automationGet(@Auth() a: AuthContext) {
    return this.automations.get(actorOf(a));
  }

  @RequirePermission('comms:configure')
  @RequireFeature('comms_channels')
  @Put('automations')
  @HttpCode(204)
  async automationSave(@Auth() a: AuthContext, @Body() raw: unknown) {
    await this.automations.save(actorOf(a), raw);
  }

  // ── My preferences (everyone signed in) ───────────────────────────────────
  @SessionOnly()
  @Get('preferences')
  myPrefs(@Auth() a: AuthContext) {
    return this.prefs.mine(actorOf(a));
  }

  @SessionOnly()
  @Put('preferences/:channel')
  @HttpCode(204)
  async setPref(@Auth() a: AuthContext, @Param('channel') ch: string, @Body() raw: unknown) {
    const b = z.object({ optedOut: z.boolean() }).parse(raw);
    await this.prefs.set(actorOf(a), channel.parse(ch), b.optedOut);
  }
}
