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
});
