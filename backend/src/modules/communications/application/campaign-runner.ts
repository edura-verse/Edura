import { sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Tx } from '../../../platform/db/db.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { type Audience, audienceSchema } from '../domain/audience.js';
import { type ExternalChannel, isExternal } from '../domain/delivery.js';
import { render } from '../domain/placeholders.js';
import { type Recipient, renderContexts, resolveAudience } from './audience.js';
import { notifyUsers, type PerUserText } from './notify.js';

export type CampaignRow = {
  id: string;
  institution_id: string;
  campus_id: string | null;
  kind: string;
  title: string;
  body: string;
  audience: unknown;
  channels: string[];
  vars: Record<string, string>;
  whatsapp_template_id: string | null;
  emergency: boolean;
  status: string;
  created_by: string;
};

/** Meta refuses empty variables, newlines, tabs and runs of spaces inside one. */
const waParam = (v: string) =>
  v
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, 1000) || '-';

/**
 * Turns a draft or scheduled campaign into notifications and queued deliveries, once.
 * The row lock makes a second caller (another worker, a double click) wait, then find the campaign
 * already `sending` and do nothing. Returns null when there was nothing to start.
 */
export async function startCampaign(
  tx: Tx,
  campaignId: string,
  allowed: ('draft' | 'scheduled')[] = ['draft', 'scheduled'],
): Promise<{ recipients: number } | null> {
  const c = (
    await tx.execute<CampaignRow>(
      sql`select * from message_campaigns where id = ${campaignId} for update`,
    )
  ).rows[0];
  if (!c || !(allowed as string[]).includes(c.status)) return null;
  await tx.execute(
    sql`update message_campaigns set status = 'sending', started_at = now(), updated_at = now() where id = ${c.id}`,
  );
  const audience: Audience = audienceSchema.parse(c.audience);
  const today = await todayFor(tx);
  const recipients = await resolveAudience(tx, audience, today, c.campus_id);

  const wa = c.whatsapp_template_id
    ? (
        await tx.execute<{
          provider_template: string;
          language: string;
          body: string;
          variables: string[];
        }>(sql`
          select provider_template, language, body, variables from message_templates
          where id = ${c.whatsapp_template_id} and provider_status = 'approved' and archived_at is null`)
      ).rows[0]
    : undefined;
  const ctx = await renderContexts(
    tx,
    recipients,
    [c.title, c.body, ...(wa ? [wa.body] : [])],
    audience.feeStatus,
    today,
    c.vars,
  );
  const texts = new Map<string, PerUserText>();
  for (const r of recipients) {
    const v = ctx.get(r.userId) ?? {};
    texts.set(r.userId, {
      title: render(c.title, v),
      body: render(c.body, v),
      waParams: wa?.variables.map((n) => waParam(v[n] ?? '')),
    });
  }

  // An announcement with no campus is the whole organization's, and the database lets only an owner or
  // institute administrator write one (campus_shared_owner_only). A job has no signed-in user, so act as
  // the sender for this one insert; a sender who may not write organization-wide uses a campus instead.
  const prevUser =
    (await tx.execute<{ u: string | null }>(sql`select current_setting('app.user_id', true) as u`))
      .rows[0]?.u ?? '';
  await tx.execute(sql`select set_config('app.user_id', ${c.created_by}, true)`);
  let annCampus = c.campus_id;
  if (!annCampus) {
    const ownerLike =
      (
        await tx.execute(sql`
        select 1 from memberships m join membership_roles mr on mr.membership_id = m.id join roles r on r.id = mr.role_id
        where m.user_id = ${c.created_by} and m.status = 'active' and r.is_system and r.key in ('owner', 'institute_admin') limit 1`)
      ).rows.length > 0;
    if (!ownerLike) annCampus = recipients[0]?.campusId ?? null;
  }
  const ann = (
    await tx.execute<{ id: string }>(sql`
      insert into announcements (institution_id, campus_id, kind, title, body, audience, created_by)
      values (${c.institution_id}, ${annCampus}, ${c.kind}, ${c.title}, ${c.body},
        ${sql`array[${sql.join(
          (audience.roles.length ? audience.roles : ['selected people']).map((x) => sql`${x}`),
          sql`, `,
        )}]::text[]`}, ${c.created_by}) returning id`)
  ).rows[0]?.id as string;
  await tx.execute(sql`select set_config('app.user_id', ${prevUser}, true)`);

  const external = c.channels.filter((x) => isExternal(x)) as ExternalChannel[];
  const byCampus = new Map<string | null, Recipient[]>();
  for (const r of recipients) byCampus.set(r.campusId, [...(byCampus.get(r.campusId) ?? []), r]);
  let sent = 0;
  for (const [campusId, group] of byCampus)
    sent += await notifyUsers(
      tx,
      c.institution_id,
      group.map((g) => g.userId),
      {
        kind: c.kind,
        title: c.title,
        body: c.body,
        texts,
        announcementId: ann,
        campaignId: c.id,
        channels: external,
        campusId: campusId ?? undefined,
        whatsapp: wa ? { name: wa.provider_template, language: wa.language } : undefined,
        emergency: c.emergency,
      },
    );
  const pending = (
    await tx.execute<{ n: number }>(
      sql`select count(*)::int as n from notification_deliveries where campaign_id = ${c.id} and status = 'queued'`,
    )
  ).rows[0]?.n;
  await tx.execute(sql`
    update message_campaigns set announcement_id = ${ann}, recipients = ${sent}, updated_at = now(),
      status = ${pending ? 'sending' : 'done'}, finished_at = ${pending ? null : sql`now()`}
    where id = ${c.id}`);
  const bypassed = c.emergency
    ? ((
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from notification_deliveries where campaign_id = ${c.id} and bypassed_opt_out`,
        )
      ).rows[0]?.n ?? 0)
    : 0;
  await recordAudit(tx, {
    institutionId: c.institution_id,
    actorUserId: c.created_by,
    action: c.emergency ? 'comms.emergency_sent' : 'comms.campaign_sent',
    entityType: 'message_campaign',
    entityId: c.id,
    meta: {
      recipients: sent,
      channels: c.channels,
      emergency: c.emergency,
      optOutBypassed: bypassed,
    },
  });
  return { recipients: sent };
}

/** A campaign is `done` once nothing of it is waiting to be sent (receipts may still arrive). */
export async function completeCampaigns(tx: Tx): Promise<number> {
  const r = await tx.execute(sql`
    update message_campaigns c set status = 'done', finished_at = now(), updated_at = now()
    where c.status = 'sending' and c.announcement_id is not null
      and not exists (select 1 from notification_deliveries d where d.campaign_id = c.id and d.status = 'queued')`);
  return r.rowCount ?? 0;
}
