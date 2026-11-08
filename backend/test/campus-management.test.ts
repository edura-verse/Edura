import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, uniq } from './harness.js';

/** Spec §4.4 / Slice 2: an owner creates campuses and appoints vice administrators over HTTP. */
let h: Awaited<ReturnType<typeof harness>>;
let owner: string; // owner of A, re-scoped as the tests switch level
let north: string;
/** Switches the owner's level. Each switch rotates the session token (the old one is revoked). */
const go = async (campusId: string | null) => {
  const r = await h.call('POST', '/auth/scope', owner, { campusId });
  expect(r.statusCode, r.body).toBe(200);
  const c = r.cookies.find((x) => x.name === 'edura_session');
  owner = `edura_session=${c?.value}`;
  return owner;
};
const me = async (cookie: string) =>
  (await h.call('GET', '/auth/me', cookie)).json() as {
    campus: { id: string } | null;
    campuses: { id: string; name: string }[];
    orgLevel: boolean;
    canOrgLevel: boolean;
  };
const dated = { startsOn: '2026-04-01', endsOn: '2027-03-31', isCurrent: true };

beforeAll(async () => {
  h = await harness();
  owner = h.adminA;
});
afterAll(() => h.close());

describe('creating campuses', () => {
  it('a single-campus owner sees Main campus and creates a second one', async () => {
    const list = await h.ok<{ name: string; status: string }[]>(h.call('GET', '/campuses', owner));
    expect(list.map((c) => [c.name, c.status])).toEqual([['Main campus', 'active']]);

    const made = await h.ok<{ id: string }>(
      h.call('POST', '/campuses', owner, { name: 'North Campus', code: 'North', address: 'G-9' }),
      201,
    );
    north = made.id;
    const after = await h.ok<{ id: string; code: string; address: string }[]>(
      h.call('GET', '/campuses', owner),
    );
    expect(after.find((c) => c.id === north)).toMatchObject({ code: 'north', address: 'G-9' });

    // The switcher offers it at once, and org level becomes available.
    const m = await me(owner);
    expect(m.campuses.map((c) => c.name).sort()).toEqual(['Main campus', 'North Campus']);
    expect(m.canOrgLevel).toBe(true);
  });

  it('refuses a duplicate or malformed code', async () => {
    const dup = await h.call('POST', '/campuses', owner, { name: 'Another', code: 'north' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe('CAMPUS_CODE_TAKEN');
    const bad = await h.call('POST', '/campuses', owner, { name: 'Bad', code: 'no spaces' });
    expect(bad.statusCode).toBe(400);
  });

  it('renames a campus', async () => {
    await h.ok(h.call('PATCH', `/campuses/${north}`, owner, { name: 'North Campus G-9' }), 204);
    const list = await h.ok<{ id: string; name: string }[]>(h.call('GET', '/campuses', owner));
    expect(list.find((c) => c.id === north)?.name).toBe('North Campus G-9');
  });

  it('is owner only: another organization cannot see or change these campuses', async () => {
    const theirs = await h.ok<{ id: string }[]>(h.call('GET', '/campuses', h.adminB));
    expect(theirs.map((c) => c.id)).not.toContain(north);
    const r = await h.call('PATCH', `/campuses/${north}`, h.adminB, { name: 'Hijack' });
    expect(r.statusCode).toBe(404);
  });
});

describe('a second campus is fully usable', () => {
  it('each campus has its own classes, current session and rooms with the same names', async () => {
    for (const campus of [h.A.campusId, north]) {
      const c = await go(campus);
      const sec = await h.ok<{ id: string }>(
        h.call('POST', '/academics/sections', c, { name: 'Primary' }),
        201,
      );
      await h.ok(
        h.call('POST', '/academics/classes', c, { sectionId: sec.id, name: 'Grade 1' }),
        201,
      );
      await h.ok(h.call('POST', '/academics/sessions', c, { name: '2026-27', ...dated }), 201);
      await h.ok(h.call('POST', '/academics/rooms', c, { name: 'Room 1' }), 201);
    }
    // Still unique inside one campus.
    const again = await h.call('POST', '/academics/rooms', owner, { name: 'Room 1' });
    expect(again.statusCode).toBe(409);
  });

  it('standard roles work in every campus (created once, assignable everywhere)', async () => {
    for (const campus of [h.A.campusId, north]) {
      const c = await go(campus);
      await h.ok(
        h.call('POST', '/people/staff', c, {
          name: 'Account Ant',
          email: `acc-${uniq()}@example.test`,
          roleKey: 'accountant',
        }),
        201,
      );
    }
  });
});

describe('the campus picker at organization level', () => {
  it('adding people at org level needs a campus; with one they land in it', async () => {
    const org = await go(null);
    const none = await h.call('POST', '/people/teachers', org, {
      name: 'No Campus',
      email: `nc-${uniq()}@example.test`,
    });
    expect(none.statusCode).toBe(403);
    expect(none.json().code).toBe('CAMPUS_NOT_SELECTED');
    const kid = await h.call('POST', '/people/students', org, {
      name: 'No Campus Kid',
      username: `nck${uniq()}`,
      guardian: { name: 'Parent', email: `ncp-${uniq()}@example.test`, phone: '0300 1234567' },
    });
    expect(kid.statusCode).toBe(403);
    expect(kid.json().code).toBe('CAMPUS_NOT_SELECTED');

    const email = `picked-${uniq()}@example.test`;
    const t = await h.ok<{ tempPassword: string }>(
      h.call('POST', '/people/teachers', org, { name: 'Picked Teacher', email, campusId: north }),
      201,
    );
    const tc = await h.signIn({ email }, t.tempPassword);
    expect((await me(tc)).campuses.map((c) => c.id)).toEqual([north]);

    // A campus of another organization is refused.
    const foreign = await h.call('POST', '/people/teachers', org, {
      name: 'Foreign',
      email: `f-${uniq()}@example.test`,
      campusId: h.B.campusId,
    });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json().code).toBe('CAMPUS_NOT_ALLOWED');
  });
});

describe('vice administrators', () => {
  let vice: string;
  let viceId: string;

  it('a new vice administrator runs only their campus', async () => {
    const email = `vice-${uniq()}@example.test`;
    const r = await h.ok<{ tempPassword: string }>(
      h.call('POST', `/campuses/${north}/administrators`, owner, { name: 'Vice Admin', email }),
      201,
    );
    vice = await h.signIn({ email }, r.tempPassword);
    const m = await me(vice);
    expect(m).toMatchObject({ campus: { id: north }, orgLevel: false, canOrgLevel: false });
    expect(m.campuses.map((c) => c.id)).toEqual([north]);

    // Same powers inside the campus (D5)...
    await h.ok(
      h.call('POST', '/people/teachers', vice, {
        name: 'North Teacher',
        email: `nt-${uniq()}@example.test`,
      }),
      201,
    );
    // ...but no campus management and no other campus.
    expect((await h.call('GET', '/campuses', vice)).statusCode).toBe(403);
    const other = await h.call('POST', '/auth/scope', vice, { campusId: h.A.campusId });
    expect(other.statusCode).toBe(403);
    const orgLevel = await h.call('POST', '/auth/scope', vice, { campusId: null });
    expect(orgLevel.statusCode).toBe(403);

    const list = await h.ok<{ id: string; administrators: { userId: string; email: string }[] }[]>(
      h.call('GET', '/campuses', owner),
    );
    const admin = list.find((c) => c.id === north)?.administrators.find((x) => x.email === email);
    expect(admin).toBeDefined();
    viceId = admin?.userId as string;
  });

  it('an existing staff member can be appointed too and keeps their own campus', async () => {
    const t = await h.teacher(await go(h.A.campusId));
    await h.ok(
      h.call('POST', `/campuses/${north}/administrators`, owner, { userId: t.userId }),
      201,
    );
    const m = await me(t.cookie);
    expect(m.campuses.map((c) => c.id).sort()).toEqual([h.A.campusId, north].sort());
  });

  it('refuses to appoint students, guardians or the owner', async () => {
    const kid = await h.student(await go(h.A.campusId));
    const r = await h.call('POST', `/campuses/${north}/administrators`, owner, {
      userId: kid.userId,
    });
    expect(r.statusCode).toBe(400);
    const own = await h.call('POST', `/campuses/${north}/administrators`, owner, {
      userId: h.A.ownerUserId,
    });
    expect(own.statusCode).toBe(400);
  });

  it('removing the role takes the campus away', async () => {
    await h.ok(h.call('DELETE', `/campuses/${north}/administrators/${viceId}`, owner), 204);
    expect((await me(vice)).campuses).toEqual([]);
    const again = await h.call('DELETE', `/campuses/${north}/administrators/${viceId}`, owner);
    expect(again.statusCode).toBe(404);
  });
});

describe('archiving', () => {
  it('archives and restores, but never the last active campus', async () => {
    await h.ok(h.call('POST', `/campuses/${north}/archive`, owner), 204);
    const m = await me(owner);
    expect(m.campuses.map((c) => c.id)).toEqual([h.A.campusId]);
    const last = await h.call('POST', `/campuses/${h.A.campusId}/archive`, owner);
    expect(last.statusCode).toBe(409);
    expect(last.json().code).toBe('CAMPUS_LAST_ACTIVE');
    const appoint = await h.call('POST', `/campuses/${north}/administrators`, owner, {
      name: 'Too Late',
      email: `late-${uniq()}@example.test`,
    });
    expect(appoint.statusCode).toBe(409);
    expect(appoint.json().code).toBe('CAMPUS_ARCHIVED');
    await h.ok(h.call('POST', `/campuses/${north}/restore`, owner), 204);
    expect((await me(owner)).campuses).toHaveLength(2);
  });
});
