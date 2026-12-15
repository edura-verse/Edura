import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { currentPlan } from '../../billing/application/billing.service.js';
import { type Channel, isExternal } from '../domain/delivery.js';
import { enqueueJob } from './ports.js';

export type { Channel };

/** What one recipient is sent when it differs from the shared title/body (campaign placeholders). */
export interface PerUserText {
  title: string;
  body: string;
  /** WhatsApp: the template variables for this person, in order. */
  waParams?: string[];
}

export interface Payload {
  kind: string;
  title: string;
  body: string;
  link?: string;
  announcementId?: string;
  /**
   * In-app is always delivered. Each other channel is queued for the dispatcher when the institute
   * has switched it on, and recorded honestly as `not_configured` when it has not.
   */
  channels?: Channel[];
  /** The campus the notifications belong to; default the session's (required at organization level). */
  campusId?: string;
  campaignId?: string;
  /** Overrides title/body per recipient. */
  texts?: Map<string, PerUserText>;
  /** WhatsApp: the approved template to send (variables come from `texts`). */
  whatsapp?: { name: string; language: string };
  /** Emergency notice: sent on every requested channel even where the person opted out. */
  emergency?: boolean;
}

/**
 * One notification per recipient, with a delivery row per requested channel.
 * External rows start `queued` and are picked up by the dispatcher job (comms.dispatch); a person
 * who opted out of a channel gets a `skipped` row instead (unless the notice is an emergency).
 */
export async function notifyUsers(
  tx: Tx,
  institutionId: string,
  recipients: string[],
  p: Payload,
): Promise<number> {
  const ids = [...new Set(recipients)];
  if (!ids.length) return 0;
  const textOf = (u: string) => p.texts?.get(u) ?? { title: p.title, body: p.body };
  const people = JSON.stringify(ids.map((u) => ({ u, t: textOf(u).title, b: textOf(u).body })));
  const campus = p.campusId
    ? sql`${p.campusId}::uuid`
    : sql`nullif(current_setting('app.campus_id', true), '')::uuid`;
  const rows = await tx.execute<{ id: string; u: string }>(sql`
    insert into notifications (institution_id, campus_id, recipient_user_id, announcement_id, kind, title, body, link, emergency)
    select ${institutionId}, ${campus}, x.u, ${p.announcementId ?? null}, ${p.kind}, x.t, x.b, ${p.link ?? null}, ${p.emergency ?? false}
    from jsonb_to_recordset(${people}::jsonb) as x(u uuid, t text, b text)
    on conflict (announcement_id, recipient_user_id) where announcement_id is not null do nothing
    returning id, recipient_user_id as u`);
  const made = rows.rows;
  if (!made.length) return 0;
  const external = [...new Set((p.channels ?? []).filter(isExternal))];
  const notifIds = JSON.stringify(made.map((r) => r.id));
  // In-app: the message is in the person's inbox, which is the whole job.
  await tx.execute(sql`
    insert into notification_deliveries (institution_id, campus_id, notification_id, channel, status, campaign_id, delivered_at)
    select ${institutionId}, ${campus}, n::uuid, 'in_app', 'delivered', ${p.campaignId ?? null}, now() from jsonb_array_elements_text(${notifIds}::jsonb) as n`);
  if (!external.length) return made.length;

  const enabled = new Map(
    (
      await tx.execute<{ channel: string; provider: string }>(
        sql`select channel, provider from comms_channel_settings where enabled`,
      )
    ).rows.map((r) => [r.channel, r.provider]),
  );
  const planOk = (await currentPlan(tx, institutionId)).features.includes('comms_channels');
  const optedOut = new Set(
    (
      await tx.execute<{ u: string; c: string }>(sql`
        select user_id as u, channel as c from comms_preferences
        where opted_out and user_id in (select (jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid)`)
    ).rows.map((r) => `${r.u}|${r.c}`),
  );
  let queued = false;
  for (const ch of external) {
    const provider = enabled.get(ch);
    const rows = made.map((r) => {
      const t = textOf(r.u);
      const out = optedOut.has(`${r.u}|${ch}`);
      const bypass = out && Boolean(p.emergency);
      let status = 'queued';
      let error: string | null = null;
      if (!planOk || !provider) {
        status = 'not_configured';
        error = planOk
          ? 'No provider is set up for this channel.'
          : 'Your plan does not include external channels.';
      } else if (out && !bypass) {
        status = 'skipped';
        error = 'opted_out';
      } else if (ch === 'whatsapp' && !p.whatsapp) {
        status = 'not_configured';
        error = 'WhatsApp needs an approved template.';
      }
      if (status === 'queued') queued = true;
      const rendered =
        status === 'queued'
          ? {
              subject: t.title,
              text: t.body,
              ...(ch === 'whatsapp' &&
                p.whatsapp && { template: { ...p.whatsapp, params: t.waParams ?? [] } }),
            }
          : null;
      return {
        n: r.id,
        s: status,
        e: error,
        k: deliveryKey(institutionId, r.id, ch),
        r: rendered,
        b: bypass,
      };
    });
    // One statement per channel however many people: a school-wide campaign is thousands of rows.
    await tx.execute(sql`
      insert into notification_deliveries (institution_id, campus_id, notification_id, channel, status, error, campaign_id,
        provider, idempotency_key, rendered, bypassed_opt_out)
      select ${institutionId}, ${campus}, d.n, ${ch}, d.s, d.e, ${p.campaignId ?? null},
        ${provider ?? null}, d.k, d.r, d.b
      from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as d(n uuid, s text, e text, k text, r jsonb, b boolean)`);
  }
  if (queued) await wakeDispatcher(tx, institutionId);
  return made.length;
}

/** Stable per delivery: the same notification and channel always give the same key. */
export const deliveryKey = (institutionId: string, notificationId: string, channel: string) =>
  createHash('sha256')
    .update(`${institutionId}:${notificationId}:${channel}`)
    .digest('hex')
    .slice(0, 48);

/**
 * Asks the worker to look at this institute's queued deliveries (now, or at `runAt` for a retry).
 * Skipped only while a run that has not started is already due by then: a run that finished (or is
 * running) may have missed this delivery, and the platform queue never reuses an idempotency key,
 * so every wake that is really needed gets its own key.
 */
export async function wakeDispatcher(tx: Tx, institutionId: string, runAt = new Date()) {
  const due = await tx.execute(sql`
    select 1 from jobs
    where institution_id = ${institutionId} and kind = 'comms.dispatch' and status = 'queued' and run_at <= ${runAt.toISOString()}::timestamptz
    limit 1`);
  if (due.rows.length) return;
  await enqueueJob(tx, institutionId, {
    kind: 'comms.dispatch',
    payload: {},
    runAt,
    idempotencyKey: `comms.dispatch:${runAt.getTime()}:${randomUUID().slice(0, 8)}`,
  });
}

export async function guardiansOf(tx: Tx, studentIds: string[]): Promise<string[]> {
  if (!studentIds.length) return [];
  const r = await tx.execute<{ g: string }>(sql`
    select distinct gl.guardian_user_id as g from guardian_links gl
    join memberships m on m.institution_id = gl.institution_id and m.user_id = gl.guardian_user_id and m.status = 'active'
    where gl.student_user_id in (${inList(studentIds)})`);
  return r.rows.map((x) => x.g);
}

/** Active students (and optionally their guardians) of a class for the current session. */
export async function classRecipients(
  tx: Tx,
  classId: string,
  withGuardians: boolean,
  withStudents = true,
): Promise<string[]> {
  const st = (
    await tx.execute<{ u: string }>(sql`
      select e.student_user_id as u from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current
      join memberships m on m.institution_id = e.institution_id and m.user_id = e.student_user_id and m.status = 'active'
      where e.class_id = ${classId} and e.status = 'enrolled'`)
  ).rows.map((r) => r.u);
  return [...(withStudents ? st : []), ...(withGuardians ? await guardiansOf(tx, st) : [])];
}

/** Active members whose roles carry this permission (e.g. who hears about failed check-ins). */
export async function holdersOf(tx: Tx, permission: string): Promise<string[]> {
  const r = await tx.execute<{ u: string }>(sql`
    select distinct m.user_id as u from memberships m join membership_roles mr on mr.membership_id = m.id
    join role_permissions rp on rp.role_id = mr.role_id and rp.institution_id = mr.institution_id
    where m.status = 'active' and rp.permission_key = ${permission}`);
  return r.rows.map((x) => x.u);
}
