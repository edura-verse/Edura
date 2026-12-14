import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Actor } from '../../../platform/authz/actor.js';
import type { Env } from '../../../platform/config/env.js';
import { ENV } from '../../../platform/config/tokens.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { currentPlan } from '../../billing/application/billing.service.js';
import { type Audience, audienceSchema } from '../domain/audience.js';
import { isExternal } from '../domain/delivery.js';
import {
  checkBody,
  SENDER_PLACEHOLDERS,
  senderAsks,
  smsParts,
  unsupportedFor,
} from '../domain/placeholders.js';
import { previewAudience } from './audience.js';
import { startCampaign } from './campaign-runner.js';
import { channelStates } from './channels/registry.js';
import { wakeDispatcher } from './notify.js';
import { COMMS_SECRETS, type CommsSecrets } from './tokens.js';

export const campaignInput = z.object({
  /** A UUID made when the Compose page opens: pressing Send twice makes one campaign. */
  idempotencyKey: z.string().uuid(),
  action: z.enum(['draft', 'send', 'schedule']),
  kind: z.enum([
    'announcement',
    'notice',
    'class_message',
    'event',
    'exam',
    'fee_reminder',
    'attendance_alert',
  ]),
  title: z.string().trim().min(2).max(120),
  body: z.string().trim().min(2).max(2000),
  audience: audienceSchema,
  /** Outside channels; in-app is always included. */
  channels: z
    .array(z.enum(['email', 'sms', 'whatsapp']))
    .max(3)
    .default([]),
  vars: z.record(z.string(), z.string().max(300)).default({}),
  templateId: z.string().uuid().optional(),
  whatsappTemplateId: z.string().uuid().optional(),
  emergency: z.boolean().default(false),
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  campusId: z.string().uuid().optional(),
});
export type CampaignInput = z.infer<typeof campaignInput>;

const MIN_LEAD_MS = 60_000;
const MAX_LEAD_MS = 366 * 24 * 3_600_000;

type Row = {
  id: string;
  kind: string;
  title: string;
  status: string;
  channels: string[];
  emergency: boolean;
  scheduled_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  recipients: number | null;
  created_by_name: string;
  created_at: string;
  counts: { channel: string; status: string; n: number }[];
};

@Injectable()
export class CampaignsService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(ENV) private readonly env: Env,
    @Inject(COMMS_SECRETS) private readonly secrets: CommsSecrets,
  ) {
    super(db);
  }

  /** How many people, and who can really be reached on each outside channel. Counts only. */
  preview(a: Actor, raw: unknown, perms: { fees: boolean }) {
    const audience = audienceSchema.parse(raw);
    if (audience.feeStatus && !perms.fees) throw new AppError('AUTHZ_PERMISSION_DENIED');
    return this.tenant(a, async (tx) => {
      const { recipients: _r, ...p } = await previewAudience(
        tx,
        audience,
        await todayFor(tx),
        'campusId' in a.campus ? a.campus.campusId : null,
      );
      return p;
    });
  }

  /** What the Compose page needs: ready channels, approved WhatsApp templates, classes are fetched elsewhere. */
  options(a: Actor) {
    return this.tenant(a, async (tx) => {
      const plan = await currentPlan(tx, a.institutionId);
      const states = await channelStates(
        tx,
        this.secrets,
        { nodeEnv: this.env.NODE_ENV },
        a.institutionId,
      );
      const wa = (
        await tx.execute<{
          id: string;
          name: string;
          language: string;
          body: string;
          variables: string[];
        }>(sql`
          select id, name, language, body, variables from message_templates
          where channel = 'whatsapp' and provider_status = 'approved' and archived_at is null order by name`)
      ).rows;
      return {
        externalAllowed: plan.features.includes('comms_channels'),
        channels: states.map((s) => ({
          channel: s.channel,
          provider: s.provider,
          ready: s.ready && plan.features.includes('comms_channels'),
          sandbox: s.sandbox,
          problem: s.problem,
        })),
        whatsappTemplates: wa,
        senderPlaceholders: SENDER_PLACEHOLDERS,
      };
    });
  }

  private async validate(
    tx: Tx,
    a: Actor,
    input: CampaignInput,
    perms: { fees: boolean; configure: boolean },
  ) {
    const bad = (path: string, message: string) =>
      new AppError('VALIDATION_FAILED', [{ path, message }]);
    for (const [path, text] of [
      ['title', input.title],
      ['body', input.body],
    ] as const) {
      const p = checkBody(text);
      if (p.unknown.length)
        throw bad(path, `Unknown placeholder: ${p.unknown.map((n) => `{${n}}`).join(', ')}`);
      if (p.unbalanced) throw bad(path, 'A "{" or "}" does not close.');
    }
    if (input.audience.feeStatus && !perms.fees) throw new AppError('AUTHZ_PERMISSION_DENIED');
    if (input.emergency && !perms.configure) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const ctx = {
      roles: input.audience.roles,
      hasFeeCondition: Boolean(input.audience.feeStatus),
    };
    // Picked individuals may be anyone, so a body that needs a child or a fee must have a roles-only audience.
    if (input.audience.userIds.length && !input.audience.roles.length)
      ctx.roles = [...ctx.roles, 'staff'];
    const bodies = [input.title, input.body];
    let wa: { id: string; body: string } | undefined;
    if (input.channels.includes('whatsapp')) {
      if (!input.whatsappTemplateId)
        throw bad('whatsappTemplateId', 'Choose an approved WhatsApp template.');
      wa = (
        await tx.execute<{ id: string; body: string }>(sql`
          select id, body from message_templates
          where id = ${input.whatsappTemplateId} and channel = 'whatsapp' and provider_status = 'approved' and archived_at is null`)
      ).rows[0];
      if (!wa) throw bad('whatsappTemplateId', 'That WhatsApp template is not approved.');
      bodies.push(wa.body);
    }
    for (const t of bodies) {
      const un = unsupportedFor(t, ctx);
      if (un.length)
        throw bad(
          'body',
          `${un.map((n) => `{${n}}`).join(', ')} cannot be used for this audience (it needs students or guardians${un.some((n) => ['amount_due', 'due_date', 'voucher_title'].includes(n)) ? ' and a fee condition' : ''}).`,
        );
    }
    for (const n of new Set(bodies.flatMap(senderAsks)))
      if (!input.vars[n]?.trim()) throw bad(`vars.${n}`, `Fill in ${n.replace('_', ' ')}.`);
    const unusedVars = Object.keys(input.vars).filter(
      (k) => !(SENDER_PLACEHOLDERS as readonly string[]).includes(k),
    );
    if (unusedVars.length) throw bad('vars', `Unknown value: ${unusedVars.join(', ')}`);
    if (input.channels.includes('sms') && smsParts(input.body) > 6)
      throw bad('body', 'An SMS can be at most 6 parts (about 900 characters).');
    if (input.channels.length) {
      const plan = await currentPlan(tx, a.institutionId);
      if (!plan.features.includes('comms_channels'))
        throw new AppError('PLAN_FEATURE_NOT_INCLUDED', { feature: 'comms_channels' });
      const states = await channelStates(
        tx,
        this.secrets,
        { nodeEnv: this.env.NODE_ENV },
        a.institutionId,
      );
      const notReady = input.channels.filter((c) => !states.find((s) => s.channel === c)?.ready);
      if (notReady.length)
        throw new AppError('COMMS_CHANNEL_NOT_READY', {
          channels: notReady,
          problems: Object.fromEntries(
            notReady.map((c) => [c, states.find((s) => s.channel === c)?.problem]),
          ),
        });
    }
    let at: Date | undefined;
    if (input.action === 'schedule') {
      if (!input.scheduledAt) throw bad('scheduledAt', 'Choose when to send it.');
      at = new Date(input.scheduledAt);
      const lead = at.getTime() - Date.now();
      if (lead < MIN_LEAD_MS) throw bad('scheduledAt', 'Choose a time at least a minute from now.');
      if (lead > MAX_LEAD_MS) throw bad('scheduledAt', 'Choose a time within the next year.');
    }
    return { at };
  }

  /** Saves a campaign and, as asked, sends it now or schedules it. A repeat of the same key returns the first campaign. */
  create(a: Actor, raw: unknown, perms: { fees: boolean; configure: boolean }) {
    const input = campaignInput.parse(raw);
    return this.tenant(a, async (tx) => {
      const campus = input.campusId
        ? input.campusId
        : 'campusId' in a.campus
          ? a.campus.campusId
          : null;
      if (
        input.campusId &&
        !('orgLevel' in a.campus) &&
        !('campusId' in a.campus && a.campus.campusId === input.campusId)
      )
        throw new AppError('CAMPUS_NOT_ALLOWED');
      const dup = (
        await tx.execute<{ id: string; status: string; recipients: number | null }>(
          sql`select id, status, recipients from message_campaigns where idempotency_key = ${input.idempotencyKey}`,
        )
      ).rows[0];
      if (dup)
        return { id: dup.id, status: dup.status, recipients: dup.recipients, repeated: true };
      const { at } = await this.validate(tx, a, input, perms);
      if (input.action === 'send') {
        const n = (await previewAudience(tx, input.audience, await todayFor(tx), campus)).total;
        if (!n) throw new AppError('COMMS_NO_RECIPIENTS');
      }
      // A template of another institute is invisible here (row-level security): refuse it like a missing one.
      for (const tid of [input.templateId, input.whatsappTemplateId])
        if (
          tid &&
          !(await tx.execute(sql`select 1 from message_templates where id = ${tid}`)).rows.length
        )
          throw new AppError('RESOURCE_NOT_FOUND');
      const channels = ['in_app', ...input.channels];
      const made = (
        await tx.execute<{ id: string }>(sql`
          insert into message_campaigns (institution_id, campus_id, kind, title, body, audience, channels, vars, template_id,
            whatsapp_template_id, emergency, status, scheduled_at, idempotency_key, created_by)
          values (${a.institutionId}, ${campus}, ${input.kind}, ${input.title}, ${input.body}, ${JSON.stringify(input.audience)}::jsonb,
            ${sql`array[${sql.join(
              channels.map((c) => sql`${c}`),
              sql`, `,
            )}]::text[]`}, ${JSON.stringify(input.vars)}::jsonb,
            ${input.templateId ?? null}, ${input.whatsappTemplateId ?? null}, ${input.emergency},
            ${input.action === 'schedule' ? 'scheduled' : 'draft'}, ${at?.toISOString() ?? null}, ${input.idempotencyKey}, ${a.userId})
          on conflict (institution_id, idempotency_key) do nothing
          returning id`)
      ).rows[0]?.id;
      if (!made) {
        // The same key arrived at the same moment and won: answer with its campaign, not an error.
        const won = (
          await tx.execute<{ id: string; status: string; recipients: number | null }>(
            sql`select id, status, recipients from message_campaigns where idempotency_key = ${input.idempotencyKey}`,
          )
        ).rows[0];
        if (!won) throw new AppError('RESOURCE_CONFLICT');
        return { id: won.id, status: won.status, recipients: won.recipients, repeated: true };
      }
      const id = made;
      await this.audit(tx, a, 'comms.campaign_created', 'message_campaign', id, {
        action: input.action,
        channels,
        emergency: input.emergency,
      });
      if (input.action === 'schedule' && at) {
        await wakeDispatcher(tx, a.institutionId, at);
        await this.audit(tx, a, 'comms.campaign_scheduled', 'message_campaign', id, {
          at: at.toISOString(),
        });
        return { id, status: 'scheduled', recipients: null, repeated: false };
      }
      if (input.action === 'send') {
        const r = await startCampaign(tx, id, ['draft']);
        const st = (
          await tx.execute<{ status: string }>(
            sql`select status from message_campaigns where id = ${id}`,
          )
        ).rows[0]?.status;
        return { id, status: st ?? 'sending', recipients: r?.recipients ?? 0, repeated: false };
      }
      return { id, status: 'draft', recipients: null, repeated: false };
    });
  }

  /** Sends a saved draft now. */
  send(a: Actor, id: string, own: boolean) {
    return this.tenant(a, async (tx) => {
      await this.assertVisible(tx, a, id, own);
      const r = await startCampaign(tx, id, ['draft']);
      if (!r) throw await this.stateError(tx, id);
      return { id, recipients: r.recipients };
    });
  }

  /** Schedules a draft, or moves a scheduled campaign to another time. */
  schedule(a: Actor, id: string, whenIso: string, own: boolean) {
    const at = new Date(z.string().datetime({ offset: true }).parse(whenIso));
    const lead = at.getTime() - Date.now();
    if (lead < MIN_LEAD_MS || lead > MAX_LEAD_MS)
      throw new AppError('VALIDATION_FAILED', [
        { path: 'scheduledAt', message: 'Choose a time between a minute and a year from now.' },
      ]);
    return this.tenant(a, async (tx) => {
      await this.assertVisible(tx, a, id, own);
      const r = await tx.execute(sql`
        update message_campaigns set status = 'scheduled', scheduled_at = ${at.toISOString()}, updated_at = now()
        where id = ${id} and status in ('draft', 'scheduled')`);
      if (!r.rowCount) throw await this.stateError(tx, id);
      await wakeDispatcher(tx, a.institutionId, at);
      await this.audit(tx, a, 'comms.campaign_scheduled', 'message_campaign', id, {
        at: at.toISOString(),
      });
    });
  }

  cancel(a: Actor, id: string, own: boolean) {
    return this.tenant(a, async (tx) => {
      await this.assertVisible(tx, a, id, own);
      const r = await tx.execute(sql`
        update message_campaigns set status = 'cancelled', updated_at = now() where id = ${id} and status in ('draft', 'scheduled')`);
      if (!r.rowCount) throw await this.stateError(tx, id);
      await this.audit(tx, a, 'comms.campaign_cancelled', 'message_campaign', id);
    });
  }

  /** Somebody else's campaign does not exist for a person who only sees their own. */
  private async assertVisible(tx: Tx, a: Actor, id: string, own: boolean) {
    const r = await tx.execute(
      sql`select 1 from message_campaigns where id = ${id} ${own ? sql`and created_by = ${a.userId}` : sql``}`,
    );
    if (!r.rows.length) throw new AppError('RESOURCE_NOT_FOUND');
  }

  private async stateError(tx: Tx, id: string) {
    const r = await tx.execute(sql`select 1 from message_campaigns where id = ${id}`);
    return new AppError(r.rows.length ? 'COMMS_CAMPAIGN_STATE' : 'RESOURCE_NOT_FOUND');
  }

  list(a: Actor, q: { status?: string; page: number; pageSize: number }, own: boolean) {
    return this.tenant(a, async (tx) => {
      const conds = [
        ...(q.status ? [sql`c.status = ${q.status}`] : []),
        ...(own ? [sql`c.created_by = ${a.userId}`] : []),
      ];
      const where = conds.length ? sql`where ${sql.join(conds, sql` and `)}` : sql``;
      const total =
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from message_campaigns c ${where}`,
          )
        ).rows[0]?.n ?? 0;
      const rows = (
        await tx.execute<Row>(sql`
          select c.id, c.kind, c.title, c.status, c.channels, c.emergency, c.scheduled_at::text, c.started_at::text, c.finished_at::text,
            c.recipients, u.display_name as created_by_name, c.created_at::text,
            coalesce((select json_agg(json_build_object('channel', d.channel, 'status', d.status, 'n', d.n)) from (
              select channel, status, count(*)::int as n from notification_deliveries where campaign_id = c.id group by 1, 2) d), '[]') as counts
          from message_campaigns c join users u on u.id = c.created_by ${where}
          order by coalesce(c.scheduled_at, c.created_at) desc, c.id desc limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`)
      ).rows;
      return {
        items: rows.map(shape),
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
      };
    });
  }

  get(a: Actor, id: string, own: boolean) {
    return this.tenant(a, async (tx) => {
      const r = (
        await tx.execute<
          Row & { body: string; audience: Audience; vars: Record<string, string> }
        >(sql`
          select c.id, c.kind, c.title, c.body, c.status, c.channels, c.emergency, c.audience, c.vars, c.scheduled_at::text, c.started_at::text,
            c.finished_at::text, c.recipients, u.display_name as created_by_name, c.created_at::text,
            coalesce((select json_agg(json_build_object('channel', d.channel, 'status', d.status, 'n', d.n)) from (
              select channel, status, count(*)::int as n from notification_deliveries where campaign_id = c.id group by 1, 2) d), '[]') as counts
          from message_campaigns c join users u on u.id = c.created_by where c.id = ${id} ${own ? sql`and c.created_by = ${a.userId}` : sql``}`)
      ).rows[0];
      if (!r) throw new AppError('RESOURCE_NOT_FOUND');
      const sandbox =
        (
          await tx.execute<{ provider: string }>(
            sql`select provider from comms_channel_settings where provider = 'sandbox' and channel = any(${sql`array[${sql.join(
              r.channels.filter(isExternal).map((c) => sql`${c}`),
              sql`, `,
            )}]::text[]`})`,
          )
        ).rows.length > 0;
      const read = (
        await tx.execute<{ read: number; total: number }>(sql`
          select count(*) filter (where n.read_at is not null)::int as read, count(*)::int as total
          from notifications n where n.announcement_id = (select announcement_id from message_campaigns where id = ${id})`)
      ).rows[0];
      return {
        ...shape(r),
        body: r.body,
        audience: r.audience,
        vars: r.vars,
        sandbox,
        inApp: { read: read?.read ?? 0, total: read?.total ?? 0 },
      };
    });
  }

  /** One row per person per channel: what happened, in plain words. Paged. */
  recipients(
    a: Actor,
    id: string,
    q: { channel?: string; status?: string; page: number; pageSize: number },
    own: boolean,
  ) {
    return this.tenant(a, async (tx) => {
      await this.assertVisible(tx, a, id, own);
      const conds = [sql`d.campaign_id = ${id}`];
      if (q.channel) conds.push(sql`d.channel = ${q.channel}`);
      if (q.status) conds.push(sql`d.status = ${q.status}`);
      const where = sql.join(conds, sql` and `);
      const total =
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from notification_deliveries d where ${where}`,
          )
        ).rows[0]?.n ?? 0;
      const rows = (
        await tx.execute<{
          user_id: string;
          name: string;
          channel: string;
          status: string;
          error: string | null;
          attempts: number;
          sent_at: string | null;
          delivered_at: string | null;
          bypassed: boolean;
          read_at: string | null;
        }>(sql`
          select n.recipient_user_id as user_id, u.display_name as name, d.channel, d.status, d.error, d.attempts,
            d.sent_at::text, d.delivered_at::text, d.bypassed_opt_out as bypassed, n.read_at::text
          from notification_deliveries d join notifications n on n.id = d.notification_id
          join users u on u.id = n.recipient_user_id
          where ${where} order by u.display_name, d.channel limit ${q.pageSize} offset ${(q.page - 1) * q.pageSize}`)
      ).rows;
      return {
        items: rows.map((r) => ({
          userId: r.user_id,
          name: r.name,
          channel: r.channel,
          status: r.status,
          reason: reasonOf(r.status, r.error),
          attempts: r.attempts,
          sentAt: r.sent_at,
          deliveredAt: r.delivered_at,
          readAt: r.channel === 'in_app' ? r.read_at : null,
          bypassedOptOut: r.bypassed,
        })),
        page: q.page,
        pageSize: q.pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / q.pageSize)),
      };
    });
  }

  /** Puts failed deliveries back in the queue (the provider may be fine now). */
  retryFailed(a: Actor, id: string, own: boolean) {
    return this.tenant(a, async (tx) => {
      await this.assertVisible(tx, a, id, own);
      const r = await tx.execute(sql`
        update notification_deliveries set status = 'queued', attempts = 0, next_attempt_at = now(), locked_until = null,
          error = null, updated_at = now()
        where campaign_id = ${id} and status = 'failed' and channel <> 'in_app'`);
      const n = r.rowCount ?? 0;
      if (n) {
        await tx.execute(
          sql`update message_campaigns set status = 'sending', finished_at = null, updated_at = now() where id = ${id} and status = 'done'`,
        );
        await wakeDispatcher(tx, a.institutionId);
      }
      await this.audit(tx, a, 'comms.retry_failed', 'message_campaign', id, { requeued: n });
      return { requeued: n };
    });
  }

  /** A draft that was never sent can be removed. */
  remove(a: Actor, id: string, own: boolean) {
    return this.tenant(a, async (tx) => {
      await this.assertVisible(tx, a, id, own);
      const r = await tx.execute(
        sql`delete from message_campaigns where id = ${id} and status = 'draft'`,
      );
      if (!r.rowCount) throw await this.stateError(tx, id);
      await this.audit(tx, a, 'comms.campaign_deleted', 'message_campaign', id);
    });
  }

  /** Message counts for the dashboard. */
  dashboard(a: Actor, own: boolean) {
    return this.tenant(a, async (tx) => {
      const mine = sql`select id from message_campaigns where created_by = ${a.userId}`;
      const by = (
        await tx.execute<{ channel: string; status: string; n: number }>(sql`
          select channel, status, count(*)::int as n from notification_deliveries
          where updated_at >= now() - interval '30 days' ${own ? sql`and campaign_id in (${mine})` : sql``} group by 1, 2`)
      ).rows;
      const camp = (
        await tx.execute<{ status: string; n: number }>(
          sql`select status, count(*)::int as n from message_campaigns ${own ? sql`where created_by = ${a.userId}` : sql``} group by 1`,
        )
      ).rows;
      const plan = await currentPlan(tx, a.institutionId);
      const states = await channelStates(
        tx,
        this.secrets,
        { nodeEnv: this.env.NODE_ENV },
        a.institutionId,
      );
      return {
        last30Days: by,
        campaigns: Object.fromEntries(camp.map((c) => [c.status, c.n])),
        channels: states.map((s) => ({
          channel: s.channel,
          provider: s.provider,
          ready: s.ready && plan.features.includes('comms_channels'),
          sandbox: s.sandbox,
          problem: s.problem,
        })),
        externalAllowed: plan.features.includes('comms_channels'),
      };
    });
  }
}

const shape = (r: Row) => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  status: r.status,
  channels: r.channels,
  emergency: r.emergency,
  scheduledAt: r.scheduled_at,
  startedAt: r.started_at,
  finishedAt: r.finished_at,
  recipients: r.recipients,
  createdBy: r.created_by_name,
  createdAt: r.created_at,
  counts: r.counts,
});

/** What the report says beside a status, in plain words (never raw provider text for skips). */
export function reasonOf(status: string, error: string | null): string | null {
  if (status === 'skipped')
    return (
      {
        opted_out: 'Opted out of this channel',
        no_contact: 'No contact on file',
        invalid_phone: 'The phone number is not valid',
      }[error ?? ''] ?? 'Skipped'
    );
  if (status === 'unknown') return 'Accepted by the provider, but no delivery receipt arrived';
  if (status === 'not_configured') return error ?? 'This channel was not set up';
  if (status === 'failed' || status === 'queued') return error;
  return null;
}
