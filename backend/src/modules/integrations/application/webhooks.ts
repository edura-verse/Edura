import { sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';

export const WEBHOOK_EVENTS = [
  'student.created',
  'student.updated',
  'student.archived',
  'attendance.marked',
  'fee_voucher.created',
  'payment.recorded',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number] | 'ping';

/**
 * Outbox: one delivery per active endpoint that wants this event, written in the caller's
 * transaction so it commits or rolls back with the change. The worker sends it later. One cheap
 * insert of zero rows when the school has no webhook. `data` must hold ids and names only: never
 * contact details, notes, CNIC, passwords or face data.
 */
export async function emitEvent(
  tx: Tx,
  institutionId: string,
  event: WebhookEvent,
  data: Record<string, unknown>,
  endpointId?: string,
): Promise<void> {
  await tx.execute(sql`
    with t as (
      select id as endpoint_id, uuidv7() as id from webhook_endpoints
      where ${endpointId ? sql`id = ${endpointId}` : sql`active and ${event} = any(events)`})
    insert into webhook_deliveries (institution_id, id, endpoint_id, event, payload)
    select ${institutionId}, t.id, t.endpoint_id, ${event},
      jsonb_build_object('id', t.id, 'event', ${event}::text, 'at', now(), 'data', ${JSON.stringify(data)}::jsonb)
    from t`);
}

/** emitEvent for many records in one statement (a bulk import emits one event per student). */
export async function emitEvents(
  tx: Tx,
  institutionId: string,
  event: WebhookEvent,
  datas: Record<string, unknown>[],
): Promise<void> {
  if (!datas.length) return;
  await tx.execute(sql`
    with t as (
      select uuidv7() as id, e.id as endpoint_id, d.data
      from webhook_endpoints e
      cross join jsonb_array_elements(${JSON.stringify(datas)}::jsonb) as d(data)
      where e.active and ${event} = any(e.events))
    insert into webhook_deliveries (institution_id, id, endpoint_id, event, payload)
    select ${institutionId}, t.id, t.endpoint_id, ${event},
      jsonb_build_object('id', t.id, 'event', ${event}::text, 'at', now(), 'data', t.data)
    from t`);
}

/** The webhook endpoint secret is sealed to its organization (SecretBox AAD). */
export const secretAad = (institutionId: string) => `webhook:${institutionId}`;

/** Scheme and host only: what audit rows and notifications show (paths can carry tokens). */
export const originOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return '(invalid address)';
  }
};
