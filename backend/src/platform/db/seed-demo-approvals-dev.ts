import { sql } from 'drizzle-orm';
import { registerDemoKind } from '../approvals/demo-kind.js';
import { cancelApproval, decideApproval, requestApproval } from '../approvals/engine.js';
import { PERMISSIONS } from '../authz/permissions.js';
import { createDb } from './db.js';

/**
 * LOCAL DEVELOPMENT ONLY. Makes a handful of `demo` approval requests in one institution so the
 * Approvals pages have something to show: some waiting, one half-approved, one rejected, one
 * withdrawn. They are asked by the member with the given email and decided by the owner.
 *   tsx src/platform/db/seed-demo-approvals-dev.ts <school-code> <requester-email> [--count=8]
 * Refuses production. The `demo` kind itself exists only under NODE_ENV=test or EDURA_DEMO_APPROVALS=on.
 */
if (process.env.NODE_ENV === 'production')
  throw new Error('seed-demo-approvals is for local development only');
const [slug, email] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!slug || !email)
  throw new Error('usage: seed-demo-approvals-dev <school-code> <requester-email>');
const count = Number(process.argv.find((a) => a.startsWith('--count='))?.slice(8) ?? 8);
if (!Number.isInteger(count) || count < 1 || count > 200) throw new Error('--count must be 1..200');
const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is required (see "Local setup" in cloud.md)`);
  return v;
};

registerDemoKind();
const db = createDb(need('DATABASE_URL'), need('PLATFORM_DATABASE_URL'));
try {
  const who = await db.withPlatform(
    { actor: 'seed-demo-approvals', action: 'dev.seed_approvals', reason: `local dev: ${slug}` },
    async (tx) => {
      const r = await tx.execute<{
        institution_id: string;
        owner: string;
        requester: string;
        campus: string;
      }>(sql`
        select i.id as institution_id,
          (select m.user_id from memberships m join membership_roles mr on mr.membership_id = m.id
             join roles r on r.id = mr.role_id and r.institution_id = mr.institution_id
           where m.institution_id = i.id and r.key = 'owner' limit 1) as owner,
          (select u.id from users u join memberships m on m.user_id = u.id
           where m.institution_id = i.id and lower(u.email) = lower(${email}) limit 1) as requester,
          (select c.id from campuses c where c.institution_id = i.id order by c.created_at limit 1) as campus
        from institutions i where i.slug = ${slug}`);
      return r.rows[0];
    },
  );
  if (!who?.owner || !who.requester || !who.campus)
    throw new Error('institution, owner, requester or campus not found');
  const campus = { campusId: who.campus };
  const requester = { institutionId: who.institution_id, userId: who.requester, campus };
  const owner = {
    institutionId: who.institution_id,
    userId: who.owner,
    campus,
    permissions: new Set<string>(PERMISSIONS),
  };
  const ctx = (userId: string) => ({ tenantId: who.institution_id, actorUserId: userId, campus });
  const SUMMARIES = [
    'Refund PKR 2,500 to Ali Raza (voucher 1042)',
    'Advance salary PKR 40,000 for Sana Malik',
    'Replace projector in Lab 2',
    'Waive late fee PKR 800 for Hamza Iqbal',
    'Student trip transport PKR 18,000',
    '=HYPERLINK("http://example.test","formula in a summary")',
    '<b>Markup</b> & "quotes" in a summary',
    'Annual maintenance contract PKR 120,000',
  ];
  const made: string[] = [];
  for (let i = 0; i < count; i++) {
    const r = await db.withTenant(ctx(requester.userId), (tx) =>
      requestApproval(tx, requester, {
        kind: 'demo',
        subjectId: crypto.randomUUID(),
        summary: `${SUMMARIES[i % SUMMARIES.length]}${i >= SUMMARIES.length ? ` (#${i + 1})` : ''}`,
        amountMinor: [250_000, 4_000_000, 90_000, 80_000, 1_800_000, 12_000_000][i % 6] as number,
      }),
    );
    made.push(r.id);
  }
  // one half-approved, one rejected, one withdrawn
  if (made[0])
    await db.withTenant(ctx(owner.userId), (tx) =>
      decideApproval(tx, owner, made[0] as string, { action: 'approve' }),
    );
  if (made[1])
    await db.withTenant(ctx(owner.userId), (tx) =>
      decideApproval(tx, owner, made[1] as string, {
        action: 'reject',
        note: 'Please attach the receipt first',
      }),
    );
  if (made[2])
    await db.withTenant(ctx(requester.userId), (tx) =>
      cancelApproval(
        tx,
        { ...requester, permissions: new Set() },
        made[2] as string,
        'Asked by mistake',
      ),
    );
  console.log(`made ${made.length} demo approval request(s) in ${slug}`);
} finally {
  await db.close();
}
