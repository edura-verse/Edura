import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import pg from 'pg';
import { BillingService } from '../src/modules/billing/application/billing.service.js';
import { hashPassword } from '../src/modules/identity/application/password.js';
import { credentials, users } from '../src/modules/identity/infrastructure/schema.js';
import { TenancyService } from '../src/modules/tenancy/application/tenancy.service.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import type { Actor } from '../src/platform/authz/actor.js';
import { PERMISSIONS } from '../src/platform/authz/permissions.js';
import { membershipRoles, rolePermissions, roles } from '../src/platform/authz/schema.js';
import { type Env, loadEnv } from '../src/platform/config/env.js';
import { Db } from '../src/platform/db/db.js';

export const TEST_ENCRYPTION_KEY = 'ZGV2LW9ubHktZmFrZS1rZXktMzItYnl0ZXMtbG5nISE=';
export const PASSWORD = 'correct horse battery staple';

export function testEnv(overrides: Record<string, string> = {}): Env {
  return loadEnv({
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    WEB_ORIGINS: 'http://localhost:3000',
    APP_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    // Suites script many changes per user; the write ceiling itself is tested in security.test.ts.
    RATE_LIMIT_USER_WRITES_PER_MINUTE: '100000',
    ...overrides,
  });
}

export function newDb(runtimeMax = 5): Db {
  return new Db(
    new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: runtimeMax }),
    new pg.Pool({ connectionString: process.env.TEST_PLATFORM_DATABASE_URL, max: 2 }),
  );
}

const rand = () => randomBytes(4).toString('hex');

export interface Tenant {
  institutionId: string;
  slug: string;
  ownerEmail: string;
  ownerUserId: string;
  ownerMembershipId: string;
  /** The organization's Main campus. */
  campusId: string;
}

/**
 * Owners require MFA in the product. Most tests are about other things, so by default the
 * fixture relaxes the owner role; MFA tests pass keepMfa to exercise the real rule.
 */
export async function seedTenant(
  db: Db,
  label: string,
  opts: { keepMfa?: boolean; plan?: 'basic' | 'standard' | 'enterprise' } = {},
): Promise<Tenant> {
  const slug = `${label}-${rand()}`;
  const ownerEmail = `owner-${slug}@example.test`;
  const r = await new TenancyService(db).createInstitution(
    {
      slug,
      legalName: `${label} institution`,
      owner: { email: ownerEmail, displayName: `${label} owner`, password: PASSWORD },
    },
    'test-suite',
  );
  if (!opts.keepMfa) {
    await db.withPlatform(
      { actor: 'test-suite', action: 'test.relax_mfa', reason: 'fixture' },
      (tx) =>
        tx
          .update(roles)
          .set({ requiresMfa: false })
          .where(and(eq(roles.institutionId, r.institutionId), eq(roles.key, 'owner'))),
    );
  }
  // Feature tests exercise everything, so test schools are on Enterprise unless a test says otherwise.
  await new BillingService(db).start(r.institutionId, r.ownerUserId, opts.plan ?? 'enterprise');
  return {
    institutionId: r.institutionId,
    slug,
    ownerEmail,
    ownerUserId: r.ownerUserId,
    ownerMembershipId: r.ownerMembershipId,
    campusId: r.campusId,
  };
}

/** Adds a member with a custom role holding exactly `permissions` (synthetic data only). */
export async function addMember(
  db: Db,
  t: Tenant,
  label: string,
  permissions: (typeof PERMISSIONS)[number][],
): Promise<{ email: string; userId: string; membershipId: string }> {
  const email = `${label}-${rand()}@example.test`;
  const hash = await hashPassword(PASSWORD);
  return db.withPlatform(
    { actor: 'test-suite', action: 'test.add_member', reason: 'fixture' },
    async (tx) => {
      const [u] = await tx.insert(users).values({ email, displayName: label }).returning();
      if (!u) throw new Error('user');
      await tx.insert(credentials).values({ userId: u.id, passwordHash: hash });
      const [m] = await tx
        .insert(memberships)
        .values({ institutionId: t.institutionId, userId: u.id })
        .returning();
      const [role] = await tx
        .insert(roles)
        .values({ institutionId: t.institutionId, key: `r_${rand()}`, name: label })
        .returning();
      if (!m || !role) throw new Error('membership/role');
      if (permissions.length) {
        await tx.insert(rolePermissions).values(
          permissions.map((p) => ({
            institutionId: t.institutionId,
            roleId: role.id,
            permissionKey: p,
          })),
        );
      }
      await tx
        .insert(membershipRoles)
        .values({ institutionId: t.institutionId, membershipId: m.id, roleId: role.id });
      return { email, userId: u.id, membershipId: m.id };
    },
  );
}

export const uuidOf = async (db: Db) =>
  (await db.global((tx) => tx.execute<{ id: string }>(sql`select uuidv7() as id`))).rows[0]
    ?.id as string;

/** drizzle wraps driver errors; the Postgres message lives in `cause`. */
export const errText = (e: unknown): string => {
  const parts: string[] = [];
  for (let x: unknown = e; x; x = (x as { cause?: unknown }).cause)
    parts.push(String((x as Error).message ?? x));
  return parts.join(' | ');
};

export async function failsWith(p: Promise<unknown>, re: RegExp): Promise<void> {
  let err: unknown;
  try {
    await p;
  } catch (e) {
    err = e;
  }
  if (err === undefined) throw new Error(`expected rejection matching ${re}, but it resolved`);
  const text = errText(err);
  if (!re.test(text)) throw new Error(`expected /${re.source}/ but got: ${text}`);
}

export function must<T>(v: T | undefined | null, what = 'value'): T {
  if (v === undefined || v === null) throw new Error(`${what} missing`);
  return v;
}

/** A service-level actor working inside tenant t's Main campus. */
export const actorFor = (t: Tenant, userId: string = t.ownerUserId): Actor => ({
  institutionId: t.institutionId,
  userId,
  campus: { campusId: t.campusId },
});

/** Another campus in tenant t, created through the audited platform role. */
export async function addCampus(db: Db, t: Tenant, name: string): Promise<string> {
  const code = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30);
  const r = await db.withPlatform(
    { actor: 'test-suite', action: 'test.add_campus', reason: 'fixture' },
    (tx) =>
      tx.execute<{ id: string }>(
        sql`insert into campuses (institution_id, name, code) values (${t.institutionId}, ${name}, ${code}) returning id`,
      ),
  );
  return must(r.rows[0], 'campus').id;
}
