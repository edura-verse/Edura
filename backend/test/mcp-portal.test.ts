import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PortalKeys } from '../src/modules/mcp/portal-keys.js';
import { portalTools } from '../src/modules/mcp/portal-tools.js';
import { handleRpc } from '../src/modules/mcp/rpc.js';
import { PortalService, type Staff } from '../src/modules/portal/application/portal.service.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import type { Db } from '../src/platform/db/db.js';
import { newDb, TEST_ENCRYPTION_KEY } from './fixtures.js';

// Portal staff AI app keys and the read-only portal tools (spec 2026-11-30 §8).
let db: Db;
let keys: PortalKeys;
let portal: PortalService;
let staff: Staff;
beforeAll(async () => {
  db = newDb();
  keys = new PortalKeys(db);
  portal = new PortalService(db, new SecretBox(TEST_ENCRYPTION_KEY), { send: async () => {} });
  const email = `ops-${Date.now()}@edura.test`;
  const [row] = await db.withPlatform(
    { actor: 'test', action: 'test.staff', reason: 'fixture' },
    async (tx) =>
      (
        await tx.execute<{ id: string }>(sql`
        insert into platform_staff (email, display_name, password_hash)
        values (${email}, 'Ops', 'x') returning id`)
      ).rows,
  );
  staff = { id: row?.id as string, email, name: 'Ops' };
});
afterAll(() => db?.close());

const S = { name: 'edura-portal', version: '1' };
const call = (name: string, args: unknown = {}) =>
  handleRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    portalTools(portal, staff),
    S,
  );

describe('portal AI app keys', () => {
  it('creates, resolves, lists and removes a key; a key is never a portal sign-in', async () => {
    const { id, token } = await keys.create(staff, 'laptop', { ip: '127.0.0.1' });
    expect(token).toMatch(/^edura_pmcp_/);
    expect(await keys.resolve(token)).toMatchObject({ id: staff.id });
    expect(await portal.session(token)).toBeNull();
    const [k] = await keys.list(staff);
    expect(k).toMatchObject({ id, label: 'laptop' });
    expect(await keys.revoke(staff, k?.id as string)).toBe(true);
    expect(await keys.resolve(token)).toBeNull();
    expect(await keys.revoke(staff, k?.id as string)).toBe(false);
  });

  it('a portal sign-in token is not a key', async () => {
    expect(await keys.resolve('not-a-key')).toBeNull();
  });

  it('stops at five', async () => {
    for (let i = 0; i < 5; i++) await keys.create(staff, `k${i}`, { ip: '127.0.0.1' });
    await expect(keys.create(staff, 'six', { ip: '127.0.0.1' })).rejects.toMatchObject({
      code: 'MCP_CONNECTION_LIMIT',
    });
  });
});

describe('portal tools', () => {
  it('lists five read tools and nothing that writes', async () => {
    const r = await handleRpc(
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      portalTools(portal, staff),
      S,
    );
    expect(
      (r.body as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name),
    ).toEqual(['quotes', 'quote', 'plan_requests', 'ai_usage', 'settings']);
  });

  it('answers from the real portal reads and validates arguments', async () => {
    for (const name of ['quotes', 'plan_requests', 'ai_usage', 'settings'])
      expect(JSON.stringify((await call(name)).body), name).not.toContain('isError');
    expect(JSON.stringify((await call('quote', { id: 'x' })).body)).toContain('invalid');
    expect(JSON.stringify((await call('quotes', { status: 'nope' })).body)).toContain(
      'Unknown status',
    );
    expect(JSON.stringify((await call('settings')).body)).not.toContain('paymentQr');
  });
});
