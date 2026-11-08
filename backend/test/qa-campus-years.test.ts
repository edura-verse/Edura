import 'reflect-metadata';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { harness, uniq } from './harness.js';

/**
 * QA: academic years across campuses. Each campus runs its own sections, classes and years; a vice
 * administrator sees only their campus; organization level sees everything but creates nothing
 * without choosing a campus; copying and promoting never cross a campus.
 */
let h: Awaited<ReturnType<typeof harness>>;
let owner: string;
let main: string;
let north: string;
let vice: string;

const ids = {} as Record<string, string>;
const go = async (campusId: string | null) => {
  const r = await h.call('POST', '/auth/scope', owner, { campusId });
  expect(r.statusCode, r.body).toBe(200);
  const c = r.cookies.find((x) => x.name === 'edura_session');
  owner = `edura_session=${c?.value}`;
  return owner;
};
const post = (url: string, body: unknown, cookie = owner) => h.call('POST', url, cookie, body);
const get = <T>(url: string, cookie = owner) => h.ok<T>(h.call('GET', url, cookie));
const names = async (cookie: string, year?: string) =>
  (await get<{ name: string }[]>(`/academics/classes${year ? `?sessionId=${year}` : ''}`, cookie))
    .map((c) => c.name)
    .sort();
const activate = (membershipId: string) =>
  h.db.withPlatform({ actor: 'qa', action: 'qa.activate', reason: 'fixture' }, (tx) =>
    tx.update(memberships).set({ status: 'active' }).where(eq(memberships.id, membershipId)),
  );

beforeAll(async () => {
  h = await harness();
  owner = h.adminA;
  main = h.A.campusId;
  north = (
    await h.ok<{ id: string }>(post('/campuses', { name: 'North', code: `n${uniq()}` }), 201)
  ).id;
  const email = `vice-${uniq()}@example.test`;
  const r = await h.ok<{ tempPassword: string }>(
    post(`/campuses/${north}/administrators`, { name: 'North Vice', email }),
    201,
  );
  vice = await h.signIn({ email }, r.tempPassword);
});
afterAll(() => h.close());

describe('each campus runs its own years, sections and classes', () => {
  it('Main and North each open a year and build classes; neither sees the other', async () => {
    await go(main);
    ids.mainYear = (
      await h.ok<{ id: string }>(
        post('/academics/sessions', {
          name: '2026-27',
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
          isCurrent: true,
        }),
        201,
      )
    ).id;
    const mSec = (await h.ok<{ id: string }>(post('/academics/sections', { name: 'Primary' }), 201))
      .id;
    await h.ok(post('/academics/classes', { sectionId: mSec, name: 'Main-1' }), 201);
    await h.ok(post('/academics/classes', { sectionId: mSec, name: 'Main-2' }), 201);

    // North's vice administrator builds the same names without clashing with Main.
    ids.northYear = (
      await h.ok<{ id: string }>(
        post(
          '/academics/sessions',
          { name: '2026-27', startsOn: '2026-04-01', endsOn: '2027-03-31', isCurrent: true },
          vice,
        ),
        201,
      )
    ).id;
    const nSec = (
      await h.ok<{ id: string }>(post('/academics/sections', { name: 'Primary' }, vice), 201)
    ).id;
    await h.ok(post('/academics/classes', { sectionId: nSec, name: 'North-1' }, vice), 201);
    await h.ok(post('/academics/classes', { sectionId: nSec, name: 'Main-1' }, vice), 201); // same name, other campus

    expect(await names(vice)).toEqual(['Main-1', 'North-1']);
    expect(await names(owner)).toEqual(['Main-1', 'Main-2']);
    // The vice administrator cannot even address Main's year.
    expect(
      (await h.call('GET', `/academics/classes?sessionId=${ids.mainYear}`, vice)).statusCode,
    ).toBe(404);
    expect(
      (
        await post(
          `/academics/sessions/${ids.mainYear}/copy-structure`,
          { fromSessionId: ids.northYear },
          vice,
        )
      ).statusCode,
    ).toBe(404);
  });

  it('organization level sees every campus but creates nothing without choosing one', async () => {
    await go(null);
    const all = await get<{ name: string }[]>('/academics/classes');
    expect(all.map((c) => c.name).sort()).toEqual(['Main-1', 'Main-1', 'Main-2', 'North-1']);
    const res = await post('/academics/sections', { name: 'Orgwide' });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    expect(res.json().code).toBe('CAMPUS_NOT_SELECTED');
  });
});

describe('copying and promoting stay inside a campus', () => {
  it('a vice administrator copies North’s structure into North’s next year', async () => {
    ids.northNext = (
      await h.ok<{ id: string }>(
        post(
          '/academics/sessions',
          { name: '2027-28', startsOn: '2027-04-01', endsOn: '2028-03-31' },
          vice,
        ),
        201,
      )
    ).id;
    const r = await h.ok<{ sections: number; classes: number }>(
      post(
        `/academics/sessions/${ids.northNext}/copy-structure`,
        { fromSessionId: ids.northYear },
        vice,
      ),
    );
    expect(r).toMatchObject({ sections: 1, classes: 2 });
    expect(await names(vice, ids.northNext)).toEqual(['Main-1', 'North-1']);
  });

  it('copying at organization level into one campus’s year copies only that campus’s classes', async () => {
    await go(null);
    const r = await h.ok<{ classes: number }>(
      post(`/academics/sessions/${ids.northNext}/copy-structure`, { fromSessionId: ids.northYear }),
    );
    expect(r.classes).toBe(0); // already copied: idempotent
    // Main's own next year, copied at organization level from Main's year, must not pull in North.
    await go(main);
    ids.mainNext = (
      await h.ok<{ id: string }>(
        post('/academics/sessions', {
          name: '2027-28',
          startsOn: '2027-04-01',
          endsOn: '2028-03-31',
        }),
        201,
      )
    ).id;
    await go(null);
    const c = await h.ok<{ classes: number }>(
      post(`/academics/sessions/${ids.mainNext}/copy-structure`, { fromSessionId: ids.mainYear }),
    );
    expect(c.classes).toBe(2);
    await go(main);
    expect(await names(owner, ids.mainNext)).toEqual(['Main-1', 'Main-2']);
    // North's next year is untouched by it.
    expect(await names(vice, ids.northNext)).toEqual(['Main-1', 'North-1']);
  });

  it('a student is placed only in their own campus’s classes', async () => {
    const mainClass = (await get<{ id: string; name: string }[]>('/academics/classes')).find(
      (c) => c.name === 'Main-2',
    )?.id;
    const northClass = (await get<{ id: string; name: string }[]>('/academics/classes', vice)).find(
      (c) => c.name === 'North-1',
    )?.id;
    const add = (
      cookie: string,
      classId: string | undefined,
      extra: Record<string, unknown> = {},
    ) =>
      post(
        '/people/students',
        {
          name: 'Campus Kid',
          username: `ck.${uniq()}`,
          guardian: { name: 'Guardian', email: `g-${uniq()}@example.test`, phone: '0300 1234567' },
          placement: { classId, rollNo: '1' },
          ...extra,
        },
        cookie,
      );
    // North's vice cannot use a Main class (it does not exist for them).
    expect((await add(vice, mainClass)).statusCode).toBe(404);
    expect((await add(vice, northClass)).statusCode).toBe(201);
    // At organization level the campus must be chosen, and the class must belong to it.
    await go(null);
    expect((await add(owner, mainClass)).json().code).toBe('CAMPUS_NOT_SELECTED');
    expect((await add(owner, mainClass, { campusId: north })).statusCode).toBe(404);
    expect((await add(owner, mainClass, { campusId: main })).statusCode).toBe(201);
  });

  it('promotion cannot move a student into another campus’s class', async () => {
    await go(main);
    const mainNow = await get<{ id: string; name: string }[]>('/academics/classes');
    const from = mainNow.find((c) => c.name === 'Main-2')?.id as string;
    const k = await h.student(owner);
    await h.ok(post(`/academics/classes/${from}/students`, { studentUserIds: [k.userId] }));
    const northNext = (
      await get<{ id: string; name: string }[]>(
        `/academics/classes?sessionId=${ids.northNext}`,
        vice,
      )
    ).find((c) => c.name === 'North-1')?.id;
    // From Main's side North's class does not exist.
    const res = await post('/promotions', {
      fromSessionId: ids.mainYear,
      toSessionId: ids.mainNext,
      fromClassId: from,
      decisions: [{ studentUserId: k.userId, action: 'promoted', toClassId: northNext }],
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    // And nobody moved.
    const cls = await get<{ students: { status: string }[] }>(`/academics/classes/${from}`);
    expect(cls.students.map((s) => s.status)).toContain('enrolled');
    expect(cls.students.every((s) => s.status === 'enrolled')).toBe(true);
  });
});

describe('a student who joins through a pending placement is placed in the right campus', () => {
  it('activation puts the student in the class of the placement, in that campus', async () => {
    await go(main);
    const mainNow = await get<{ id: string; name: string }[]>('/academics/classes');
    const classId = mainNow.find((c) => c.name === 'Main-1')?.id as string;
    const username = `act.${uniq()}`;
    const res = await post('/people/students', {
      name: 'Activated Kid',
      username,
      guardian: { name: 'Guardian', email: `g-${uniq()}@example.test`, phone: '0300 1234567' },
      placement: { classId, rollNo: '9' },
    });
    expect(res.statusCode, res.body).toBe(201);
    const row = (
      await get<{ userId: string; username: string; membershipId: string }[]>('/people/students')
    ).find((s) => s.username === username);
    await activate(row?.membershipId as string);
    const detail = await get<{ students: { userId: string; rollNo: string }[] }>(
      `/academics/classes/${classId}`,
    );
    expect(detail.students.find((s) => s.userId === row?.userId)?.rollNo).toBe('9');
    // The same student is invisible from North.
    const northList = await get<{ userId: string }[]>('/people/students', vice);
    expect(northList.some((s) => s.userId === row?.userId)).toBe(false);
  });
});

describe('an organization-wide year', () => {
  it('copied into one campus’s year, gives that campus only its own classes', async () => {
    await go(null);
    const wide = (
      await h.ok<{ id: string }>(
        post('/academics/sessions', {
          name: 'Org year',
          startsOn: '2028-04-01',
          endsOn: '2029-03-31',
        }),
        201,
      )
    ).id;
    // Both campuses build classes in the shared year.
    await go(main);
    const a = (
      await h.ok<{ id: string }>(
        post('/academics/sections', { name: 'Shared', sessionId: wide }),
        201,
      )
    ).id;
    await h.ok(post('/academics/classes', { sectionId: a, name: 'Org-Main' }), 201);
    const b = (
      await h.ok<{ id: string }>(
        post('/academics/sections', { name: 'Shared', sessionId: wide }, vice),
        201,
      )
    ).id;
    await h.ok(post('/academics/classes', { sectionId: b, name: 'Org-North' }, vice), 201);
    const northOnly = (
      await h.ok<{ id: string }>(
        post(
          '/academics/sessions',
          { name: '2028-29', startsOn: '2028-04-01', endsOn: '2029-03-31' },
          vice,
        ),
        201,
      )
    ).id;
    await go(null);
    const r = await h.ok<{ classes: number }>(
      post(`/academics/sessions/${northOnly}/copy-structure`, { fromSessionId: wide }),
    );
    expect(r.classes).toBe(1);
    expect(await names(vice, northOnly)).toEqual(['Org-North']);
  });
});
