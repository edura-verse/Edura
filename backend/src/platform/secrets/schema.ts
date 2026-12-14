import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { idCol, tenantCol } from '../db/columns.js';

/**
 * Per-institution credentials for an outside provider (payment gateway, SMS, WhatsApp, email).
 * Only ciphertext is stored (AES-256-GCM, platform/secrets). `last4` is the only part ever shown.
 */
export const providerCredentials = pgTable(
  'provider_credentials',
  {
    institutionId: tenantCol(),
    id: idCol().primaryKey(),
    provider: text('provider').notNull(),
    keyName: text('key_name').notNull(),
    ciphertext: text('ciphertext').notNull(),
    last4: text('last4').notNull(),
    setBy: uuid('set_by'),
    setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('provider_credentials_key').on(t.institutionId, t.provider, t.keyName),
    index('provider_credentials_provider_idx').on(t.institutionId, t.provider),
  ],
);
