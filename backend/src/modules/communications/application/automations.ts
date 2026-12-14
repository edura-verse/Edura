import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { BUILTIN_TEMPLATES } from '../domain/builtin-templates.js';
import { type ExternalChannel, isExternal } from '../domain/delivery.js';
import { render } from '../domain/placeholders.js';
import { type Recipient, renderContexts } from './audience.js';
import { startCampaign } from './campaign-runner.js';
import { guardiansOf, notifyUsers, type PerUserText } from './notify.js';
import { enqueueJob } from './ports.js';

const FEE_BEFORE = BUILTIN_TEMPLATES.find((t) => t.key === 'fee_due_soon');
const FEE_AFTER = BUILTIN_TEMPLATES.find((t) => t.key === 'fee_overdue');

export const automationInput = z.object({
  feeBeforeDays: z.array(z.number().int().min(0).max(30)).max(4).default([]),
  feeAfterDays: z.array(z.number().int().min(1).max(90)).max(4).default([]),
  feeChannels: z
    .array(z.enum(['email', 'sms', 'whatsapp']))
    .max(3)
    .default([]),
  absenceChannels: z
    .array(z.enum(['email', 'sms', 'whatsapp']))
    .max(3)
    .default([]),
  feeWhatsappTemplateId: z.string().uuid().nullish(),
  absenceWhatsappTemplateId: z.string().uuid().nullish(),
});

/** The hour of the day (institute time) the daily fee reminders go out. */
export const REMINDER_HOUR = 8;

/**
 * The daily job (comms.automations). The worker queues one per institute per day; if it runs before
 * 08:00 institute time it queues itself for 08:00 instead, so reminders never reach a family at dawn.
 * Returns the number of campaigns made (0 when it only deferred).
 */
export async function runDailyAutomations(
  tx: Tx,
  institutionId: string,
  now = new Date(),
): Promise<number> {
  const r = (
    await tx.execute<{ today: string; due: boolean; at: string }>(sql`
      with tz as (select coalesce((select timezone from institution_settings limit 1), 'Asia/Karachi') as z),
      local as (select (${now.toISOString()}::timestamptz at time zone (select z from tz)) as t)
      select (select t from local)::date::text as today,
        (select t from local)::time >= make_time(${REMINDER_HOUR}, 0, 0) as due,
        ((date_trunc('day', (select t from local)) + make_interval(hours => ${REMINDER_HOUR})) at time zone (select z from tz))::text as at`)
  ).rows[0] as { today: string; due: boolean; at: string };
  if (!r.due) {
    await enqueueJob(tx, institutionId, {
      kind: 'comms.automations',
      payload: {},
      runAt: new Date(r.at),
      idempotencyKey: `comms.automations:${r.today}`,
    });
    return 0;
  }
  return runFeeReminders(tx, institutionId, r.today);
}

/**
 * Today's fee reminders: one campaign per rule, made at most once per day and rule (the campaign's
 * own idempotency key), so two workers, a retried job or a second run never send twice.
 */
export async function runFeeReminders(
  tx: Tx,
  institutionId: string,
  today: string,
): Promise<number> {
  const s = (
    await tx.execute<{
      fee_before_days: number[];
      fee_after_days: number[];
      fee_channels: string[];
      fee_whatsapp_template_id: string | null;
      updated_by: string | null;
    }>(
      sql`select fee_before_days, fee_after_days, fee_channels, fee_whatsapp_template_id, updated_by from comms_settings`,
    )
  ).rows[0];
  if (!s || (!s.fee_before_days.length && !s.fee_after_days.length)) return 0;
  const by =
    s.updated_by ??
    (
      await tx.execute<{ u: string }>(sql`
        select m.user_id as u from memberships m join membership_roles mr on mr.membership_id = m.id
        join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
        where r.key in ('owner', 'institute_admin') and m.status = 'active' order by m.created_at limit 1`)
    ).rows[0]?.u;
  if (!by) return 0;
  let made = 0;
  const rules = [
    ...s.fee_before_days.map((n) => ({
      key: `before:${n}`,
      state: 'due_in' as const,
      days: n,
      t: FEE_BEFORE,
    })),
    ...s.fee_after_days.map((n) => ({
      key: `after:${n}`,
      state: 'overdue_by' as const,
      days: n,
      t: FEE_AFTER,
    })),
  ];
  for (const rule of rules) {
    if (!rule.t) continue;
    const channels = [
      'in_app',
      ...s.fee_channels.filter((c) => c !== 'whatsapp' || s.fee_whatsapp_template_id),
    ];
    const id = (
      await tx.execute<{ id: string }>(sql`
        insert into message_campaigns (institution_id, campus_id, kind, title, body, audience, channels, whatsapp_template_id,
          status, scheduled_at, idempotency_key, created_by)
        values (${institutionId}, null, 'fee_reminder', ${rule.t.subject}, ${rule.t.body},
          ${JSON.stringify({ roles: ['guardians'], feeStatus: { state: rule.state, days: rule.days } })}::jsonb,
          ${sql`array[${sql.join(
            channels.map((c) => sql`${c}`),
            sql`, `,
          )}]::text[]`},
          ${channels.includes('whatsapp') ? s.fee_whatsapp_template_id : null}, 'scheduled', now(),
          ${`auto:fee:${today}:${rule.key}`}, ${by})
        on conflict (institution_id, idempotency_key) do nothing returning id`)
    ).rows[0]?.id;
    if (!id) continue; // today's run for this rule already happened
    await startCampaign(tx, id, ['scheduled']);
    made++;
  }
  return made;
}

/**
 * Tells the guardians of newly absent students. In-app at once; the outside channels the institute
 * chose go through the dispatcher queue. The in-app wording is unchanged from before.
 */
export async function absenceAlerts(
  tx: Tx,
  institutionId: string,
  absent: { studentId: string; name: string }[],
  date: string,
  link: string,
) {
  const s = (
    await tx.execute<{ absence_channels: string[]; absence_whatsapp_template_id: string | null }>(
      sql`select absence_channels, absence_whatsapp_template_id from comms_settings`,
    )
  ).rows[0];
  const channels = (s?.absence_channels ?? []).filter(isExternal) as ExternalChannel[];
  const wa =
    channels.includes('whatsapp') && s?.absence_whatsapp_template_id
      ? (
          await tx.execute<{
            provider_template: string;
            language: string;
            body: string;
            variables: string[];
          }>(sql`
          select provider_template, language, body, variables from message_templates
          where id = ${s.absence_whatsapp_template_id} and provider_status = 'approved' and archived_at is null`)
        ).rows[0]
      : undefined;
  for (const kid of absent) {
    const guardians = await guardiansOf(tx, [kid.studentId]);
    if (!guardians.length) continue;
    let texts: Map<string, PerUserText> | undefined;
    if (wa) {
      const rec: Recipient[] = guardians.map((g) => ({
        userId: g,
        kind: 'guardian',
        children: [kid.studentId],
        campusId: null,
      }));
      const ctx = await renderContexts(tx, rec, [wa.body], undefined, date, {});
      texts = new Map(
        guardians.map((g) => [
          g,
          {
            title: `${kid.name} was absent`,
            body: `Marked absent on ${date}.`,
            waParams: wa.variables.map((n) => render(`{${n}}`, ctx.get(g) ?? {}) || '-'),
          },
        ]),
      );
    }
    await notifyUsers(tx, institutionId, guardians, {
      kind: 'attendance_alert',
      title: `${kid.name} was absent`,
      body: `Marked absent on ${date}.`,
      link,
      channels: channels.filter((c) => c !== 'whatsapp' || wa),
      texts,
      whatsapp: wa ? { name: wa.provider_template, language: wa.language } : undefined,
    });
  }
}

@Injectable()
export class AutomationsService extends TenantService {
  constructor(@Inject(Db) db: Db) {
    super(db);
  }

  get(a: Actor) {
    return this.tenant(a, async (tx) => {
      const s = (
        await tx.execute<{
          fee_before_days: number[];
          fee_after_days: number[];
          fee_channels: string[];
          absence_channels: string[];
          fee_whatsapp_template_id: string | null;
          absence_whatsapp_template_id: string | null;
        }>(sql`select * from comms_settings`)
      ).rows[0];
      return {
        feeBeforeDays: s?.fee_before_days ?? [],
        feeAfterDays: s?.fee_after_days ?? [],
        feeChannels: s?.fee_channels ?? [],
        absenceChannels: s?.absence_channels ?? [],
        feeWhatsappTemplateId: s?.fee_whatsapp_template_id ?? null,
        absenceWhatsappTemplateId: s?.absence_whatsapp_template_id ?? null,
        reminderHour: REMINDER_HOUR,
      };
    });
  }

  save(a: Actor, raw: unknown) {
    const i = automationInput.parse(raw);
    const days = (xs: number[]) => [...new Set(xs)].sort((x, y) => x - y);
    return this.tenant(a, async (tx) => {
      await tx.execute(sql`
        insert into comms_settings (institution_id, fee_before_days, fee_after_days, fee_channels, absence_channels,
          fee_whatsapp_template_id, absence_whatsapp_template_id, updated_by)
        values (${a.institutionId}, ${sql`array[${sql.join(
          days(i.feeBeforeDays).map((d) => sql`${d}`),
          sql`, `,
        )}]::smallint[]`},
          ${sql`array[${sql.join(
            days(i.feeAfterDays).map((d) => sql`${d}`),
            sql`, `,
          )}]::smallint[]`},
          ${sql`array[${sql.join(
            i.feeChannels.map((d) => sql`${d}`),
            sql`, `,
          )}]::text[]`},
          ${sql`array[${sql.join(
            i.absenceChannels.map((d) => sql`${d}`),
            sql`, `,
          )}]::text[]`},
          ${i.feeWhatsappTemplateId ?? null}, ${i.absenceWhatsappTemplateId ?? null}, ${a.userId})
        on conflict (institution_id) do update set fee_before_days = excluded.fee_before_days, fee_after_days = excluded.fee_after_days,
          fee_channels = excluded.fee_channels, absence_channels = excluded.absence_channels,
          fee_whatsapp_template_id = excluded.fee_whatsapp_template_id,
          absence_whatsapp_template_id = excluded.absence_whatsapp_template_id, updated_by = excluded.updated_by, updated_at = now()`);
      await this.audit(tx, a, 'comms.automations_saved', 'comms_settings', undefined, {
        feeBeforeDays: i.feeBeforeDays,
        feeAfterDays: i.feeAfterDays,
        feeChannels: i.feeChannels,
        absenceChannels: i.absenceChannels,
      });
    });
  }
}
