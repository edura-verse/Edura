import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { made } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let g5a: string;
let g5b: string;
const read = (text: string) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/student-tools/import/read?kind=students',
    headers: {
      cookie: h.adminA,
      origin: 'http://localhost:3000',
      'content-type': 'application/octet-stream',
    },
    payload: Buffer.from(text),
  });

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  await made(
    h.call('POST', '/academics/sessions', h.adminA, {
      name: 'This year',
      startsOn: '2026-01-01',
      endsOn: '2027-03-31',
      isCurrent: true,
    }),
  );
  const primary = await made<{ id: string }>(
    h.call('POST', '/academics/sections', h.adminA, { name: 'Primary' }),
  );
  g5a = (
    await made<{ id: string }>(
      h.call('POST', '/academics/classes', h.adminA, { sectionId: primary.id, name: 'Grade 5 A' }),
    )
  ).id;
  g5b = (
    await made<{ id: string }>(
      h.call('POST', '/academics/classes', h.adminA, {
        sectionId: primary.id,
        name: 'Grade 5 B',
        capacity: 3,
      }),
    )
  ).id;
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('reading a 4-column student file', () => {
  it('matches each distinct class once, ignoring case, and says how', async () => {
    const res = await read(
      [
        'Student name,Class,Section,Campus',
        'Amna Khan,grade 5,a,',
        'Bilal Ahmed,GRADE 5,A,',
        'Sara Ali,Grade 5 B,Primary,',
        'Zara,Grade 12,,',
      ].join('\n'),
    );
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(
      body.matches.map((m: { classId: string | null; how: string }) => [m.classId, m.how]),
    ).toEqual([
      [g5a, 'letter'],
      [g5b, 'exact'],
      [null, 'none'],
    ]);
    expect(body.rows[0].matchKey).toBe(body.rows[1].matchKey);
    expect(body.places.classes.map((c: { name: string }) => c.name).sort()).toEqual([
      'Grade 5 A',
      'Grade 5 B',
    ]);
  });
});
