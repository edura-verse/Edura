import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashKey, newApiKey } from '../src/modules/integrations/application/api-keys.js';
import { addCampus, addMember, PASSWORD, seedTenant } from './fixtures.js';
import { harness } from './harness.js';

const OLD_SCOPES = ['students', 'staff', 'classes', 'attendance', 'fee_vouchers', 'payments'];
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const get = (url: string, key: string) =>
  h.app.inject({
    method: 'GET',
    url: `/v1/public${url}`,
    headers: { authorization: `Bearer ${key}` },
  });

describe('api keys (pure)', () => {
  it('makes a prefixed key and hashes it', () => {
    const k = newApiKey();
    expect(k.key).toMatch(/^edura_sk_[A-Za-z0-9_-]{40,}$/);
    expect(k.hash).toBe(hashKey(k.key));
    expect(k.prefix).toBe(k.key.slice(0, 12));
  });
});

describe('public API', () => {
  it('creates a key once, reads students with paging, and is isolated per school', async () => {
    const s1 = await h.student(h.adminA);
    await h.student(h.adminA);
    const sB = await h.student(h.adminB);
    const { key, id } = await h.ok<{ key: string; id: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'ERP', scopes: OLD_SCOPES }),
      201,
    );
    const list = await h.ok<{ prefix: string }[]>(h.call('GET', '/integrations/keys', h.adminA));
    expect(JSON.stringify(list)).not.toContain(key);
    expect(list.some((k) => key.startsWith(k.prefix))).toBe(true);
    const p1 = await get('/students?limit=1', key);
    expect(p1.statusCode).toBe(200);
    const b1 = p1.json() as { data: { id: string; name: string }[]; next: string | null };
    expect(b1.data).toHaveLength(1);
    expect(b1.next).toBeTruthy();
    const p2 = (await get(`/students?limit=1&after=${b1.next}`, key)).json() as {
      data: { id: string }[];
    };
    expect(p2.data[0]?.id).not.toBe(b1.data[0]?.id);
    const all = (await get('/students?limit=200', key)).json() as { data: { id: string }[] };
    expect(all.data.map((s) => s.id)).toContain(s1.userId);
    expect(all.data.map((s) => s.id)).not.toContain(sB.userId);
    expect(JSON.stringify(all)).not.toMatch(/password|phone|address|emergency/i);
    // every list answers
    for (const path of ['/staff', '/classes', '/fee-vouchers', '/payments'])
      expect((await get(path, key)).statusCode, path).toBe(200);
    // revoked key stops working
    await h.ok(h.call('POST', `/integrations/keys/${id}/revoke`, h.adminA), 204);
    expect((await get('/students', key)).statusCode).toBe(401);
  }, 90_000);

  it('refuses no key, a bad key and a school not on Enterprise', async () => {
    expect((await h.app.inject({ method: 'GET', url: '/v1/public/students' })).statusCode).toBe(
      401,
    );
    expect((await get('/students', 'edura_sk_nope')).statusCode).toBe(401);
    const basic = await seedTenant(h.db, 'basicapi', { plan: 'basic' });
    const owner = (
      await h.login({ email: basic.ownerEmail, password: 'correct horse battery staple' })
    ).cookie;
    expect(
      (await h.call('POST', '/integrations/keys', owner, { label: 'x', scopes: OLD_SCOPES }))
        .statusCode,
    ).toBe(403);
  }, 60_000);

  it('stops answering when the school leaves Enterprise', async () => {
    const t = await seedTenant(h.db, 'downgrade');
    const owner = (await h.login({ email: t.ownerEmail, password: 'correct horse battery staple' }))
      .cookie;
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/integrations/keys', owner, { label: 'ERP', scopes: OLD_SCOPES }),
      201,
    );
    expect((await get('/students', key)).statusCode).toBe(200);
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(
        sql`update subscriptions set plan_id = (select id from plans where key = 'basic') where institution_id = ${t.institutionId}`,
      ),
    );
    const r = await get('/students', key);
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('PLAN_FEATURE_NOT_INCLUDED');
  }, 60_000);

  it('switches a key off when its creator may no longer manage integrations', async () => {
    const t = await seedTenant(h.db, 'creatorgone');
    const owner = (await h.login({ email: t.ownerEmail, password: 'correct horse battery staple' }))
      .cookie;
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/integrations/keys', owner, { label: 'ERP', scopes: OLD_SCOPES }),
      201,
    );
    const [k] = await h.ok<{ createdBy: string }[]>(h.call('GET', '/integrations/keys', owner));
    expect(k?.createdBy).toBe('creatorgone owner');
    expect((await get('/students', key)).statusCode).toBe(200);
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(
        sql`delete from role_permissions where institution_id = ${t.institutionId} and permission_key = 'integrations:manage'`,
      ),
    );
    expect((await get('/students', key)).statusCode).toBe(401);
  }, 60_000);

  it('needs an organization-wide role: a campus-scoped grant cannot make or keep a key', async () => {
    const t = await seedTenant(h.db, 'scoped');
    const south = await addCampus(h.db, t, 'South Campus');
    const m = await addMember(h.db, t, 'integrator', ['integrations:manage']);
    const cookie = async () => (await h.login({ email: m.email, password: PASSWORD })).cookie;
    // Organization-wide: the key works.
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/integrations/keys', await cookie(), { label: 'ERP', scopes: OLD_SCOPES }),
      201,
    );
    expect((await get('/students', key)).statusCode).toBe(200);
    // The same grant narrowed to one campus.
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(
        sql`update membership_roles set campus_id = ${south}::uuid where membership_id = ${m.membershipId}::uuid`,
      ),
    );
    const scoped = await cookie();
    const made = await h.call('POST', '/integrations/keys', scoped, {
      label: 'again',
      scopes: OLD_SCOPES,
    });
    expect(made.statusCode).toBe(403);
    expect(made.json().code).toBe('AUTHZ_PERMISSION_DENIED');
    const hook = await h.call('POST', '/integrations/webhooks', scoped, {
      url: 'https://93.184.216.50/x',
      events: ['student.created'],
    });
    expect(hook.json().code).toBe('AUTHZ_PERMISSION_DENIED');
    expect((await get('/students', key)).statusCode).toBe(401);
  }, 60_000);

  it('validates the attendance date', async () => {
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'att', scopes: OLD_SCOPES }),
      201,
    );
    expect((await get('/attendance', key)).statusCode).toBe(400);
    expect((await get('/attendance?date=2026-12-01', key)).statusCode).toBe(200);
  }, 60_000);

  it('allows at most 10 active keys', async () => {
    const t = await seedTenant(h.db, 'manykeys');
    const owner = (await h.login({ email: t.ownerEmail, password: 'correct horse battery staple' }))
      .cookie;
    for (let i = 0; i < 10; i++)
      await h.ok(
        h.call('POST', '/integrations/keys', owner, { label: `k${i}`, scopes: OLD_SCOPES }),
        201,
      );
    const r = await h.call('POST', '/integrations/keys', owner, {
      label: 'one too many',
      scopes: OLD_SCOPES,
    });
    expect(r.json().code).toBe('INTEGRATION_LIMIT');
  }, 60_000);
});
