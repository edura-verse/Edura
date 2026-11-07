import { sql } from 'drizzle-orm';
import { SecretBox } from '../crypto/secretbox.js';
import { createDb } from './db.js';

/**
 * One-off, idempotent: encrypts contact fields written before encryption at rest existed.
 * Rows already sealed (`v1.` prefix) are skipped. Runs as the audited platform role.
 *   pnpm db:encrypt-pii
 */
const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required (see "Local setup" in cloud.md)`);
  return v;
};
const COLUMNS = {
  students: ['phone', 'address', 'emergency_name', 'emergency_phone'],
  staff_profiles: ['phone'],
  guardians: ['phone'],
} as const;

const box = new SecretBox(need('APP_ENCRYPTION_KEY'));
const db = createDb(
  need('DATABASE_URL'),
  need('PLATFORM_DATABASE_URL'),
  process.env.DATABASE_SSL === 'require' ? 'require' : 'disable',
);
try {
  const n = await db.withPlatform(
    { actor: 'encrypt-pii', action: 'data.encrypt_pii', reason: 'encrypt contact data at rest' },
    async (tx) => {
      let count = 0;
      for (const [table, cols] of Object.entries(COLUMNS)) {
        for (const col of cols) {
          const t = sql.identifier(table);
          const c = sql.identifier(col);
          const rows = await tx.execute<{ i: string; u: string; v: string }>(
            sql`select institution_id as i, user_id as u, ${c} as v from ${t} where ${c} is not null and ${c} <> '' and ${c} not like 'v1.%'`,
          );
          for (const r of rows.rows) {
            await tx.execute(
              sql`update ${t} set ${c} = ${box.sealPii(r.v, r.i, r.u)} where institution_id = ${r.i} and user_id = ${r.u}`,
            );
          }
          count += rows.rows.length;
        }
      }
      return count;
    },
  );
  console.log(`encrypted ${n} contact field(s)`);
} finally {
  await db.close();
}
