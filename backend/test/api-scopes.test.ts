import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { harness } from './harness.js';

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

describe('api key scopes', () => {
  it('a key made before scopes keeps the six old lists and not exams', async () => {
    const { key, id } = await h.ok<{ key: string; id: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'Old ERP', scopes: ['students'] }),
      201,
    );
    // Simulate a pre-migration key: what 0054 gives existing rows.
    // api_keys forces row-level security: write it inside the school's tenant.
    await h.db.withTenant({ tenantId: h.A.institutionId, campus: ALL_CAMPUSES }, (tx) =>
      tx.execute(
        sql`update api_keys set scopes = '{students,staff,classes,attendance,fee_vouchers,payments}' where id = ${id}`,
      ),
    );
    for (const p of [
      '/students',
      '/staff',
      '/classes',
      '/attendance?date=2026-12-01',
      '/fee-vouchers',
      '/payments',
    ])
      expect((await get(p, key)).statusCode, p).toBe(200);
    expect((await get('/exams', key)).statusCode).toBe(403);
  }, 60_000);
  it('reads only the lists a key was given', async () => {
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/integrations/keys', h.adminA, {
        label: 'Fees only',
        scopes: ['fee_vouchers', 'payments'],
      }),
      201,
    );
    expect((await get('/fee-vouchers', key)).statusCode).toBe(200);
    expect((await get('/payments', key)).statusCode).toBe(200);
    const no = await get('/students', key);
    expect(no.statusCode).toBe(403);
    expect(no.json()).toMatchObject({ code: 'AUTHZ_PERMISSION_DENIED' });
    const list = await h.ok<{ label: string; scopes: string[] }[]>(
      h.call('GET', '/integrations/keys', h.adminA),
    );
    expect(list.find((k) => k.label === 'Fees only')?.scopes).toEqual(['fee_vouchers', 'payments']);
  }, 60_000);

  it('refuses empty, unknown and repeated scopes', async () => {
    for (const scopes of [[], ['grades'], ['students', 'students'], undefined])
      expect(
        (await h.call('POST', '/integrations/keys', h.adminA, { label: 'x', scopes })).statusCode,
        JSON.stringify(scopes),
      ).toBe(400);
  }, 60_000);

  it('counts calls per endpoint and day, exactly, and never refused ones', async () => {
    const { key, id } = await h.ok<{ key: string; id: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'Counter', scopes: ['classes'] }),
      201,
    );
    await Promise.all(Array.from({ length: 12 }, () => get('/classes', key)));
    expect((await get('/students', key)).statusCode).toBe(403); // no scope: not counted
    const usage = await h.ok<{ endpoint: string; calls: number }[]>(
      h.call('GET', `/integrations/keys/${id}/usage`, h.adminA),
    );
    expect(usage).toEqual([expect.objectContaining({ endpoint: 'classes', calls: 12 })]);
    // another school's admin cannot read it
    expect((await h.call('GET', `/integrations/keys/${id}/usage`, h.adminB)).statusCode).toBe(404);
  }, 60_000);
});
