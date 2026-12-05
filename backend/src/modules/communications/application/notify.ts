import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';

export type Channel = 'in_app' | 'email' | 'sms' | 'whatsapp';
export interface Payload {
  kind: string;
  title: string;
  body: string;
  link?: string;
  announcementId?: string;
  /** In-app is always delivered. Others are recorded honestly: until a provider is configured they are `not_configured`. */
  channels?: Channel[];
  /** The campus the notifications belong to; default the session's (required at organization level). */
  campusId?: string;
}

/**
 * External delivery adapters (email, SMS, WhatsApp) plug in here. None is configured because no
 * provider credentials exist yet, so requests for those channels are stored with status
 * `not_configured` and never reported as delivered.
 */
export const ADAPTERS: Partial<
  Record<Channel, (to: string, p: Payload) => Promise<{ ref: string }>>
> = {};

/** One notification per recipient, with a delivery row per requested channel. */
export async function notifyUsers(
  tx: Tx,
  institutionId: string,
  recipients: string[],
  p: Payload,
): Promise<number> {
  const ids = [...new Set(recipients)];
  if (!ids.length) return 0;
  const rows = await tx.execute<{ id: string }>(
    p.campusId
      ? sql`
    insert into notifications (institution_id, campus_id, recipient_user_id, announcement_id, kind, title, body, link)
    select ${institutionId}, ${p.campusId}::uuid, u, ${p.announcementId ?? null}, ${p.kind}, ${p.title}, ${p.body}, ${p.link ?? null}
    from unnest(array[${inList(ids)}]::uuid[]) as u returning id`
      : sql`
    insert into notifications (institution_id, recipient_user_id, announcement_id, kind, title, body, link)
    select ${institutionId}, u, ${p.announcementId ?? null}, ${p.kind}, ${p.title}, ${p.body}, ${p.link ?? null}
    from unnest(array[${inList(ids)}]::uuid[]) as u returning id`,
  );
  const channels = [...new Set<Channel>(['in_app', ...(p.channels ?? [])])];
  for (const ch of channels) {
    const status = ch === 'in_app' ? 'delivered' : ADAPTERS[ch] ? 'queued' : 'not_configured';
    const ns = inList(rows.rows.map((r) => r.id));
    await tx.execute(
      p.campusId
        ? sql`
      insert into notification_deliveries (institution_id, campus_id, notification_id, channel, status)
      select ${institutionId}, ${p.campusId}::uuid, n, ${ch}, ${status} from unnest(array[${ns}]::uuid[]) as n`
        : sql`
      insert into notification_deliveries (institution_id, notification_id, channel, status)
      select ${institutionId}, n, ${ch}, ${status} from unnest(array[${ns}]::uuid[]) as n`,
    );
  }
  return rows.rows.length;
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
