import { afterAll, beforeAll, expect, it } from 'vitest';
import { harness } from './harness.js';
import { buildWorld, made, type World } from './quiz-world.js';

// QA round 2: issue 16 (currency and time zone) and issue 19 (person pickers).
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;

beforeAll(async () => {
  h = await harness();
  W = await buildWorld(h, h.adminA, h.A.slug);
}, 240_000);
afterAll(() => h.close());

it('only takes a real currency code and a real time zone name', async () => {
  const put = (body: Record<string, unknown>) => h.call('PUT', '/settings', h.adminA, body);
  for (const currency of ['ISB', 'pkr', 'Rs', 'RUPEE', '']) {
    const res = await put({ currency });
    expect(res.statusCode, currency).toBe(400);
    expect(res.json().detail[0]).toMatchObject({
      path: 'currency',
      message: 'choose a currency from the list',
    });
  }
  for (const timezone of ['PKT', 'GMT+5', 'asia/karachi', 'Asia/Lahore', 'Karachi', '']) {
    const res = await put({ timezone });
    expect(res.statusCode, timezone).toBe(400);
    expect(res.json().detail[0].message).toBe('choose a time zone from the list');
  }
  for (const body of [
    { currency: 'AED', timezone: 'Asia/Dubai' },
    { currency: 'PKR', timezone: 'America/Argentina/Buenos_Aires' },
    { timezone: 'UTC' },
  ])
    expect((await put(body)).statusCode, JSON.stringify(body)).toBe(204);
  const settings = await made<{ currency: string; hasFinancialRecords: boolean }>(
    h.call('GET', '/settings', h.adminA),
  );
  expect(settings).toMatchObject({ currency: 'PKR', hasFinancialRecords: false });
});

interface Option {
  id: string;
  name: string;
  kind: string;
  detail: string;
  search: string;
}

it('tells two people apart in a picker, and leaves out those who have gone', async () => {
  await made(
    h.call('POST', `/academics/classes/${W.klass.id}/students`, h.adminA, {
      studentUserIds: [W.s1.userId, W.s2.userId],
    }),
  );
  await made(
    h.call('PATCH', `/academics/classes/${W.klass.id}/students/${W.s1.userId}`, h.adminA, {
      rollNo: '7',
    }),
  );
  const people = () => made<Option[]>(h.call('GET', '/incidents/people', h.adminA));
  const all = await people();
  const s1 = all.find((p) => p.id === W.s1.userId) as Option;
  expect(s1).toMatchObject({ kind: 'student', detail: 'Class 5 · Primary · Roll 7' });
  // Searchable by class, roll number and username, not only by name.
  for (const word of ['class 5', 'roll 7', W.s1.username.toLowerCase()])
    expect(s1.search).toContain(word);
  expect(all.find((p) => p.id === W.outsider.userId)?.detail).toBe('No class');
  const guardian = all.find(
    (p) => p.kind === 'guardian' && p.detail.includes('(Class 5 · Primary · Roll 7)'),
  );
  expect(guardian?.detail).toMatch(/^Parent of /);
  expect(all.find((p) => p.id === W.teacher.userId)?.kind).toBe('staff');

  // Library: students and staff only.
  const borrowers = await made<Option[]>(h.call('GET', '/library/borrowers', h.adminA));
  expect([...new Set(borrowers.map((b) => b.kind))].sort()).toEqual(['staff', 'student']);

  // Someone who has left is not offered.
  await made(h.call('POST', `/people/student/${W.s2.userId}/archive`, h.adminA));
  expect((await people()).some((p) => p.id === W.s2.userId)).toBe(false);
  expect(
    (await made<Option[]>(h.call('GET', '/library/borrowers', h.adminA))).some(
      (p) => p.id === W.s2.userId,
    ),
  ).toBe(false);
});
