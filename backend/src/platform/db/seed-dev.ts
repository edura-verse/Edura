import { TenancyService } from '../../modules/tenancy/application/tenancy.service.js';
import { createDb } from './db.js';

/** Synthetic local data only: two institutions with one owner each. Refuses to run in production. */
if (process.env.NODE_ENV === 'production')
  throw new Error('seed-dev is for local development only');
const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required (see "Local setup" in cloud.md)`);
  return v;
};

const PASSWORD = 'dev-password-123'; // fake, local only
const db = createDb(need('DATABASE_URL'), need('PLATFORM_DATABASE_URL'));
const tenancy = new TenancyService(db);
try {
  for (const [slug, legalName, type, email] of [
    ['alpha-school', 'Alpha School (synthetic)', 'school', 'owner@alpha.test'],
    ['beta-college', 'Beta College (synthetic)', 'college', 'owner@beta.test'],
  ] as const) {
    try {
      await tenancy.createInstitution(
        {
          slug,
          legalName,
          type,
          owner: { email, displayName: `${slug} owner`, password: PASSWORD },
        },
        'seed-dev',
      );
      console.log(`created ${slug}: ${email} / ${PASSWORD}`);
    } catch (e) {
      const text = String((e as { cause?: unknown }).cause ?? e);
      if (!/duplicate key/.test(text)) throw e;
      console.log(`${slug} already exists, skipped`);
    }
  }
} finally {
  await db.close();
}
