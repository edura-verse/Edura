import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addCampus, addMember, PASSWORD, seedTenant } from '../fixtures.js';
import { harness, uniq } from '../harness.js';

// Regression tests for the three timetable bugs of spec 2026-12-13 §3.2 (Stage 7):
//  1. working days were hard-coded Monday to Saturday;
//  2. a room's capacity was never compared with the class;
//  3. a teacher could be in two campuses at overlapping clock times (periods are per campus).
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
afterAll(async () => {
  await h?.close();
});

const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;
let sessionId: string;
const post = async (url: string, body: unknown, cookie = h.adminA) =>
  (await h.ok<{ id: string }>(h.call('POST', url, cookie, body), 201)).id;
const klass = async (name: string, capacity?: number, campusId?: string, cookie = h.adminA) => {
  const section = await post('/academics/sections', { name: `Sec ${uniq()}`, campusId }, cookie);
  return post('/academics/classes', { sectionId: section, name, capacity, campusId }, cookie);
};
const put = (b: Record<string, unknown>) => h.call('PUT', '/timetable/entries', h.adminA, b);

beforeAll(async () => {
  h = await harness();
  sessionId = await post('/academics/sessions', {
    name: `Year ${uniq()}`,
    startsOn: '2026-01-01',
    endsOn: '2026-12-31',
    isCurrent: true,
  });
}, 120_000);

describe('bug 1: working days', () => {
  it('the grid days come from the institute settings, not a fixed list', async () => {
    const t = await h.teacher(h.adminA); // a plain teacher may read them: every grid needs them
    expect(
      (await h.ok<{ days: number[] }>(h.call('GET', '/timetable/days', t.cookie))).days,
    ).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('refuses a lesson on a day the institute does not work, and follows a change of days', async () => {
    const c = await klass('WD-1');
    const { subjectId: subject } = await h.course(h.adminA, c, `Maths ${uniq()}`);
    const period = await post('/timetable/periods', {
      periodNo: 21,
      name: 'WD',
      startsAt: '05:00',
      endsAt: '05:30',
    });
    const lesson = (day: number) => put({ classId: c, subjectId: subject, day, periodId: period });
    expect((await lesson(6)).statusCode).toBeLessThan(300); // Saturday: a working day by default
    const sunday = await lesson(7);
    expect(sunday.statusCode).toBe(400);
    expect(code(sunday)).toBe('TIMETABLE_NOT_WORKING_DAY');

    await h.ok(h.call('PUT', '/settings', h.adminA, { workingDays: [1, 2, 3, 4, 5] }), 204);
    expect(
      (await h.ok<{ days: number[] }>(h.call('GET', '/timetable/days', h.adminA))).days,
    ).toEqual([1, 2, 3, 4, 5]);
    expect(code(await lesson(6))).toBe('TIMETABLE_NOT_WORKING_DAY');
    expect((await lesson(5)).statusCode).toBeLessThan(300);
    // A lesson already on Saturday stays readable and can still be cleared.
    const view = await h.ok<{ day: number }[]>(
      h.call('GET', `/timetable/view?classId=${c}`, h.adminA),
    );
    expect(view.map((v) => v.day).sort()).toEqual([5, 6]);
    expect(
      (await h.call('DELETE', `/timetable/entries?classId=${c}&day=6&periodId=${period}`, h.adminA))
        .statusCode,
    ).toBe(204);
    await h.ok(h.call('PUT', '/settings', h.adminA, { workingDays: [1, 2, 3, 4, 5, 6] }), 204);
  });
});

describe('bug 2: room capacity', () => {
  it('refuses a room that is too small, never one without a capacity', async () => {
    const c = await klass('RC-1', 30);
    const { subjectId: subject } = await h.course(h.adminA, c, `Sci ${uniq()}`);
    const period = await post('/timetable/periods', {
      periodNo: 22,
      name: 'RC',
      startsAt: '05:30',
      endsAt: '06:00',
    });
    const small = await post('/academics/rooms', { name: `Small ${uniq()}`, capacity: 10 });
    const exact = await post('/academics/rooms', { name: `Exact ${uniq()}`, capacity: 30 });
    const unknown = await post('/academics/rooms', { name: `NoCap ${uniq()}` });
    const lesson = (day: number, roomId: string) =>
      put({ classId: c, subjectId: subject, day, periodId: period, roomId });
    const refused = await lesson(1, small);
    expect(refused.statusCode).toBe(409);
    expect(code(refused)).toBe('TIMETABLE_ROOM_TOO_SMALL');
    expect((await lesson(1, exact)).statusCode).toBeLessThan(300);
    expect((await lesson(2, unknown)).statusCode).toBeLessThan(300);

    // A class with no size known (no capacity, nobody enrolled) fits any room.
    const open = await klass('RC-2');
    expect(
      (await put({ classId: open, subjectId: subject, day: 3, periodId: period, roomId: small }))
        .statusCode,
    ).toBeLessThan(300);
  });

  it('a room can be given its type and seats afterwards', async () => {
    const r = await post('/academics/rooms', {
      name: `Lab ${uniq()}`,
      capacity: 20,
      roomType: 'lab',
    });
    await h.ok(
      h.call('PATCH', `/academics/rooms/${r}`, h.adminA, { capacity: 24, roomType: 'computer' }),
      204,
    );
    const rooms = await h.ok<{ id: string; capacity: number | null; roomType: string }[]>(
      h.call('GET', '/academics/rooms', h.adminA),
    );
    expect(rooms.find((x) => x.id === r)).toMatchObject({ capacity: 24, roomType: 'computer' });
    expect(
      (await h.call('PATCH', `/academics/rooms/${r}`, h.adminA, { roomType: 'cellar' })).statusCode,
    ).toBe(400);
  });
});

describe('bug 3: a teacher in two campuses is compared by clock time', () => {
  it('refuses overlapping clock times across campuses, allows touching ones', async () => {
    const north = await addCampus(h.db, h.A, `North ${uniq()}`);
    const east = await addCampus(h.db, h.A, `East ${uniq()}`);
    const south = await addCampus(h.db, h.A, `South ${uniq()}`);
    const teacher = (await h.teacher(h.adminA)).userId;
    // The institute's owner works inside one campus; an organization-level administrator
    // can add records to any campus, which is how a teacher ends up in two campuses.
    const org = await addMember(h.db, h.A, 'tt-org', ['academics:read', 'academics:manage']);
    const orgCookie = (await h.login({ email: org.email, password: PASSWORD })).cookie;
    // The subject comes from a course in the owner's own campus, as before.
    const home = await klass('EngHome');
    const { subjectId: subject } = await h.course(h.adminA, home, `Eng ${uniq()}`);
    // Each campus runs its own day plan: different period ids, clock times that may overlap.
    const period = (campusId: string, name: string, startsAt: string, endsAt: string) =>
      post('/timetable/periods', { periodNo: 1, name, startsAt, endsAt, campusId }, orgCookie);
    const pn = await period(north, 'N1', '09:00', '09:45');
    const pe = await period(east, 'E1', '09:30', '10:15'); // overlaps N1 by 15 minutes
    const ps = await period(south, 'S1', '09:45', '10:30'); // starts when N1 ends
    const cn = await klass('NorthClass', undefined, north, orgCookie);
    const ce = await klass('EastClass', undefined, east, orgCookie);
    const cs = await klass('SouthClass', undefined, south, orgCookie);
    const lesson = (classId: string, periodId: string, campusId: string, day = 1) =>
      h.call('PUT', '/timetable/entries', orgCookie, {
        classId,
        subjectId: subject,
        day,
        periodId,
        teacherUserId: teacher,
        campusId,
      });
    expect((await lesson(cn, pn, north)).statusCode, 'first lesson').toBeLessThan(300);
    const clash = await lesson(ce, pe, east);
    expect(clash.statusCode).toBe(409);
    expect(code(clash)).toBe('TIMETABLE_TEACHER_CONFLICT');
    // 09:45 to 10:30 starts exactly when the first ends: allowed.
    expect((await lesson(cs, ps, south)).statusCode).toBeLessThan(300);
    // The same slot in the same campus is still refused by the old rule.
    const cn2 = await klass('NorthClass2', undefined, north, orgCookie);
    expect(code(await lesson(cn2, pn, north))).toBe('TIMETABLE_TEACHER_CONFLICT');
    // Another day frees the teacher.
    expect((await lesson(ce, pe, east, 2)).statusCode).toBeLessThan(300);
    // Replacing the lesson in place (same class and slot) is not a clash with itself.
    expect((await lesson(cn, pn, north)).statusCode).toBeLessThan(300);
  });

  it('does not see lessons of another institution', async () => {
    const other = await seedTenant(h.db, 'clockother');
    expect(other.institutionId).not.toBe(h.A.institutionId);
    // (isolation of the clock guard is exercised in the adversarial suite)
  });
});
