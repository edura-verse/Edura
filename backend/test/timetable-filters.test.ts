import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, uniq } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
afterAll(async () => {
  await h?.close();
});

const ids: Record<string, string> = {};
beforeAll(async () => {
  h = await harness();
  const post = async (url: string, body: unknown) =>
    (await h.ok<{ id: string }>(h.call('POST', url, h.adminA, body), 201)).id;
  await post('/academics/sessions', {
    name: `Year ${uniq()}`,
    startsOn: '2026-01-01',
    endsOn: '2026-12-31',
    isCurrent: true,
  });
  const section = await post('/academics/sections', { name: 'Filters' });
  ids.c1 = await post('/academics/classes', { sectionId: section, name: 'Class 1A' });
  ids.c2 = await post('/academics/classes', { sectionId: section, name: 'Class 2A' });
  ids.t1 = (await h.teacher(h.adminA)).userId;
  ids.t2 = (await h.teacher(h.adminA)).userId;
  ids.r1 = await post('/academics/rooms', { name: `Room ${uniq()}` });
  ids.r2 = await post('/academics/rooms', { name: `Room ${uniq()}` });
  ids.p1 = await post('/timetable/periods', {
    periodNo: 21,
    name: 'F1',
    startsAt: '06:00',
    endsAt: '06:30',
  });
  ids.p2 = await post('/timetable/periods', {
    periodNo: 22,
    name: 'F2',
    startsAt: '06:30',
    endsAt: '07:00',
  });
  const lesson = async (classId: string, teacher: string, room: string, day: number, p: string) => {
    const courseId = await post('/courses', {
      name: `Course ${uniq()}`,
      classId,
      teacherUserId: teacher,
    });
    const r = await h.call('PUT', '/timetable/entries', h.adminA, {
      courseId,
      day,
      periodId: p,
      teacherUserId: teacher,
      roomId: room,
    });
    expect(r.statusCode, r.body).toBeLessThan(300);
  };
  await lesson(ids.c1, ids.t1, ids.r1, 1, ids.p1);
  await lesson(ids.c1, ids.t2, ids.r2, 1, ids.p2);
  await lesson(ids.c2, ids.t1, ids.r2, 2, ids.p1);
});

// `ids` values are typed string | undefined (indexed access); every one is set in beforeAll.
const count = async (q: Record<string, string | undefined>) =>
  (
    await h.ok<unknown[]>(
      h.call(
        'GET',
        `/timetable/view?${new URLSearchParams(q as Record<string, string>)}`,
        h.adminA,
      ),
    )
  ).length;

describe('timetable filters combine', () => {
  it('one field shows its whole timetable', async () => {
    expect(await count({ classId: ids.c1 })).toBe(2);
    expect(await count({ teacherUserId: ids.t1 })).toBe(2);
    expect(await count({ roomId: ids.r2 })).toBe(2);
  });
  it('two fields show only the lessons matching both', async () => {
    expect(await count({ classId: ids.c1, teacherUserId: ids.t1 })).toBe(1);
    expect(await count({ teacherUserId: ids.t1, roomId: ids.r2 })).toBe(1);
    expect(await count({ classId: ids.c2, roomId: ids.r1 })).toBe(0);
  });
  it('all three fields show only that class with that teacher in that room', async () => {
    expect(await count({ classId: ids.c1, teacherUserId: ids.t1, roomId: ids.r1 })).toBe(1);
    expect(await count({ classId: ids.c1, teacherUserId: ids.t1, roomId: ids.r2 })).toBe(0);
  });
  it('no field shows nothing', async () => {
    expect(await count({})).toBe(0);
  });
});

describe('the bell times', () => {
  it('a student reads them (their timetable is drawn from them) but cannot change them', async () => {
    const k = await h.student(h.adminA);
    const me = await h.signIn({ school: h.A.slug, username: k.username }, k.tempPassword);
    const periods = await h.ok<{ id: string }[]>(h.call('GET', '/timetable/periods', me));
    expect(periods.map((p) => p.id)).toEqual(expect.arrayContaining([ids.p1, ids.p2]));
    const add = { periodNo: 23, name: 'F3', startsAt: '07:00', endsAt: '07:30' };
    expect((await h.call('POST', '/timetable/periods', me, add)).statusCode).toBe(403);
    expect((await h.call('GET', '/timetable/view?classId=' + ids.c1, me)).statusCode).toBe(403);
  });
});
