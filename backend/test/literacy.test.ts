import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { buildWorld, made, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;

const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform(
    { actor: 'test', action: 'test.fixture', reason: 'literacy tests' },
    fn,
  ) as Promise<T>;
const start = (cookie: string, body: Record<string, unknown>) =>
  h.call('POST', '/literacy/sessions', cookie, body);
interface Q {
  id: string;
  prompt: string;
  display: string | null;
  options: { id: string; text: string }[];
}
const session = (cookie: string, id: string) =>
  made<{
    completed: boolean;
    questions?: Q[];
    score?: number;
    review?: { correct: boolean; correctId: string }[];
  }>(h.call('GET', `/literacy/sessions/${id}`, cookie));
/** The right answers, read straight from the database (the child is never shown them). */
const truth = async (id: string) => {
  const r = await asPlatform<{ rows: { questions: { id: string; correctId: string }[] }[] }>((tx) =>
    tx.execute(sql`select questions from literacy_sessions where id = ${id}`),
  );
  return Object.fromEntries((r.rows[0]?.questions ?? []).map((q) => [q.id, q.correctId]));
};
const finish = (cookie: string, id: string, answers: Record<string, string>) =>
  h.call('POST', `/literacy/sessions/${id}/finish`, cookie, { answers });
const points = async (cookie: string) =>
  (await made<{ points: { total: number } }>(h.call('GET', '/learning/me', cookie))).points.total;

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  WB = await buildWorld(h, h.adminB, h.B.slug);
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('teachers assign activities', () => {
  it('assigns to named students and to a class, skipping those who cannot take part yet', async () => {
    await asPlatform((tx) =>
      tx.execute(sql`
        insert into class_enrolments (institution_id, campus_id, session_id, class_id, student_user_id, status)
        select ${h.A.institutionId}, ${h.A.campusId}, (select id from academic_sessions where is_current and institution_id = ${h.A.institutionId} limit 1), ${W.klass.id}, ${W.s2.userId}, 'enrolled'`),
    );
    const before = (
      await made<{ kind: string }[]>(h.call('GET', '/communications/notifications', W.s1.cookie))
    ).length;
    const r = await made<{ id: string; assigned: number; skipped: number }>(
      h.call('POST', '/literacy/assignments', W.teacher.cookie, {
        activity: 'counting',
        level: 1,
        classId: W.klass.id,
        studentIds: [W.s1.userId],
        dueOn: '2030-01-31',
      }),
    );
    expect(r).toMatchObject({ assigned: 2, skipped: 0 });
    const inbox = await made<{ kind: string; link: string | null }[]>(
      h.call('GET', '/communications/notifications', W.s1.cookie),
    );
    expect(inbox.length).toBe(before + 1);
    expect(inbox[0]).toMatchObject({ kind: 'literacy', link: '/literacy' });
    const mine = await made<{
      assignments: { id: string; activity: string; level: number; done: boolean }[];
    }>(h.call('GET', '/literacy/mine', W.s1.cookie));
    expect(mine.assignments.find((a) => a.id === r.id)).toMatchObject({
      activity: 'counting',
      level: 1,
      done: false,
    });
    expect(
      (await made<{ assignments: unknown[] }>(h.call('GET', '/literacy/mine', W.outsider.cookie)))
        .assignments,
    ).toEqual([]); // not assigned
  });

  it('validates the request and keeps assigning to teachers', async () => {
    const assign = (cookie: string, body: Record<string, unknown>) =>
      h.call('POST', '/literacy/assignments', cookie, body);
    expect(
      (
        await assign(W.teacher.cookie, {
          activity: 'juggling',
          level: 1,
          studentIds: [W.s1.userId],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await assign(W.teacher.cookie, {
          activity: 'counting',
          level: 4,
          studentIds: [W.s1.userId],
        })
      ).statusCode,
    ).toBe(400);
    expect((await assign(W.teacher.cookie, { activity: 'counting', level: 1 })).statusCode).toBe(
      400,
    ); // nobody chosen
    expect(
      (
        await assign(W.teacher.cookie, {
          activity: 'counting',
          level: 1,
          studentIds: [WB.s1.userId],
        })
      ).statusCode,
    ).toBe(400); // another school's student: nobody valid
    for (const cookie of [W.s1.cookie, W.s1.guardianCookie])
      expect(
        (await assign(cookie, { activity: 'counting', level: 1, studentIds: [W.s1.userId] }))
          .statusCode,
      ).toBe(403);
    expect(
      (
        await h.app.inject({
          method: 'POST',
          url: '/v1/literacy/assignments',
          headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
          payload: '{}',
        })
      ).statusCode,
    ).toBe(401);
  });
});

describe('a child does an activity', () => {
  let assignmentId: string;
  let sid: string;

  beforeAll(async () => {
    assignmentId = (
      await made<{ id: string }>(
        h.call('POST', '/literacy/assignments', W.teacher.cookie, {
          activity: 'facts',
          level: 2,
          studentIds: [W.s1.userId],
        }),
      )
    ).id;
  });

  it('shows ten questions with no answers, and resumes an unfinished go', async () => {
    sid = (
      await made<{ id: string }>(
        start(W.s1.cookie, { activity: 'ignored', level: 1, assignmentId }),
      )
    ).id; // the assignment decides
    const s = await session(W.s1.cookie, sid);
    expect(s.completed).toBe(false);
    expect(s.questions).toHaveLength(10);
    expect(JSON.stringify(s)).not.toContain('correctId');
    expect(s.questions?.every((q) => /^\d+ [+−] \d+ = \?$/.test(q.display ?? ''))).toBe(true); // facts, not 'ignored'
    expect(
      (
        await made<{ id: string }>(
          start(W.s1.cookie, { activity: 'facts', level: 2, assignmentId }),
        )
      ).id,
    ).toBe(sid);
  });

  it('keeps other children and other schools out of the session and the assignment', async () => {
    for (const [who, cookie] of [
      ['another child', W.s2.cookie],
      ['an outsider', W.outsider.cookie],
      ['another school', WB.s1.cookie],
    ] as const) {
      expect((await h.call('GET', `/literacy/sessions/${sid}`, cookie)).statusCode, who).toBe(404);
      expect((await finish(cookie, sid, {})).statusCode, who).toBe(404);
    }
    expect(
      (await start(W.s2.cookie, { activity: 'facts', level: 2, assignmentId })).statusCode,
    ).toBe(404); // not assigned to them
    expect((await h.call('GET', `/literacy/sessions/${sid}`, W.teacher.cookie)).statusCode).toBe(
      403,
    );
  });

  it('marks on the server, rewards one point per right answer, and reveals the answers afterwards', async () => {
    const right = await truth(sid);
    const ids = Object.keys(right);
    const answers = Object.fromEntries(
      ids.map((q, i) => [q, i < 7 ? right[q] : 'o99'.replace('99', i % 2 ? '0' : '1')]),
    ) as Record<string, string>;
    // A made-up option is refused, a made-up question too.
    expect((await finish(W.s1.cookie, sid, { [ids[0] as string]: 'nonsense' })).statusCode).toBe(
      400,
    );
    expect((await finish(W.s1.cookie, sid, { q99: 'o0' })).statusCode).toBe(400);
    // The last three are wrong whatever option they got (a wrong option, by construction).
    for (const q of ids.slice(7))
      if (answers[q] === right[q]) answers[q] = answers[q] === 'o0' ? 'o1' : 'o0';
    const before = await points(W.s1.cookie);
    const r = await made<{
      score: number;
      total: number;
      points: number;
      review: { correct: boolean; correctId: string }[];
    }>(finish(W.s1.cookie, sid, answers));
    expect(r).toMatchObject({ score: 7, total: 10, points: 7 });
    expect(r.review.filter((x) => x.correct)).toHaveLength(7);
    expect((await points(W.s1.cookie)) - before).toBe(7);
    const shown = await session(W.s1.cookie, sid);
    expect(shown.completed).toBe(true);
    expect(JSON.stringify(shown)).toContain('correctId'); // now it can be shown
    // Finishing again changes nothing and gives no more points.
    const again = await made<{ score: number; points: number }>(finish(W.s1.cookie, sid, answers));
    expect(again).toMatchObject({ score: 7, points: 0 });
    expect((await points(W.s1.cookie)) - before).toBe(7);
  });

  it('records the skill, shows the assignment as done with the best score, and shows the teacher', async () => {
    const profile = await made<{ skills: { skill: string; answered: number; accuracy: number }[] }>(
      h.call('GET', '/learning/me', W.s1.cookie),
    );
    expect(profile.skills.find((s) => s.skill === 'literacy.facts')).toMatchObject({
      answered: 10,
      accuracy: 70,
    });
    const mine = await made<{
      assignments: { id: string; done: boolean; best: number | null }[];
      progress: { activity: string; level: number; attempts: number; best: number }[];
    }>(h.call('GET', '/literacy/mine', W.s1.cookie));
    expect(mine.assignments.find((a) => a.id === assignmentId)).toMatchObject({
      done: true,
      best: 7,
    });
    expect(mine.progress.find((p) => p.activity === 'facts' && p.level === 2)).toMatchObject({
      attempts: 1,
      best: 7,
    });
    const review = await made<{
      assignment: { activity: string };
      students: { name: string; attempts: number; best: number | null }[];
    }>(h.call('GET', `/literacy/assignments/${assignmentId}`, W.teacher.cookie));
    expect(review.assignment.activity).toBe('facts');
    expect(review.students).toHaveLength(1);
    expect(review.students[0]).toMatchObject({ attempts: 1, best: 7 });
    const list = await made<{ id: string; students: number; done: number }[]>(
      h.call('GET', '/literacy/assignments', W.teacher.cookie),
    );
    expect(list.find((a) => a.id === assignmentId)).toMatchObject({ students: 1, done: 1 });
    // A teacher sees only their own; an administrator sees all; another school sees none.
    expect(
      (await h.call('GET', `/literacy/assignments/${assignmentId}`, W.otherTeacher.cookie))
        .statusCode,
    ).toBe(404);
    expect(
      (await h.call('GET', `/literacy/assignments/${assignmentId}`, h.adminA)).statusCode,
    ).toBe(200);
    expect(
      (await h.call('GET', `/literacy/assignments/${assignmentId}`, WB.teacher.cookie)).statusCode,
    ).toBe(404);
    expect(
      (await h.call('GET', `/literacy/assignments/${assignmentId}`, W.s1.cookie)).statusCode,
    ).toBe(403);
  });
});

describe('practice that cannot be farmed', () => {
  it('rewards the first three sessions in a day and none after, but still tracks progress', async () => {
    const gains: number[] = [];
    for (let i = 0; i < 5; i++) {
      const sid = (
        await made<{ id: string }>(start(W.s2.cookie, { activity: 'counting', level: 1 }))
      ).id;
      const right = await truth(sid);
      const before = await points(W.s2.cookie);
      await made(finish(W.s2.cookie, sid, right));
      gains.push((await points(W.s2.cookie)) - before);
    }
    expect(gains).toEqual([10, 10, 10, 0, 0]);
    const mine = await made<{ progress: { activity: string; attempts: number; best: number }[] }>(
      h.call('GET', '/literacy/mine', W.s2.cookie),
    );
    expect(mine.progress.find((p) => p.activity === 'counting')).toMatchObject({
      attempts: 5,
      best: 10,
    });
    const profile = await made<{ skills: { skill: string; answered: number; status: string }[] }>(
      h.call('GET', '/learning/me', W.s2.cookie),
    );
    expect(profile.skills.find((s) => s.skill === 'literacy.counting')).toMatchObject({
      answered: 50,
      status: 'mastered',
    });
  });

  it('counts a question left blank as wrong, and rejects activities that do not exist', async () => {
    const sid = (await made<{ id: string }>(start(W.s2.cookie, { activity: 'letters', level: 1 })))
      .id;
    const r = await made<{ score: number }>(finish(W.s2.cookie, sid, {}));
    expect(r.score).toBe(0);
    expect((await start(W.s2.cookie, { activity: 'juggling', level: 1 })).statusCode).toBe(400);
    expect((await start(W.s2.cookie, { activity: 'letters', level: 9 })).statusCode).toBe(400);
    expect((await start(W.teacher.cookie, { activity: 'letters', level: 1 })).statusCode).toBe(403);
  });

  it('offers the catalogue to anyone signed in', async () => {
    const c = await made<{ id: string }[]>(h.call('GET', '/literacy/catalog', W.s1.cookie));
    expect(c.map((a) => a.id)).toEqual([
      'letters',
      'phonics',
      'vocabulary',
      'reading',
      'counting',
      'numbers',
      'facts',
    ]);
    expect(
      (
        await h.app.inject({
          method: 'GET',
          url: '/v1/literacy/catalog',
          headers: { origin: 'http://localhost:3000' },
        })
      ).statusCode,
    ).toBe(401);
  });
});
