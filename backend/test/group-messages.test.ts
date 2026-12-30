import { afterAll, beforeAll, expect, it } from 'vitest';
import { harness } from './harness.js';
import { buildWorld, made, type World } from './quiz-world.js';

// QA round 2, issue 27: one message to a class, a year group, all staff, all guardians or my own list.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let classB: string;
let g1: string;
let g2: string;

const uidOf = async (cookie: string) =>
  (await made<{ userId: string }>(h.call('GET', '/auth/me', cookie))).userId;
const preview = (cookie: string, to: Record<string, unknown>) =>
  h.call('POST', '/messages/broadcast/preview', cookie, to);
const count = async (cookie: string, to: Record<string, unknown>) =>
  (await made<{ count: number }>(preview(cookie, to))).count;
const unread = async (cookie: string) =>
  (await made<{ count: number }>(h.call('GET', '/messages/unread', cookie))).count;
interface Options {
  everyone: boolean;
  lists: boolean;
  classes: { id: string; label: string }[];
  years: string[];
  groups: { id: string; name: string; count: number }[];
}
const options = (cookie: string) =>
  made<Options>(h.call('GET', '/messages/broadcast/options', cookie));

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  // Class 5 · Primary holds s1 and s2; a second section of Class 5 holds the outsider.
  const second = await made<{ id: string }>(
    h.call('POST', '/academics/sections', h.adminA, { name: 'Second' }),
  );
  classB = (
    await made<{ id: string }>(
      h.call('POST', '/academics/classes', h.adminA, { sectionId: second.id, name: 'Class 5' }),
    )
  ).id;
  await made(
    h.call('POST', `/academics/classes/${W.klass.id}/students`, h.adminA, {
      studentUserIds: [W.s1.userId, W.s2.userId],
    }),
  );
  await made(
    h.call('POST', `/academics/classes/${classB}/students`, h.adminA, {
      studentUserIds: [W.outsider.userId],
    }),
  );
  g1 = await uidOf(W.s1.guardianCookie);
  g2 = await uidOf(W.s2.guardianCookie);
}, 240_000);
afterAll(() => h.close());

it('offers the school-wide choices to administrators and only their classes to teachers', async () => {
  const admin = await options(h.adminA);
  expect(admin.everyone).toBe(true);
  expect(admin.classes.map((c) => c.label).sort()).toEqual([
    'Class 5 · Primary',
    'Class 5 · Second',
  ]);
  expect(admin.years).toEqual(['Class 5']);
  const teacher = await options(W.teacher.cookie);
  expect(teacher).toMatchObject({ everyone: false, lists: true, years: [] });
  expect(teacher.classes.map((c) => c.id)).toEqual([W.klass.id]); // only the class they teach
  expect(await options(W.s1.cookie)).toMatchObject({ lists: false, classes: [], groups: [] });
});

it('counts exactly who each choice reaches', async () => {
  const a = h.adminA;
  expect(await count(a, { kind: 'class', classId: W.klass.id })).toBe(2);
  expect(await count(a, { kind: 'class', classId: classB })).toBe(1);
  expect(await count(a, { kind: 'year', year: 'Class 5' })).toBe(3);
  expect(await count(a, { kind: 'class_guardians', classId: W.klass.id })).toBe(2);
  expect(await count(a, { kind: 'year_guardians', year: 'Class 5' })).toBe(3);
  expect(await count(a, { kind: 'guardians' })).toBe(3);
  expect(await count(a, { kind: 'students' })).toBe(3);
  expect(await count(a, { kind: 'staff' })).toBe(2); // the two teachers; not the sender
  expect(await count(W.teacher.cookie, { kind: 'class', classId: W.klass.id })).toBe(2);
  // A class they do not teach reaches nobody, and the school-wide choices are not theirs.
  expect(await count(W.teacher.cookie, { kind: 'class', classId: classB })).toBe(0);
  for (const to of [{ kind: 'staff' }, { kind: 'guardians' }, { kind: 'year', year: 'Class 5' }])
    expect((await preview(W.teacher.cookie, to)).statusCode).toBe(403);
  for (const cookie of [W.s1.cookie, W.s1.guardianCookie])
    expect((await preview(cookie, { kind: 'class', classId: W.klass.id })).statusCode).toBe(403);
  expect((await preview(h.adminB, { kind: 'class', classId: W.klass.id })).statusCode).toBe(404);
});

it('sends to the guardians of a class, each in a private chat', async () => {
  const before = await Promise.all(
    [W.s1.guardianCookie, W.outsider.guardianCookie, W.s1.cookie].map(unread),
  );
  expect(
    await made(
      h.call('POST', '/messages/broadcast', W.teacher.cookie, {
        kind: 'class_guardians',
        classId: W.klass.id,
        body: 'Parents evening is on Friday',
      }),
    ),
  ).toEqual({ sent: 2 });
  expect(
    await Promise.all([W.s1.guardianCookie, W.outsider.guardianCookie, W.s1.cookie].map(unread)),
  ).toEqual([(before[0] as number) + 1, before[1], before[2]]);
});

it('keeps my own lists, with only people I may write to', async () => {
  const save = (cookie: string, name: string, userIds: string[]) =>
    h.call('POST', '/messages/groups', cookie, { name, userIds });
  // Someone the teacher cannot write to is refused, not silently dropped.
  const refused = await save(W.teacher.cookie, 'Trip', [W.s1.userId, W.outsider.userId]);
  expect(refused.statusCode).toBe(400);
  expect(refused.json().detail?.[0]?.message).toBe(
    'the list has someone you cannot send messages to',
  );
  const { id } = await made<{ id: string }>(save(W.teacher.cookie, 'Trip', [W.s1.userId, g2]));
  expect((await save(W.teacher.cookie, 'trip', [W.s2.userId])).statusCode).toBe(400);
  expect((await options(W.teacher.cookie)).groups).toEqual([{ id, name: 'Trip', count: 2 }]);
  expect(await count(W.teacher.cookie, { kind: 'group', groupId: id })).toBe(2);
  // Nobody else sees, sends to or deletes it: not even the administrator.
  expect(await made<unknown[]>(h.call('GET', '/messages/groups', h.adminA))).toEqual([]);
  expect((await preview(h.adminA, { kind: 'group', groupId: id })).statusCode).toBe(404);
  expect((await h.call('DELETE', `/messages/groups/${id}`, h.adminA)).statusCode).toBe(404);
  await made(
    h.call('PUT', `/messages/groups/${id}`, W.teacher.cookie, {
      name: 'Trip 2027',
      userIds: [W.s1.userId, W.s2.userId, g1],
    }),
  );
  const [group] = await made<{ name: string; members: { id: string }[] }[]>(
    h.call('GET', '/messages/groups', W.teacher.cookie),
  );
  expect(group?.name).toBe('Trip 2027');
  expect(group?.members.map((m) => m.id).sort()).toEqual([W.s1.userId, W.s2.userId, g1].sort());
  expect(
    await made(
      h.call('POST', '/messages/broadcast', W.teacher.cookie, {
        kind: 'group',
        groupId: id,
        body: 'Bring a packed lunch',
      }),
    ),
  ).toEqual({ sent: 3 });
  expect((await h.call('DELETE', `/messages/groups/${id}`, W.teacher.cookie)).statusCode).toBe(204);
  expect(await made<unknown[]>(h.call('GET', '/messages/groups', W.teacher.cookie))).toEqual([]);
  expect((await save(W.s1.cookie, 'Mine', [W.teacher.userId])).statusCode).toBe(403);
});
