import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idCol, tenantCol } from '../db/columns.js';

/**
 * Every inbound provider webhook event, once. `unique (provider, event_id)` is how a replayed or
 * duplicated delivery is recognised and ignored (spec 4.6). The tenant is the institution the
 * provider event belongs to (found from the credential or reference, never from the request body).
 */
export const providerWebhookEvents = pgTable(
  'provider_webhook_events',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    eventType: text('event_type'),
    payload: jsonb('payload'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('provider_webhook_events_key').on(t.provider, t.eventId),
    index('provider_webhook_events_tenant_idx').on(t.institutionId, t.receivedAt),
  ],
);
