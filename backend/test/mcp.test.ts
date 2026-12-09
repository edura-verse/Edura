import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { McpGate } from '../src/modules/mcp/mcp-gate.js';
import { CODE } from '../src/modules/mcp/privacy.js';
import { auditLog } from '../src/platform/audit/schema.js';
import { roles } from '../src/platform/authz/schema.js';
import { PASSWORD, seedTenant } from './fixtures.js';
import { harness } from './harness.js';

// Edura MCP end to end (spec 2026-11-30): what each person can ask through an AI app key.
let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000', RATE_LIMIT_USER_PER_MINUTE: '1000000' });
}, 120_000);
afterAll(() => h?.close());

const NEW_PW = 'a brand new password';
let rid = 0;
async function mcp(token: string, method: string, params?: unknown) {
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/mcp',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    payload: { jsonrpc: '2.0', id: ++rid, method, params },
  });
  return { status: res.statusCode, body: res.body ? res.json() : null };
}
const key = async (cookie: string, password = NEW_PW) =>
  (
    await h.ok<{ token: string }>(
      h.call('POST', '/ai-connections', cookie, { label: 't', password }),
      201,
    )
  ).token;
/** One owner key for the whole file: a person may hold only 5. */
let ownerToken: string | undefined;
const ownerKey = async () => {
  ownerToken ??= await key(h.adminA, PASSWORD);
  return ownerToken;
};
type Result = { content: { text: string }[]; isError?: boolean };
const call = async (token: string, name: string, args: Record<string, unknown> = {}) =>
  (await mcp(token, 'tools/call', { name, arguments: args })).body.result as Result;
const names = async (token: string) =>
  ((await mcp(token, 'tools/list')).body.result.tools as { name: string }[]).map((t) => t.name);
/** The data part of an answer (the JSON is one line; Edura links follow it). */
const json = (r: Result) => JSON.parse(r.content[0]?.text.split('\n')[0] ?? 'null').data;
async function studentCookie() {
  const k = await h.student(h.adminA);
  return h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
}
/** The owner role requires MFA in the product; fixtures relax it the same way (see fixtures.ts). */
const relaxMfa = (institutionId: string) =>
  h.db.withPlatform({ actor: 'test', action: 'test.relax_mfa', reason: 'fixture' }, (tx) =>
    tx
      .update(roles)
      .set({ requiresMfa: false })
      .where(and(eq(roles.institutionId, institutionId), eq(roles.key, 'owner'))),
  );

describe('Edura MCP', () => {
  it('refuses no key, a browser session and an unknown key', async () => {
    expect((await mcp('', 'ping')).status).toBe(401);
    expect((await mcp(h.adminA.split('=')[1] as string, 'ping')).status).toBe(401);
    expect((await mcp('edura_mcp_nope', 'ping')).status).toBe(401);
    const get = await h.app.inject({ method: 'GET', url: '/v1/mcp' });
    expect(get.statusCode).toBe(405);
  });

  it('initialize, list and call as the owner', async () => {
    const t = await ownerKey();
    const init = await mcp(t, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
    });
    expect(init.body.result.capabilities).toEqual({ tools: {} });
    expect(await names(t)).toEqual(
      expect.arrayContaining(['whoami', 'list_students', 'my_dashboard', 'campuses']),
    );
    const r = await call(t, 'list_students');
    expect(r.isError).toBeUndefined();
    expect(typeof json(r).total).toBe('number');
  });

  it('a student sees own tools only and is refused staff data by name', async () => {
    const t = await key(await studentCookie());
    const n = await names(t);
    expect(n).toContain('my_results');
    expect(n).not.toContain('list_students');
    const r = await call(t, 'list_students');
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toMatch(/not available for your role/i);
    expect((await call(t, 'my_results')).isError).toBeUndefined();
  });

  it('whoami says role, school and plan; the guide is filtered by role', async () => {
    const t = await key(await studentCookie());
    const me = json(await call(t, 'whoami'));
    expect(me).toMatchObject({
      roles: ['student'],
      school: { code: h.A.slug },
      plan: 'Enterprise',
    });
    const ownerT = await ownerKey();
    const q = { query: 'add a new student' };
    const mine = json(await call(t, 'search_guide', q)) as { id: string }[];
    const owners = json(await call(ownerT, 'search_guide', q)) as { id: string }[];
    const adminOnly = owners.find((x) => !mine.some((y) => y.id === x.id));
    expect(adminOnly).toBeDefined();
    expect((await call(t, 'read_guide', { id: adminOnly?.id })).isError).toBe(true);
    expect((await call(ownerT, 'read_guide', { id: adminOnly?.id })).isError).toBeUndefined();
  });

  it('a Basic-plan school gets the upgrade answer', async () => {
    const basic = await seedTenant(h.db, 'basic', { plan: 'basic' });
    const { cookie } = await h.login({ email: basic.ownerEmail, password: PASSWORD });
    const t = await key(cookie, PASSWORD);
    expect(await names(t)).toContain('library_loans');
    const r = await call(t, 'library_loans');
    expect(r.isError).toBe(true);
    expect(r.content[0]?.text).toMatch(
      /Library is not on your school's plan; it comes with the Standard plan\. Ask your school administrator to upgrade/,
    );
    const me = json(await call(t, 'whoami'));
    expect(me.featuresNotIncluded).toEqual(
      expect.arrayContaining([{ feature: 'Library', comesWith: 'Standard' }]),
    );
  });

  it('checks arguments before asking Edura', async () => {
    const t = await ownerKey();
    expect((await call(t, 'class_detail', { id: '../auth/account' })).content[0]?.text).toMatch(
      /invalid "id"/,
    );
    expect((await call(t, 'gradebook')).content[0]?.text).toMatch(/Missing "classId"/);
    expect((await mcp(t, 'tools/call', { name: 'no_such_tool' })).body.error.code).toBe(-32602);
    const nul = await call(t, 'campuses', { school: 'a\u0000b' });
    expect(nul.content[0]?.text).toMatch(/Invalid "school"/);
    // Opening a conversation marks it read (a write), so that tool is not offered.
    expect(await names(t)).not.toContain('message_thread');
  });

  it('an organization owner reaches each own institute, never a foreign one', async () => {
    const add = await h.ok<{ institutionId: string }>(
      h.call('POST', '/org/institutes', h.adminA, {
        name: 'Second College',
        code: 'mcp-second',
        type: 'college',
      }),
      201,
    );
    await relaxMfa(add.institutionId);
    const t = await ownerKey();
    const schools = json(await call(t, 'list_my_schools')) as { code: string }[];
    expect(schools.map((s) => s.code)).toEqual(expect.arrayContaining([h.A.slug, 'mcp-second']));
    const there = await call(t, 'campuses', { school: 'mcp-second' });
    expect(there.isError, there.content[0]?.text).toBeUndefined();
    expect(json(await call(t, 'whoami', { school: 'mcp-second' })).school.code).toBe('mcp-second');
    const logged = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx
        .select()
        .from(auditLog)
        .where(
          and(
            eq(auditLog.institutionId, add.institutionId),
            eq(auditLog.action, 'mcp.tool_called'),
          ),
        ),
    );
    expect(logged.length).toBeGreaterThan(0);
    const foreign = await call(t, 'campuses', { school: h.B.slug });
    expect(foreign.isError).toBe(true);
    expect(foreign.content[0]?.text).toMatch(/not a member of that institute/);
  });

  it('cannot write, even if a write were replayed with the gate secret', async () => {
    const t = await ownerKey();
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/people/students',
      headers: {
        cookie: `edura_session=${t}`,
        [McpGate.HEADER]: h.app.get(McpGate).secret,
        'content-type': 'application/json',
      },
      payload: { name: 'X', username: `x-${rid}` },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe('AUTHZ_PERMISSION_DENIED');
  });

  it('sign out everywhere, password change and removal kill keys', async () => {
    const k = await h.student(h.adminA);
    const cookie = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    const t1 = await key(cookie);
    expect((await mcp(t1, 'ping')).status).toBe(200);
    expect((await h.call('POST', '/auth/logout-all', cookie)).statusCode).toBeLessThan(300);
    expect((await mcp(t1, 'ping')).status).toBe(401);

    const fresh = (await h.login({ school: h.A.slug, username: k.username, password: NEW_PW }))
      .cookie;
    const t2 = await key(fresh);
    const changed = await h.call('POST', '/auth/change-password', fresh, {
      currentPassword: NEW_PW,
      newPassword: 'another new password 2',
    });
    expect(changed.statusCode).toBeLessThan(300);
    expect((await mcp(t2, 'ping')).status).toBe(401);

    const after = `edura_session=${changed.cookies.find((c) => c.name === 'edura_session')?.value}`;
    const t3 = await key(after, 'another new password 2');
    const [c] = await h.ok<{ id: string }[]>(h.call('GET', '/ai-connections', after));
    await h.ok(h.call('DELETE', `/ai-connections/${c?.id}`, after), 204);
    expect((await mcp(t3, 'ping')).status).toBe(401);
  });

  it('writes one audit row per tool call, without data', async () => {
    const t = await ownerKey();
    await call(t, 'campuses');
    const rows = await h.db.withPlatform(
      { actor: 't', action: 't', reason: 't' },
      (tx) =>
        tx
          .select()
          .from(auditLog)
          .where(
            and(
              eq(auditLog.institutionId, h.A.institutionId),
              eq(auditLog.action, 'mcp.tool_called'),
            ),
          )
          .orderBy(auditLog.at, auditLog.id), // newest last; without it the row order is whatever the heap gives
    );
    const last = rows.at(-1);
    expect(last?.meta).toMatchObject({ tool: 'campuses', ok: true });
    expect(JSON.stringify(last?.meta)).not.toContain('Main');
  });

  it('a student list sends counts, never the students', async () => {
    const t = await ownerKey();
    const k = await h.student(h.adminA);
    const r = await call(t, 'list_students');
    const text = r.content[0]?.text ?? '';
    expect(JSON.parse(text.split('\n')[0] as string).privacy).toBe('panel');
    expect(json(r).total).toBeGreaterThan(0);
    for (const p of [k.username, k.userId, `Kid ${k.username}`, '0300 1234567', 'Parent Name'])
      expect(text).not.toContain(p);
  });

  it('whoami no longer names the person', async () => {
    const r = await call(await ownerKey(), 'whoami');
    expect(json(r)).not.toHaveProperty('name');
    expect(r.content[0]?.text).not.toContain('alpha owner');
    expect(r.content[0]?.text).not.toContain('reveal'); // no codes, no reveal link
  });

  it('codes: stable, usable as arguments, revealed only to the connection owner in Edura', async () => {
    const cookie = await studentCookie();
    const t = await key(cookie);
    const me = json(await call(t, 'my_learning')) as { student: { id: string; name: string } };
    const mine = me.student.id;
    expect(mine).toMatch(CODE);
    expect(me.student.name).toBe(mine);
    // Same code in a second answer from this connection.
    expect((json(await call(t, 'my_learning')) as typeof me).student.id).toBe(mine);
    const answer = (await call(t, 'my_learning')).content[0]?.text ?? '';
    const link = /reveal\?c=([0-9a-f-]+)&d=(\d{4}-\d{2}-\d{2})&codes=([A-Z0-9,-]+)/.exec(answer);
    expect(link?.[3]).toContain(mine);
    // In Edura, signed in, the owner of the connection sees the name.
    const names = await h.ok<{ code: string; name: string | null }[]>(
      h.call(
        'GET',
        `/ai-connections/${link?.[1]}/reveal?day=${link?.[2]}&codes=${mine},P-0000000000`,
        cookie,
      ),
    );
    expect(names).toEqual([
      { code: mine, name: expect.stringMatching(/^Kid kid\./) },
      { code: 'P-0000000000', name: null },
    ]);
    // Somebody else cannot use that connection to reveal anything.
    const other = await h.call(
      'GET',
      `/ai-connections/${link?.[1]}/reveal?day=${link?.[2]}&codes=${mine}`,
      h.adminA,
    );
    expect(other.statusCode).toBe(404);
    // A code from an answer works as an argument (Edura turns it back into the id).
    const owner = await ownerKey();
    const ok = await call(owner, 'library_loans', { borrowerUserId: 'P-0000000000' });
    expect(ok.content[0]?.text).toMatch(/Unknown person code/);
  });
});
