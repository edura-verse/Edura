import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, seedTenant } from './fixtures.js';
import { harness, uniq } from './harness.js';

// Organizations (owner request 2026-11-26): Organization -> Institutes -> Campuses. Super Admins hold
// the Owner role in every institute; each institute has its own Institute Administrator; one
// subscription for the organization; more than one institute is Enterprise only.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;
const asPlatform = (fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, fn);
/** Test schools skip MFA (as seedTenant does for the first institute). */
const relaxMfa = (institutionId: string) =>
  asPlatform((tx) =>
    tx.execute(sql`update roles set requires_mfa = false where institution_id = ${institutionId}`),
  );
const me = async (cookie: string) =>
  (await h.call('GET', '/auth/me', cookie)).json() as {
    permissions: string[];
    organization: { name: string; superAdmin: boolean; institutes: number } | null;
    institutes: { id: string; name: string }[];
  };
async function switchTo(cookie: string, institutionId: string) {
  const r = await h.call('POST', '/auth/switch', cookie, { institutionId });
  expect(r.statusCode, r.body).toBe(200);
  return `edura_session=${r.cookies.find((c) => c.name === 'edura_session')?.value}`;
}
/** /auth/switch revokes the old session, so each institute gets a fresh owner sign-in. */
const ownerIn = async (institutionId: string) =>
  switchTo((await h.login({ email: h.A.ownerEmail, password: PASSWORD })).cookie, institutionId);
const addInstitute = (cookie: string, name = 'Second College') =>
  h.call('POST', '/org/institutes', cookie, { name, code: `inst-${uniq()}`, type: 'college' });

let second: string;

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000', RATE_LIMIT_USER_PER_MINUTE: '1000000' });
}, 120_000);
afterAll(async () => {
  await h.close();
});

describe('organizations', () => {
  it('every school is a one-institute organization with its owner as Super Admin', async () => {
    const m = await me(h.adminA);
    expect(m.organization).toMatchObject({ superAdmin: true, institutes: 1 });
    expect(m.permissions).toContain('billing:manage');
    const org = await h.ok<{ institutes: unknown[]; superAdmins: { userId: string }[] }>(
      h.call('GET', '/org', h.adminA),
    );
    expect(org.institutes).toHaveLength(1);
    expect(org.superAdmins.map((s) => s.userId)).toEqual([h.A.ownerUserId]);
  });

  it('staff without billing:manage cannot open the organization console', async () => {
    const t = await h.teacher(h.adminA);
    expect((await h.call('GET', '/org', t.cookie)).statusCode).toBe(403);
  });

  it('below Enterprise a second institute is refused', async () => {
    const basic = await seedTenant(h.db, 'basic', { plan: 'basic' });
    const { cookie } = await h.login({ email: basic.ownerEmail, password: PASSWORD });
    const r = await addInstitute(cookie);
    expect(r.statusCode).toBe(403);
    expect(code(r)).toBe('PLAN_FEATURE_NOT_INCLUDED');
  });

  it('a Super Admin adds an institute, becomes its Owner and can switch into it', async () => {
    second = (await h.ok<{ institutionId: string }>(addInstitute(h.adminA), 201)).institutionId;
    await relaxMfa(second);
    const m = await me(await ownerIn(h.A.institutionId));
    expect(m.institutes.map((i) => i.id)).toEqual(
      expect.arrayContaining([h.A.institutionId, second]),
    );
    const there = await ownerIn(second);
    const m2 = await me(there);
    expect(m2.organization).toMatchObject({ superAdmin: true, institutes: 2 });
    const org = await h.ok<{ institutes: { id: string; current: boolean }[] }>(
      h.call('GET', '/org', there),
    );
    expect(org.institutes.find((i) => i.current)?.id).toBe(second);
    expect(org.institutes).toHaveLength(2);
    // Same organization, same subscription: the new institute is on Enterprise too.
    const billing = await h.ok<{ plan: { key: string }; usage: { institutes: number } }>(
      h.call('GET', '/billing', there),
    );
    expect(billing.plan.key).toBe('enterprise');
    expect(billing.usage.institutes).toBe(2);
  });

  it('another organization cannot reach these institutes', async () => {
    const r = await h.call('POST', `/org/institutes/${second}/admins`, h.adminB, {
      name: 'Intruder',
      email: `x-${uniq()}@example.test`,
    });
    expect(r.statusCode).toBe(404);
  });

  it('an Institute Administrator runs their institute but not the plan or the organization', async () => {
    const email = `ia-${uniq()}@example.test`;
    const r = await h.ok<{ tempPassword: string; userId: string }>(
      h.call('POST', `/org/institutes/${second}/admins`, await ownerIn(h.A.institutionId), {
        name: 'Inst Admin',
        email,
      }),
      201,
    );
    expect(r.tempPassword).toBeTruthy();
    await relaxMfa(second);
    const cookie = await h.signIn({ email }, r.tempPassword);
    const m = await me(cookie);
    expect(m.permissions).toContain('campuses:manage');
    expect(m.permissions).toContain('roles:manage');
    expect(m.permissions).not.toContain('billing:manage');
    expect(m.institutes.map((i) => i.id)).toEqual([second]);
    expect((await h.call('GET', '/org', cookie)).statusCode).toBe(403);
    const plan = await h.call('POST', '/billing/plan', cookie, {
      planKey: 'basic',
      students: 1,
      teachers: 1,
    });
    expect(plan.statusCode).toBe(403);
    // Listed on the console, and removable.
    const org = await h.ok<{ institutes: { id: string; admins: { userId: string }[] }[] }>(
      h.call('GET', '/org', await ownerIn(h.A.institutionId)),
    );
    expect(org.institutes.find((i) => i.id === second)?.admins.map((x) => x.userId)).toEqual([
      r.userId,
    ]);
    await h.ok(
      h.call(
        'DELETE',
        `/org/institutes/${second}/admins/${r.userId}`,
        await ownerIn(h.A.institutionId),
      ),
      204,
    );
    expect((await me(cookie)).permissions).not.toContain('campuses:manage');
  });

  it('an Institute Administrator added without an email signs in with a username', async () => {
    const added = await h.call(
      'POST',
      `/org/institutes/${second}/admins`,
      await ownerIn(h.A.institutionId),
      { name: 'Rabia Institute' },
    );
    expect(added.statusCode, added.body).toBe(201);
    const r = added.json() as { email: string | null; username: string; tempPassword: string };
    expect(r).toMatchObject({ email: null, username: 'rabia.institute' });
    const slug = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, async (tx) => {
      const q = await tx.execute<{ slug: string }>(
        sql`select slug from institutions where id = ${second}`,
      );
      return q.rows[0]?.slug ?? '';
    });
    const signIn = await h.login({ school: slug, username: r.username, password: r.tempPassword });
    expect(signIn.cookie).toContain('edura_session=');
  });

  it('plan limits and the bill count every institute', async () => {
    const before = (
      await h.ok<{ usage: { teachers: number } }>(
        h.call('GET', '/billing', await ownerIn(h.A.institutionId)),
      )
    ).usage.teachers;
    const there = await ownerIn(second);
    await h.teacher(there);
    const after = (
      await h.ok<{ usage: { teachers: number } }>(
        h.call('GET', '/billing', await ownerIn(h.A.institutionId)),
      )
    ).usage.teachers;
    expect(after).toBe(before + 1);
  });

  it('a downgrade is refused while the organization has two institutes', async () => {
    const r = await h.call('POST', '/billing/plan', await ownerIn(h.A.institutionId), {
      planKey: 'standard',
      students: 1,
      teachers: 1,
    });
    expect(r.statusCode).toBe(409);
    expect(code(r)).toBe('PLAN_INSTITUTE_LIMIT');
  });

  it('Super Admins are added and removed in every institute, never down to none', async () => {
    const t = await h.teacher(await ownerIn(h.A.institutionId));
    await h.ok(
      h.call('POST', '/org/super-admins', await ownerIn(h.A.institutionId), { userId: t.userId }),
      204,
    );
    const signInT = async () =>
      (await h.login({ email: t.email, password: 'a brand new password' })).cookie;
    const m = await me(await switchTo(await signInT(), second));
    expect(m.organization?.superAdmin).toBe(true);
    expect(m.permissions).toContain('billing:manage');

    await h.ok(
      h.call('DELETE', `/org/super-admins/${t.userId}`, await ownerIn(h.A.institutionId)),
      204,
    );
    const back = await switchTo(await signInT(), h.A.institutionId);
    expect((await me(back)).organization?.superAdmin).toBe(false);
    expect((await h.call('GET', '/org', back)).statusCode).toBe(403);

    const last = await h.call(
      'DELETE',
      `/org/super-admins/${h.A.ownerUserId}`,
      await ownerIn(h.A.institutionId),
    );
    expect(last.statusCode).toBe(409);
    expect(code(last)).toBe('ORG_LAST_SUPER_ADMIN');
  });

  it('renames the organization', async () => {
    await h.ok(
      h.call('PATCH', '/org', await ownerIn(h.A.institutionId), { name: 'Alpha Education Group' }),
      204,
    );
    expect((await me(await ownerIn(h.A.institutionId))).organization?.name).toBe(
      'Alpha Education Group',
    );
  });
});
