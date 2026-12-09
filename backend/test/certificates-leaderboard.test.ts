import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rankClass } from '../src/modules/results/application/leaderboard-score.js';
import { harness } from './harness.js';
import { startMockS3 } from './mock-s3.js';
import { buildWorld, made, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let mock: Awaited<ReturnType<typeof startMockS3>>;
let certId: string;

const ORIGIN = { origin: 'http://localhost:3000' };
const asPlatform = (fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform({ actor: 'test', action: 'test.fixture', reason: 'leaderboard tests' }, fn);
const raw = (method: 'GET' | 'POST', url: string, cookie: string, payload?: unknown) =>
  h.app.inject({
    method,
    url: `/v1${url}`,
    headers: { cookie, ...ORIGIN, ...(payload ? { 'content-type': 'application/json' } : {}) },
    ...(payload ? { payload: JSON.stringify(payload) } : {}),
  });
const isPdf = (r: { rawPayload: Buffer; headers: Record<string, unknown> }) =>
  r.headers['content-type'] === 'application/pdf' &&
  r.rawPayload.subarray(0, 5).toString() === '%PDF-';

beforeAll(async () => {
  mock = await startMockS3('R2KEY');
  h = await harness({
    R2_ENDPOINT: mock.endpoint,
    R2_ACCESS_KEY_ID: 'R2KEY',
    R2_SECRET_ACCESS_KEY: 'R2SECRET',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  // The teacher runs the class; s1 and s2 are in it, the outsider is not.
  await made(
    h.call('PATCH', `/academics/classes/${W.klass.id}`, h.adminA, {
      classTeacherUserId: W.teacher.userId,
    }),
  );
  await made(
    h.call('POST', `/academics/classes/${W.klass.id}/students`, h.adminA, {
      studentUserIds: [W.s1.userId, W.s2.userId],
    }),
  );
}, 240_000);
afterAll(async () => {
  await h.close();
  await mock.close();
});

describe('class leaderboard scoring', () => {
  const w = { exams: 30, tests: 20, quizzes: 15, attendance: 15, homework: 10, behaviour: 10 };
  it('drops parts nobody has data for and scales the rest', () => {
    const r = rankClass(
      [
        { userId: 'a', name: 'A', parts: { attendance: 100, tests: 50 } },
        { userId: 'b', name: 'B', parts: { attendance: 50 } },
      ],
      w,
    );
    expect(r.used).toEqual(['tests', 'attendance']);
    // A: (20*50 + 15*100) / 35 = 71.4; B has no test, so 0 there: (15*50)/35 = 21.4
    expect(r.rows.map((x) => [x.userId, x.score, x.rank])).toEqual([
      ['a', 71.4, 1],
      ['b', 21.4, 2],
    ]);
    expect(r.rows[0]?.parts.exams).toBeNull();
  });
  it('gives equal scores the same rank', () => {
    const r = rankClass(
      [
        { userId: 'a', name: 'A', parts: { exams: 80 } },
        { userId: 'b', name: 'B', parts: { exams: 80 } },
        { userId: 'c', name: 'C', parts: { exams: 10 } },
      ],
      w,
    );
    expect(r.rows.map((x) => x.rank)).toEqual([1, 1, 3]);
  });
});

describe('certificates', () => {
  it('lists 50 templates', async () => {
    const t = await made<{ key: string }[]>(
      h.call('GET', '/certificates/templates', W.teacher.cookie),
    );
    expect(t).toHaveLength(50);
    expect(new Set(t.map((x) => x.key)).size).toBe(50);
  });

  it('lets the class teacher issue to their students only', async () => {
    const r = await made<{ ids: string[] }>(
      h.call('POST', '/certificates', W.teacher.cookie, {
        kind: 'merit',
        templateKey: 'ornate-emerald',
        body: 'For outstanding work in Term 1.',
        classId: W.klass.id,
        items: [{ studentUserId: W.s1.userId, title: 'Certificate of Merit' }],
      }),
    );
    certId = r.ids[0] as string;
    const outsider = await h.call('POST', '/certificates', W.teacher.cookie, {
      kind: 'merit',
      templateKey: 'ornate-emerald',
      items: [{ studentUserId: W.outsider.userId, title: 'Certificate of Merit' }],
    });
    expect(outsider.statusCode).toBe(404);
    const other = await h.call('POST', '/certificates', W.otherTeacher.cookie, {
      kind: 'merit',
      templateKey: 'ornate-emerald',
      items: [{ studentUserId: W.s1.userId, title: 'Certificate of Merit' }],
    });
    expect(other.statusCode).toBe(404);
    const bad = await h.call('POST', '/certificates', W.teacher.cookie, {
      kind: 'merit',
      templateKey: 'no-such',
      items: [{ studentUserId: W.s1.userId, title: 'Certificate of Merit' }],
    });
    expect(bad.statusCode).toBe(400);
  });

  it('downloads as a PDF for the student, their guardian and staff, not another student', async () => {
    expect(isPdf(await raw('GET', `/certificates/${certId}/pdf`, W.s1.cookie))).toBe(true);
    expect(isPdf(await raw('GET', `/certificates/${certId}/pdf`, W.s1.guardianCookie))).toBe(true);
    expect(isPdf(await raw('GET', `/certificates/${certId}/pdf`, W.teacher.cookie))).toBe(true);
    expect((await raw('GET', `/certificates/${certId}/pdf`, W.s2.cookie)).statusCode).toBe(404);
    expect(
      (await raw('GET', `/certificates/${certId}/pdf`, W.otherTeacher.cookie)).statusCode,
    ).toBe(404);
    const many = await raw('POST', '/certificates/pdf', W.teacher.cookie, { ids: [certId] });
    expect(isPdf(many)).toBe(true);
  });

  it('shows the student and guardian their certificates; revoking hides it', async () => {
    const mine = await made<{ id: string }[]>(h.call('GET', '/certificates/mine', W.s1.cookie));
    expect(mine.map((c) => c.id)).toEqual([certId]);
    const kid = await made<{ id: string }[]>(
      h.call('GET', `/certificates/mine?studentId=${W.s1.userId}`, W.s1.guardianCookie),
    );
    expect(kid.map((c) => c.id)).toEqual([certId]);
    const notMine = await h.call(
      'GET',
      `/certificates/mine?studentId=${W.s1.userId}`,
      W.s2.guardianCookie,
    );
    expect(notMine.statusCode).toBe(404);

    expect(
      (await h.call('POST', `/certificates/${certId}/revoke`, W.teacher.cookie)).statusCode,
    ).toBe(204);
    expect(await made(h.call('GET', '/certificates/mine', W.s1.cookie))).toEqual([]);
    expect((await raw('GET', `/certificates/${certId}/pdf`, W.s1.cookie)).statusCode).toBe(404);
    const list = await made<{ id: string; revoked: boolean }[]>(
      h.call('GET', `/certificates?classId=${W.klass.id}`, W.teacher.cookie),
    );
    expect(list.find((c) => c.id === certId)?.revoked).toBe(true);
  });

  it('prints a school design: upload a background, place the fields, issue with it', async () => {
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(56),
    ]);
    const file = (
      await h.app.inject({
        method: 'POST',
        url: '/v1/files?name=blank.png',
        headers: { cookie: h.adminA, ...ORIGIN, 'content-type': 'application/octet-stream' },
        payload: png,
      })
    ).json() as { id: string };
    const fields = { name: { x: 50, y: 45, size: 36, color: '#1f3a68' }, title: null };
    expect(
      (
        await h.call('POST', '/certificates/designs', W.teacher.cookie, {
          name: 'Ours',
          fileId: file.id,
          orientation: 'landscape',
          fields,
        })
      ).statusCode,
    ).toBe(403);
    const d = await made<{ id: string }>(
      h.call('POST', '/certificates/designs', h.adminA, {
        name: 'Ours',
        fileId: file.id,
        orientation: 'landscape',
        fields,
      }),
    );
    const preview = await raw('POST', '/certificates/designs/preview', h.adminA, {
      fileId: file.id,
      orientation: 'landscape',
      fields,
    });
    expect(isPdf(preview)).toBe(true);
    const issued = await made<{ ids: string[] }>(
      h.call('POST', '/certificates', W.teacher.cookie, {
        kind: 'position',
        designId: d.id,
        items: [{ studentUserId: W.s2.userId, title: '1st Position' }],
      }),
    );
    expect(isPdf(await raw('GET', `/certificates/${issued.ids[0]}/pdf`, W.s2.cookie))).toBe(true);
  });
});

describe('class leaderboard', () => {
  beforeAll(async () => {
    await asPlatform(async (tx) => {
      const [c] = (
        await tx.execute<{ campus_id: string; institution_id: string }>(
          sql`select campus_id, institution_id from classes where id = ${W.klass.id}`,
        )
      ).rows;
      // s1 present both days, s2 absent once.
      for (const [who, day, status] of [
        [W.s1.userId, '2026-03-02', 'present'],
        [W.s1.userId, '2026-03-03', 'present'],
        [W.s2.userId, '2026-03-02', 'present'],
        [W.s2.userId, '2026-03-03', 'absent'],
      ] as const)
        await tx.execute(sql`
          insert into class_attendance (institution_id, campus_id, class_id, student_user_id, on_date, status, marked_by)
          values (${c?.institution_id}, ${c?.campus_id}, ${W.klass.id}, ${who}, ${day}, ${status}, ${W.teacher.userId})`);
    });
  });

  it('ranks the whole class for the class teacher, by the year when no term is current', async () => {
    const b = await made<{
      parts: string[];
      rows: { userId: string; rank: number; score: number; parts: { attendance: number } }[];
    }>(h.call('GET', `/results/leaderboard?classId=${W.klass.id}`, W.teacher.cookie));
    expect(b.parts).toEqual(['attendance']);
    expect(b.rows.map((r) => [r.userId, r.rank, r.score])).toEqual([
      [W.s1.userId, 1, 100],
      [W.s2.userId, 2, 50],
    ]);
    const other = await h.call(
      'GET',
      `/results/leaderboard?classId=${W.klass.id}`,
      W.otherTeacher.cookie,
    );
    expect(other.statusCode).toBe(404);
    const classes = await made<{ id: string }[]>(
      h.call('GET', '/results/leaderboard/classes', W.teacher.cookie),
    );
    expect(classes.map((c) => c.id)).toEqual([W.klass.id]);
  });

  it('shows students and guardians the top of their class and their own place', async () => {
    const me = await made<{ you: { rank: number; of: number }; top: { you: boolean }[] }>(
      h.call('GET', '/results/leaderboard/mine', W.s2.cookie),
    );
    expect(me.you).toEqual({ rank: 2, score: 50, of: 2 });
    expect(me.top.map((t) => t.you)).toEqual([false, true]);
    expect(Object.keys(me.top[0] as object)).not.toContain('parts');
    const kid = await made<{ you: { rank: number } }>(
      h.call('GET', `/results/leaderboard/mine?studentId=${W.s1.userId}`, W.s1.guardianCookie),
    );
    expect(kid.you.rank).toBe(1);
    expect(
      (
        await h.call(
          'GET',
          `/results/leaderboard/mine?studentId=${W.s1.userId}`,
          W.s2.guardianCookie,
        )
      ).statusCode,
    ).toBe(404);
    expect(await made(h.call('GET', '/results/leaderboard/mine', W.outsider.cookie))).toBeNull();
  });

  it('lets only managers change the weights', async () => {
    const w = { exams: 0, tests: 0, quizzes: 0, attendance: 100, homework: 0, behaviour: 0 };
    expect(
      (await h.call('PUT', '/results/leaderboard/weights', W.teacher.cookie, w)).statusCode,
    ).toBe(403);
    expect((await h.call('PUT', '/results/leaderboard/weights', h.adminA, w)).statusCode).toBe(204);
    expect(await made(h.call('GET', '/results/leaderboard/weights', W.teacher.cookie))).toEqual(w);
    const none = { ...w, attendance: 0 };
    expect((await h.call('PUT', '/results/leaderboard/weights', h.adminA, none)).statusCode).toBe(
      400,
    );
  });
});
