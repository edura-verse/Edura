import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MANUAL } from '../src/modules/assistant/content/manual.js';
import { users } from '../src/modules/identity/infrastructure/schema.js';
import { ROUTE_TOOLS, type RouteTool } from '../src/modules/mcp/allowlist.js';
import { PortalKeys } from '../src/modules/mcp/portal-keys.js';
import { CODE, POLICIES, protect, render, utcDay } from '../src/modules/mcp/privacy.js';
import { Pseudonyms } from '../src/modules/mcp/pseudonyms.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { RateLimits } from '../src/platform/http/rate-limits.js';
import { PASSWORD, seedTenant } from './fixtures.js';
import { harness } from './harness.js';

/**
 * The owner's rule (2026-11-30): through MCP every person can query only the data and features
 * allotted to them, exactly like their own Edura screens. For every kind of user and EVERY data
 * tool, the MCP answer must equal what that same person's browser session gets from the same route:
 * the same data when allowed, a refusal when not. A tool a person may not use is not even listed.
 */
let h: Awaited<ReturnType<typeof harness>>;
const NEW_PW = 'a brand new password';
const LIMITS = {
  RATE_LIMIT_IP_PER_MINUTE: '1000000',
  RATE_LIMIT_USER_PER_MINUTE: '1000000',
  RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
};

interface Actor {
  name: string;
  cookie: string;
  key: string;
  connectionId: string;
  institutionId: string;
}
const actors: Actor[] = [];
let student: Actor;
let student2UserId: string;
let guardian: Actor;
let teacher: Actor;
let guardianChild: string;

let rid = 0;
async function mcp(a: Actor, method: string, params?: unknown) {
  // The 30-a-minute limit per connection is real; this file makes hundreds of calls on purpose.
  h.app.get(RateLimits).mcp.reset(a.connectionId);
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/mcp',
    headers: { authorization: `Bearer ${a.key}`, 'content-type': 'application/json' },
    payload: { jsonrpc: '2.0', id: ++rid, method, params },
  });
  return res.json();
}
type Result = { content: { text: string }[]; isError?: boolean };
const call = async (a: Actor, name: string, args: Record<string, unknown> = {}) =>
  (await mcp(a, 'tools/call', { name, arguments: args })).result as Result;
const listed = async (a: Actor) =>
  new Set(((await mcp(a, 'tools/list')).result.tools as { name: string }[]).map((t) => t.name));

async function actor(name: string, cookie: string, password: string): Promise<Actor> {
  const r = await h.call('POST', '/ai-connections', cookie, { label: name, password });
  expect(r.statusCode, `${name}: ${r.body}`).toBe(201);
  const { id, token } = r.json() as { id: string; token: string };
  const me = await h.ok<{ institutionId: string }>(h.call('GET', '/auth/me', cookie));
  const a = { name, cookie, key: token, connectionId: id, institutionId: me.institutionId };
  actors.push(a);
  return a;
}

/** Arguments that make every tool runnable: ids that exist nowhere, a fixed month and dates. */
const ANY_ID = '0193a0b0-0000-7000-8000-000000000001';
const VALUES: Record<string, string> = { from: '2026-11-01', to: '2026-11-30', month: '2026-11' };
function argsFor(t: RouteTool) {
  const args: Record<string, string> = {};
  for (const k of Object.keys(t.params ?? {})) args[k] = ANY_ID;
  for (const k of t.required ?? []) args[k] = VALUES[k] ?? ANY_ID;
  let path = t.path;
  for (const [k, v] of Object.entries(args)) path = path.replace(`:${k}`, v);
  const q = new URLSearchParams(
    Object.entries(args).filter(([k]) => (t.required ?? []).includes(k)),
  );
  return { args, url: `/v1${path}${q.size ? `?${q}` : ''}` };
}
/** The answer without the Edura links after it (the JSON itself never holds a raw newline). */
const withoutLink = (s: string) => s.split('\n')[0] ?? '';

/** Every name, email, username, phone and user id of the people in these schools (6+ chars). */
async function personalStrings(institutionIds: string[]) {
  const out = new Set<string>(['0300 1234567', 'Parent Name']);
  for (const inst of institutionIds) {
    const rows = await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx
        .select({ id: users.id, name: users.displayName, email: users.email })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(memberships.institutionId, inst)),
    );
    for (const r of rows)
      for (const v of [r.id, r.name, r.email]) if (v && v.length >= 6) out.add(v);
  }
  return out;
}

beforeAll(async () => {
  h = await harness(LIMITS);
  // School A (Enterprise): owner, a teacher, a teacher given one extra custom role, a student and
  // that student's parent; a second student.
  await actor('owner', h.adminA, PASSWORD);
  const t = await h.teacher(h.adminA);
  teacher = await actor('teacher', t.cookie, NEW_PW);
  const t2 = await h.teacher(h.adminA);
  const role = await h.ok<{ id: string }>(
    h.call('POST', '/roles', h.adminA, { name: 'Fee viewer', permissions: ['finance:read'] }),
    201,
  );
  await h.ok(h.call('POST', `/members/${t2.userId}/roles`, h.adminA, { roleId: role.id }), 204);
  const t2cookie = (await h.login({ email: t2.email, password: NEW_PW })).cookie;
  await actor('teacher + Fee viewer role', t2cookie, NEW_PW);
  const k = await h.student(h.adminA);
  guardianChild = k.username;
  student = await actor(
    'student',
    await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword),
    NEW_PW,
  );
  guardian = await actor(
    'guardian',
    await h.signIn({ email: k.guardianEmail }, k.guardianTemp as string),
    NEW_PW,
  );
  student2UserId = (await h.student(h.adminA)).userId;
  // School C (Basic plan): its owner and a student.
  const basic = await seedTenant(h.db, 'basic', { plan: 'basic' });
  const basicOwner = (await h.login({ email: basic.ownerEmail, password: PASSWORD })).cookie;
  await actor('Basic-plan owner', basicOwner, PASSWORD);
  const bk = await h.student(basicOwner);
  await actor(
    'Basic-plan student',
    await h.signIn({ school: basic.slug, username: bk.username }, bk.tempPassword),
    NEW_PW,
  );
}, 240_000);
afterAll(() => h?.close());

describe('MCP gives each person exactly what their own screens give', () => {
  it('every tool, every kind of user: same data when allowed, refused when not', async () => {
    const matrix: string[] = [];
    const pii = await personalStrings([...new Set(actors.map((a) => a.institutionId))]);
    for (const a of actors) {
      const shown = await listed(a);
      const row: string[] = [];
      for (const t of ROUTE_TOOLS) {
        const { args, url } = argsFor(t);
        const screen = await h.app.inject({ method: 'GET', url, headers: { cookie: a.cookie } });
        const r = await call(a, t.name, args);
        const where = `${a.name} / ${t.name}`;
        const screenOk = screen.statusCode < 400;
        expect(Boolean(r.isError), `${where}: screen ${screen.statusCode} ${screen.body}`).toBe(
          !screenOk,
        );
        if (screenOk) {
          // Same data as the screen, after the tool's privacy policy, with this connection's codes.
          const code = h.app
            .get(Pseudonyms)
            .coder({ connection: a.connectionId, institutionId: a.institutionId, day: utcDay() });
          const expected = render(protect(POLICIES[t.name], screen.json(), code, args));
          expect(withoutLink(r.content[0]?.text ?? ''), where).toBe(withoutLink(expected));
          // Nothing personal reaches the AI app, and every field the route sends has a rule.
          const sent = r.content[0]?.text ?? '';
          for (const p of pii) expect(sent.includes(p), `${where} leaks "${p}"`).toBe(false);
          expect(
            JSON.parse(withoutLink(sent)).withheld,
            `${where}: fields without a rule`,
          ).toBeUndefined();
        } else {
          const code = screen.json().code as string;
          if (code === 'AUTHZ_PERMISSION_DENIED')
            expect(r.content[0]?.text, where).toMatch(/not available for your role/i);
          if (code === 'PLAN_FEATURE_NOT_INCLUDED')
            expect(r.content[0]?.text, where).toMatch(/not on your organization's plan.*upgrade/i);
        }
        if (!shown.has(t.name)) {
          // A hidden tool is one this person's own screens refuse, or one meant for another role
          // (a parent's "my children" for a teacher), which only ever answers about themselves.
          if (!t.roles) expect(screen.statusCode, where).toBe(403);
        }
        row.push(`${t.name}:${!shown.has(t.name) ? 'hidden' : screenOk ? 'yes' : 'refused'}`);
      }
      matrix.push(`${a.name}\n  ${row.join(' ')}`);
    }
    console.log(
      `\nMCP access matrix (yes = answered, refused = listed but refused, hidden = not listed)\n${matrix.join('\n')}\n`,
    );
  }, 240_000);

  it('a student is never offered staff tools and is refused them by name', async () => {
    const shown = await listed(student);
    expect(shown.has('my_quizzes')).toBe(true);
    expect((await listed(teacher)).has('my_quizzes')).toBe(false);
    expect((await listed(guardian)).has('my_children')).toBe(true);
    expect(shown.has('my_children')).toBe(false);
    for (const name of [
      'list_students',
      'list_staff',
      'fee_vouchers',
      'finance_ledger',
      'members',
      'report_card',
      'gradebook',
      'staff_attendance',
    ])
      expect(shown.has(name), name).toBe(false);
    const other = await call(student, 'report_card', { id: ANY_ID, studentUserId: student2UserId });
    expect(other.isError).toBe(true);
    expect(other.content[0]?.text).toMatch(/not available for your role/i);
  });

  it("a parent sees only their own child; a teacher is refused other people's records", async () => {
    const text = (await call(guardian, 'my_children')).content[0]?.text ?? '';
    const kids = JSON.parse(withoutLink(text)).data as { userId: string; name: string }[];
    expect(kids).toHaveLength(1);
    expect(kids[0]?.name).toMatch(CODE);
    expect(text).not.toContain(guardianChild);
    expect((await call(teacher, 'members')).isError).toBe(true);
    expect((await call(teacher, 'finance_overview')).isError).toBe(true);
  });

  it('the guide only offers parts that apply to the person', async () => {
    for (const q of [
      'add a student',
      'fee structure',
      'payroll staff attendance',
      'roles permissions',
      'my results',
    ]) {
      const hits = JSON.parse(
        withoutLink((await call(student, 'search_guide', { query: q })).content[0]?.text ?? ''),
      ).data as { id: string }[];
      for (const { id } of hits) {
        const m = MANUAL.find((x) => x.id === id);
        expect(m?.perm, `${q} -> ${id}`).toBeUndefined();
        expect(['staff', 'guardian'].includes(m?.role ?? ''), `${q} -> ${id}`).toBe(false);
      }
    }
  });

  it('nobody reaches another school, by "school" or otherwise', async () => {
    for (const a of [student, teacher, guardian]) {
      const r = await call(a, 'my_dashboard', { school: h.B.slug });
      expect(r.isError, a.name).toBe(true);
    }
  });

  it("school keys and portal keys never work on each other's endpoint", async () => {
    expect(await new PortalKeys(h.db).resolve(student.key)).toBeNull();
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/mcp',
      headers: { authorization: 'Bearer edura_pmcp_anything', 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 1, method: 'ping' },
    });
    expect(res.statusCode).toBe(401);
  });
});
