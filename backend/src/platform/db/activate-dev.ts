import { and, eq } from 'drizzle-orm';
import { institutions, memberships } from '../../modules/tenancy/infrastructure/schema.js';
import { createDb } from './db.js';

/**
 * LOCAL DEVELOPMENT ONLY. Marks every pending student/guardian of one institution as active, to
 * stand in for the owner approving a payment quote (which does not exist yet). Refuses production.
 *   pnpm db:activate <school-code>
 */
if (process.env.NODE_ENV === 'production')
  throw new Error('activate-dev is for local development only');
const slug = process.argv[2];
if (!slug) throw new Error('usage: db:activate <school-code>');
const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required (see "Local setup" in cloud.md)`);
  return v;
};

const db = createDb(need('DATABASE_URL'), need('PLATFORM_DATABASE_URL'));
try {
  const n = await db.withPlatform(
    {
      actor: 'activate-dev',
      action: 'dev.activate_pending',
      reason: `local dev: activate pending in ${slug}`,
    },
    async (tx) => {
      const [inst] = await tx
        .select({ id: institutions.id })
        .from(institutions)
        .where(eq(institutions.slug, slug));
      if (!inst) throw new Error(`no institution with school code "${slug}"`);
      const rows = await tx
        .update(memberships)
        .set({ status: 'active' })
        .where(
          and(eq(memberships.institutionId, inst.id), eq(memberships.status, 'pending_payment')),
        )
        .returning({ id: memberships.id });
      return rows.length;
    },
  );
  console.log(`activated ${n} pending account(s) in ${slug}`);
} finally {
  await db.close();
}
