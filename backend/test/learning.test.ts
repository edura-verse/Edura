import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../src/modules/learning/application/rules.js';
import { harness } from './harness.js';
import { complete, lessonIn } from './learn-world.js';
import { buildWorld, made, OPTIONS, openQuiz, startAttempt, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;

const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform(
    { actor: 'test', action: 'test.fixture', reason: 'learning tests' },
    fn,
  ) as Promise<T>;
const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code;
interface Prof {
  student: { id: string; name: string };
  points: { total: number; thisWeek: number };
  streak: { days: number };
  today: { done: number; goal: number };
  badges: {
    earned: { name: string }[];
    next: { name: string; current: number; threshold: number }[];
  };
  trophies: Record<string, number>;
  skills: { skill: string; answered: number; accuracy: number; status: string }[];
  courses: { id: string; percent: number }[];
  recommended: { title: string }[];
  revisionsDue: number;
}
const me = (cookie: string) => made<Prof>(h.call('GET', '/learning/me', cookie));
const points = async (cookie: string) => (await me(cookie)).points.total;
const pkToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());

/** Four-or-more automatically marked questions that all practise one skill. */
const skillQuiz = (skill: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({
    ref: `s${i}`,
    type: 'mcq',
    prompt: `${skill} question ${i}`,
    body: { options: OPTIONS, correctId: 'b' },
    points: 1,
    skill,
  }));
const answerAll = async (
  cookie: string,
  quizId: string,
  ids: Record<string, string>,
  right: string[],
) => {
  const at = await startAttempt(h, cookie, quizId);
  const answers = Object.fromEntries(
    Object.entries(ids).map(([ref, qid]) => [qid, right.includes(ref) ? 'b' : 'a']),
  );
  await made(h.call('PUT', `/quizzes/my-attempts/${at}/answers`, cookie, { answers }));
  await made(h.call('POST', `/quizzes/my-attempts/${at}/submit`, cookie));
  return at;
};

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

describe('points', () => {
  it('rewards a finished lesson once, however often it is pressed, and counts the day', async () => {
    const { lesson } = await lessonIn(h, W, { title: 'Reward me' });
    const before = await me(W.s1.cookie);
    const first = await made<{ points: number }>(complete(h, W.s1.cookie, lesson));
    expect(first.points).toBe(5);
    for (let i = 0; i < 3; i++)
      expect((await made<{ points: number }>(complete(h, W.s1.cookie, lesson))).points).toBe(0);
    const after = await me(W.s1.cookie);
    expect(after.points.total - before.points.total).toBe(5);
    expect(after.today.done - before.today.done).toBe(1); // repeating did not fill the daily goal
    expect(after.today.goal).toBe(3);
    expect(after.streak.days).toBe(1);
  });

  it('rewards a quiz when it is submitted and again, by score, when results are published, never twice', async () => {
    const aid = await W.newAssessment('Points quiz');
    const { quizId, ids } = await openQuiz(h, W, aid, {}, skillQuiz('points', 2));
    const before = await points(W.s2.cookie);
    await answerAll(W.s2.cookie, quizId, ids, ['s0', 's1']); // full marks
    expect((await points(W.s2.cookie)) - before).toBe(10); // for taking it
    expect((await h.call('POST', `/assessments/${aid}/publish`, W.teacher.cookie)).statusCode).toBe(
      204,
    );
    await h.call('POST', `/assessments/${aid}/publish`, W.teacher.cookie); // pressing again changes nothing
    expect((await points(W.s2.cookie)) - before).toBe(20); // plus 10 for a score of 100%
    expect((await me(W.s2.cookie)).trophies.platinum).toBe(1);
  });

  it('cannot be raised by a student, a guardian, or by sending points from the browser', async () => {
    for (const cookie of [W.s1.cookie, W.s1.guardianCookie]) {
      expect(
        (
          await h.call('POST', '/learning/awards', cookie, {
            studentUserId: W.s1.userId,
            points: 50,
            note: 'cheat',
          })
        ).statusCode,
      ).toBe(403);
    }
    // There is no route that accepts points for a lesson, quiz or revision answer.
    const { lesson } = await lessonIn(h, W, { title: 'No cheating' });
    const before = await points(W.s1.cookie);
    await h.call('POST', `/content/mine/lessons/${lesson}/complete`, W.s1.cookie, { points: 9999 });
    expect((await points(W.s1.cookie)) - before).toBe(5);
  });
});

describe('teacher awards', () => {
  it('lets a teacher reward a student they teach, with a reason, and tells the student', async () => {
    const before = await points(W.s1.cookie);
    const r = await made<{ awarded: number }>(
      h.call('POST', '/learning/awards', W.teacher.cookie, {
        studentUserId: W.s1.userId,
        points: 10,
        note: 'Helped a classmate',
      }),
    );
    expect(r.awarded).toBe(10);
    expect((await points(W.s1.cookie)) - before).toBe(10);
    const inbox = await made<{ kind: string; body: string }[]>(
      h.call('GET', '/communications/notifications', W.s1.cookie),
    );
    expect(inbox.some((n) => n.kind === 'award' && n.body === 'Helped a classmate')).toBe(true);
    const audit = await asPlatform<{ rows: { n: number }[] }>((tx) =>
      tx.execute(
        sql`select count(*)::int as n from audit_log where action = 'learning.points_awarded' and institution_id = ${h.A.institutionId}`,
      ),
    );
    expect(audit.rows[0]?.n).toBeGreaterThanOrEqual(1);
  });

  it('limits an award, requires a reason, and keeps teachers to their own students', async () => {
    const award = (cookie: string, body: Record<string, unknown>) =>
      h.call('POST', '/learning/awards', cookie, body);
    expect(
      (await award(W.teacher.cookie, { studentUserId: W.s1.userId, points: 51, note: 'too many' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await award(W.teacher.cookie, { studentUserId: W.s1.userId, points: 0, note: 'none' }))
        .statusCode,
    ).toBe(400);
    expect(
      (await award(W.teacher.cookie, { studentUserId: W.s1.userId, points: 5, note: '' }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await award(W.otherTeacher.cookie, {
          studentUserId: W.s1.userId,
          points: 5,
          note: 'not mine',
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await award(W.teacher.cookie, {
          studentUserId: W.outsider.userId,
          points: 5,
          note: 'not in my course',
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await award(WB.teacher.cookie, {
          studentUserId: W.s1.userId,
          points: 5,
          note: 'other school',
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await award(h.adminA, {
          studentUserId: W.s2.userId,
          points: 5,
          note: 'Administrator award',
        })
      ).statusCode,
    ).toBe(200);
  });
});

describe('badges', () => {
  it('awards each badge once, from real activity, and notifies the student', async () => {
    const p = await me(W.s1.cookie);
    const names = p.badges.earned.map((b) => b.name);
    expect(names).toContain('First Steps');
    expect(new Set(names).size).toBe(names.length); // no duplicates
    const inbox = await made<{ kind: string; title: string }[]>(
      h.call('GET', '/communications/notifications', W.s1.cookie),
    );
    expect(
      inbox.filter((n) => n.kind === 'badge' && n.title === 'New badge: First Steps'),
    ).toHaveLength(1);
    // Badges not yet earned show how close the student is.
    const next = p.badges.next.find((b) => b.name === 'Bookworm');
    expect(next).toMatchObject({ threshold: 10 });
    expect(next?.current).toBeLessThan(10);
  });

  it('is administered by people who manage settings, with transparent rules', async () => {
    const mk = (cookie: string, body: Record<string, unknown>) =>
      h.call('POST', '/learning/badges', cookie, body);
    const body = {
      code: 'helper',
      name: 'Helper',
      description: 'Earn 1 point.',
      metric: 'points_total',
      threshold: 1,
    };
    for (const cookie of [W.s1.cookie, W.s1.guardianCookie, W.teacher.cookie])
      expect((await mk(cookie, body)).statusCode).toBe(403);
    expect((await mk(h.adminA, { ...body, metric: 'telepathy' })).statusCode).toBe(400);
    const { id } = await made<{ id: string }>(mk(h.adminA, body));
    expect((await mk(h.adminA, body)).statusCode).toBe(409); // the code is taken
    const catalog = await made<{ id: string; code: string; earned: number }[]>(
      h.call('GET', '/learning/badges', h.adminA),
    );
    expect(catalog.map((b) => b.code)).toContain('helper');
    expect(catalog.length).toBeGreaterThanOrEqual(10); // the standard badges plus this one
    // A student who qualifies gets it at their next learning event; a disabled badge is never given.
    await made(h.call('PATCH', `/learning/badges/${id}`, h.adminA, { active: false }));
    await made(
      h.call('POST', '/learning/awards', W.teacher.cookie, {
        studentUserId: W.s1.userId,
        points: 1,
        note: 'check',
      }),
    );
    expect((await me(W.s1.cookie)).badges.earned.map((b) => b.name)).not.toContain('Helper');
    await made(h.call('PATCH', `/learning/badges/${id}`, h.adminA, { active: true }));
    await made(
      h.call('POST', '/learning/awards', W.teacher.cookie, {
        studentUserId: W.s1.userId,
        points: 1,
        note: 'again',
      }),
    );
    expect((await me(W.s1.cookie)).badges.earned.map((b) => b.name)).toContain('Helper');
    // Another campus or school never sees this badge.
    expect(
      (await made<{ code: string }[]>(h.call('GET', '/learning/badges', WB.teacher.cookie))).map(
        (b) => b.code,
      ),
    ).not.toContain('helper');
  });
});

describe('mastery and recommendations', () => {
  it('labels skills by the documented rules and points a weak student to a lesson on that skill', async () => {
    const aid = await W.newAssessment('Fractions quiz');
    const { quizId, ids } = await openQuiz(h, W, aid, {}, skillQuiz('fractions', 4));
    await answerAll(W.s2.cookie, quizId, ids, ['s0']); // 1 of 4 right: 25%
    const a2 = await W.newAssessment('Decimals quiz');
    const q2 = await openQuiz(h, W, a2, {}, skillQuiz('decimals', 5));
    await answerAll(W.s2.cookie, q2.quizId, q2.ids, ['s0', 's1', 's2', 's3', 's4']); // 5 of 5

    const lesson = (await lessonIn(h, W, { title: 'Understanding fractions', skill: 'fractions' }))
      .lesson;
    await lessonIn(h, W, { title: 'Something else' });
    const p = await me(W.s2.cookie);
    expect(p.skills.find((s) => s.skill === 'fractions')).toMatchObject({
      answered: 4,
      accuracy: 25,
      status: 'weak',
    });
    expect(p.skills.find((s) => s.skill === 'decimals')).toMatchObject({
      answered: 5,
      accuracy: 100,
      status: 'mastered',
    });
    expect(p.recommended[0]?.title).toBe('Understanding fractions'); // the weak skill comes first
    // Finished lessons drop off the list.
    await complete(h, W.s2.cookie, lesson);
    expect((await me(W.s2.cookie)).recommended.map((r) => r.title)).not.toContain(
      'Understanding fractions',
    );
  });

  it('shows teachers who needs help and where the class is weak', async () => {
    const a = await made<{
      skillGaps: { skill: string; weakStudents: number; accuracy: number }[];
      needHelp: { userId: string; skills: string[] }[];
    }>(h.call('GET', `/learning/analytics/courses/${W.course.id}`, W.teacher.cookie));
    expect(a.skillGaps.find((s) => s.skill === 'fractions')).toMatchObject({
      weakStudents: 1,
      accuracy: 25,
    });
    expect(a.skillGaps[0]?.skill).toBe('fractions'); // weakest first
    expect(a.needHelp).toEqual([
      { userId: W.s2.userId, name: expect.any(String), skills: ['fractions'] },
    ]);
  });
});

describe('revision by spaced repetition', () => {
  let quizId: string;
  let ids: Record<string, string>;
  let aid: string;
  const due = () =>
    made<{ questionId: string; view: Record<string, unknown> }[]>(
      h.call('GET', '/learning/revise', W.s1.cookie),
    );
  const revise = (qid: string, answer: unknown) =>
    h.call('POST', `/learning/revise/${qid}`, W.s1.cookie, { answer });
  const setDue = (when: string) =>
    asPlatform((tx) =>
      tx.execute(
        sql`update review_items set due_on = ${when}::date where student_user_id = ${W.s1.userId}`,
      ),
    );

  beforeAll(async () => {
    aid = await W.newAssessment('Revision quiz');
    ({ quizId, ids } = await openQuiz(h, W, aid, {}, [
      {
        ref: 'm',
        type: 'mcq',
        prompt: 'Pick four',
        body: { options: OPTIONS, correctId: 'b' },
        points: 2,
        explanation: 'Four is right',
      },
      {
        ref: 'n',
        type: 'numeric',
        prompt: 'Seven plus one',
        body: { answer: 8, tolerance: 0 },
        points: 2,
      },
    ]));
    const at = await startAttempt(h, W.s1.cookie, quizId);
    await made(
      h.call('PUT', `/quizzes/my-attempts/${at}/answers`, W.s1.cookie, {
        answers: { [ids.m as string]: 'b', [ids.n as string]: '9' },
      }),
    );
    await made(h.call('POST', `/quizzes/my-attempts/${at}/submit`, W.s1.cookie));
  });

  it('schedules a first review for tomorrow, and offers nothing until the teacher has published', async () => {
    const items = await asPlatform<{ rows: { due_on: string; reps: number; lapses: number }[] }>(
      (tx) =>
        tx.execute(
          sql`select due_on::text, reps, lapses from review_items where student_user_id = ${W.s1.userId} and question_id in (${ids.m}, ${ids.n}) order by reps desc`,
        ),
    );
    expect(items.rows.map((r) => [r.due_on, r.reps, r.lapses])).toEqual([
      [addDays(pkToday(), 1), 1, 0],
      [addDays(pkToday(), 1), 0, 1],
    ]);
    await setDue(addDays(pkToday(), -1));
    expect(await due()).toEqual([]); // results not published: the answers stay private
    expect((await revise(ids.m as string, 'b')).statusCode).toBe(404);
    expect((await h.call('POST', `/assessments/${aid}/publish`, W.teacher.cookie)).statusCode).toBe(
      204,
    );
  });

  it('serves due questions without solutions, marks answers on the server, and reschedules by SM-2', async () => {
    const list = await due();
    expect(list.map((d) => d.questionId).sort()).toEqual([ids.m, ids.n].sort());
    expect(JSON.stringify(list)).not.toMatch(/correctId|accepted|"answer"/);

    const right = await made<{
      correct: boolean;
      points: number;
      nextDue: string;
      explanation: string;
      solution: unknown;
    }>(revise(ids.m as string, 'b'));
    expect(right).toMatchObject({ correct: true, points: 2, explanation: 'Four is right' });
    expect(right.nextDue).toBe(addDays(pkToday(), 6)); // 2nd correct in a row: six days
    expect(right.solution).toBeDefined(); // shown after answering, once results are public

    const wrong = await made<{ correct: boolean; nextDue: string }>(revise(ids.n as string, '7'));
    expect(wrong.correct).toBe(false);
    expect(wrong.nextDue).toBe(addDays(pkToday(), 1)); // a miss comes back tomorrow
    // Neither is due again today, so nothing is left to revise.
    expect(await due()).toEqual([]);
  });

  it('gives revision points once per question per day and rejects bad answers and other students’ questions', async () => {
    const before = await points(W.s1.cookie);
    await setDue(addDays(pkToday(), -1));
    expect((await made<{ points: number }>(revise(ids.m as string, 'b'))).points).toBe(0); // already rewarded today
    expect(await points(W.s1.cookie)).toBe(before);
    expect((await revise(ids.m as string, { nonsense: true })).statusCode).toBe(400);
    expect(
      (await h.call('POST', `/learning/revise/${ids.m}`, W.s2.cookie, { answer: 'b' })).statusCode,
    ).toBe(404); // s2 never answered it
    expect(
      (await h.call('POST', `/learning/revise/${ids.m}`, WB.s1.cookie, { answer: 'b' })).statusCode,
    ).toBe(404);
    expect((await h.call('GET', '/learning/revise', W.teacher.cookie)).statusCode).toBe(403);
    expect((await me(W.s1.cookie)).revisionsDue).toBeGreaterThanOrEqual(0);
  });
});

describe('leaderboards', () => {
  const board = (cookie: string, q: string) => h.call('GET', `/learning/leaderboard?${q}`, cookie);

  it('ranks the students of a course, only for people who may see it', async () => {
    const r = await made<{
      top: { userId: string; points: number; rank: number; you: boolean }[];
      you: { rank: number } | null;
    }>(board(W.s1.cookie, `scope=course&id=${W.course.id}`));
    expect(r.top.map((t) => t.userId)).toContain(W.s1.userId);
    expect(r.top.find((t) => t.userId === W.s1.userId)?.you).toBe(true);
    expect(r.top[0]?.points).toBeGreaterThanOrEqual(r.top[r.top.length - 1]?.points ?? 0); // sorted
    expect(r.you).not.toBeNull();
    expect((await board(W.outsider.cookie, `scope=course&id=${W.course.id}`)).statusCode).toBe(404);
    expect((await board(WB.s1.cookie, `scope=course&id=${W.course.id}`)).statusCode).toBe(404);
    expect((await board(W.s1.cookie, 'scope=course')).statusCode).toBe(400);
    expect((await board(W.s1.guardianCookie, 'scope=campus')).statusCode).toBe(403);
  });

  it('ranks a class, a lesson and an assessment, and a whole campus, week or all time', async () => {
    await asPlatform((tx) =>
      tx.execute(sql`
        insert into class_enrolments (institution_id, campus_id, session_id, class_id, student_user_id, status)
        select ${h.A.institutionId}, ${h.A.campusId}, (select id from academic_sessions where is_current and institution_id = ${h.A.institutionId} limit 1), ${W.klass.id}, ${W.s1.userId}, 'enrolled'`),
    );
    const cls = await made<{ top: { userId: string }[] }>(
      board(W.s1.cookie, `scope=class&id=${W.klass.id}`),
    );
    expect(cls.top.map((t) => t.userId)).toEqual([W.s1.userId]); // only the class's students
    expect((await board(W.s2.cookie, `scope=class&id=${W.klass.id}`)).statusCode).toBe(404); // not in that class
    expect((await board(W.teacher.cookie, `scope=class&id=${W.klass.id}`)).statusCode).toBe(200);

    const node = (
      await asPlatform<{ rows: { node_id: string }[] }>((tx) =>
        tx.execute(
          sql`select node_id from point_events where student_user_id = ${W.s1.userId} and node_id is not null limit 1`,
        ),
      )
    ).rows[0]?.node_id;
    expect(
      (await made<{ top: unknown[] }>(board(W.s1.cookie, `scope=lesson&id=${node}`))).top.length,
    ).toBeGreaterThan(0);
    const assessment = (
      await asPlatform<{ rows: { assessment_id: string }[] }>((tx) =>
        tx.execute(
          sql`select assessment_id from point_events where student_user_id = ${W.s2.userId} and assessment_id is not null limit 1`,
        ),
      )
    ).rows[0]?.assessment_id;
    expect(
      (await made<{ top: unknown[] }>(board(W.s2.cookie, `scope=assessment&id=${assessment}`))).top
        .length,
    ).toBeGreaterThan(0);

    const week = await made<{ top: { userId: string }[] }>(
      board(W.s1.cookie, 'scope=campus&period=week'),
    );
    expect(week.top.length).toBeGreaterThanOrEqual(2);
    // Old points drop out of the weekly board but stay in the all-time one.
    await asPlatform((tx) =>
      tx.execute(
        sql`update point_events set created_at = now() - interval '30 days' where student_user_id = ${W.s2.userId}`,
      ),
    );
    const w2 = await made<{ top: { userId: string }[] }>(
      board(W.s1.cookie, 'scope=campus&period=week'),
    );
    expect(w2.top.map((t) => t.userId)).not.toContain(W.s2.userId);
    expect(
      (
        await made<{ top: { userId: string }[] }>(board(W.s1.cookie, 'scope=campus&period=all'))
      ).top.map((t) => t.userId),
    ).toContain(W.s2.userId);
    // Another school's board holds only its own students.
    const theirs = await made<{ top: { userId: string }[] }>(board(WB.s1.cookie, 'scope=campus'));
    expect(theirs.top.map((t) => t.userId)).not.toContain(W.s1.userId);
  });
});

describe('streaks follow the school’s own days', () => {
  it('records the day in the school’s time zone and breaks the streak after a missed day', async () => {
    const zone = 'Pacific/Kiritimati'; // UTC+14: its date is often a day ahead of Pakistan's
    await made(h.call('PUT', '/settings', h.adminA, { timezone: zone }));
    await asPlatform((tx) =>
      tx.execute(sql`delete from student_activity where student_user_id = ${W.outsider.userId}`),
    );
    // Use a student who is in a course so a lesson can be completed.
    await asPlatform((tx) =>
      tx.execute(sql`delete from student_activity where student_user_id = ${W.s2.userId}`),
    );
    const { lesson } = await lessonIn(h, W, { title: 'Zone lesson' });
    await complete(h, W.s2.cookie, lesson);
    const day = (
      await asPlatform<{ rows: { d: string }[] }>((tx) =>
        tx.execute(sql`select (now() at time zone ${zone})::date::text as d`),
      )
    ).rows[0]?.d as string;
    const rows = await asPlatform<{ rows: { d: string }[] }>((tx) =>
      tx.execute(
        sql`select day::text as d from student_activity where student_user_id = ${W.s2.userId}`,
      ),
    );
    expect(rows.rows.map((r) => r.d)).toEqual([day]); // the school's date, not UTC's or Pakistan's
    expect((await me(W.s2.cookie)).streak.days).toBe(1);

    const put = (d: string) =>
      asPlatform((tx) =>
        tx.execute(
          sql`insert into student_activity (institution_id, campus_id, student_user_id, day, events) values (${h.A.institutionId}, ${h.A.campusId}, ${W.s2.userId}, ${d}::date, 1) on conflict do nothing`,
        ),
      );
    await put(addDays(day, -1));
    await put(addDays(day, -2));
    expect((await me(W.s2.cookie)).streak.days).toBe(3);
    await asPlatform((tx) =>
      tx.execute(
        sql`delete from student_activity where student_user_id = ${W.s2.userId} and day = ${addDays(day, -1)}::date`,
      ),
    );
    expect((await me(W.s2.cookie)).streak.days).toBe(1); // yesterday was missed
    await made(h.call('PUT', '/settings', h.adminA, { timezone: 'Asia/Karachi' }));
  });
});

describe('who can open a student’s learning profile', () => {
  const view = (cookie: string, id: string) => h.call('GET', `/learning/students/${id}`, cookie);
  it('allows the student, their guardian, their teacher and staff who manage people', async () => {
    for (const [who, cookie] of [
      ['their guardian', W.s1.guardianCookie],
      ['their teacher', W.teacher.cookie],
      ['an administrator', h.adminA],
    ] as const) {
      const r = await view(cookie, W.s1.userId);
      expect(r.statusCode, who).toBe(200);
      expect((r.json() as Prof).student.id).toBe(W.s1.userId);
    }
  });
  it('refuses everyone else, as "not found" or "forbidden"', async () => {
    expect((await view(W.s2.guardianCookie, W.s1.userId)).statusCode).toBe(404); // someone else's child
    expect((await view(W.otherTeacher.cookie, W.s1.userId)).statusCode).toBe(404); // does not teach them
    expect((await view(WB.teacher.cookie, W.s1.userId)).statusCode).toBe(404);
    expect((await view(h.adminB, W.s1.userId)).statusCode).toBe(404);
    expect((await view(W.s2.cookie, W.s1.userId)).statusCode).toBe(403); // students use /learning/me
    expect(
      (
        await h.app.inject({
          method: 'GET',
          url: `/v1/learning/students/${W.s1.userId}`,
          headers: { origin: 'http://localhost:3000' },
        })
      ).statusCode,
    ).toBe(401);
  });
});

describe('analytics', () => {
  it('reports a course from real activity: learners, lessons, time, quizzes and accuracy', async () => {
    // Give s1 some reading time on a lesson.
    const { lesson } = await lessonIn(h, W, { title: 'Analytics lesson' });
    await complete(h, W.s1.cookie, lesson);
    await h.call('POST', `/content/mine/lessons/${lesson}/ping`, W.s1.cookie, { seconds: 1 });
    await asPlatform((tx) =>
      tx.execute(
        sql`update lesson_progress set last_seen_at = now() - interval '5 minutes' where node_id = ${lesson}`,
      ),
    );
    await h.call('POST', `/content/mine/lessons/${lesson}/ping`, W.s1.cookie, { seconds: 60 });

    const a = await made<{
      learners: { enrolled: number; active: number; inactive: unknown[] };
      lessons: { id: string; completed: number; percent: number }[];
      completion: number;
      learningTime: { totalMinutes: number };
      quizzes: { title: string; started: number; averagePercent: number | null }[];
      accuracyTrend: { weekOf: string; accuracy: number }[];
      engagement: { onAStreak: number };
      leaderboard: unknown[];
    }>(h.call('GET', `/learning/analytics/courses/${W.course.id}`, W.teacher.cookie));
    expect(a.learners.enrolled).toBe(2);
    expect(a.learners.active).toBeGreaterThanOrEqual(1);
    expect(a.learners.active + a.learners.inactive.length).toBe(2);
    expect(a.lessons.find((l) => l.id === lesson)).toMatchObject({ completed: 1, percent: 50 });
    expect(a.completion).toBeGreaterThan(0);
    expect(a.learningTime.totalMinutes).toBeGreaterThanOrEqual(1);
    expect(a.quizzes.find((q) => q.title === 'Fractions quiz')).toMatchObject({
      started: 1,
      averagePercent: 25,
    });
    expect(a.accuracyTrend.length).toBeGreaterThan(0);
    expect(a.leaderboard.length).toBeGreaterThan(0);
  });

  it('keeps course analytics to the course’s teacher or an administrator', async () => {
    for (const [who, cookie, expected] of [
      ['another teacher', W.otherTeacher.cookie, 404],
      ['another school', WB.teacher.cookie, 404],
      ['a student', W.s1.cookie, 403],
      ['a guardian', W.s1.guardianCookie, 403],
      ['an administrator', h.adminA, 200],
    ] as const) {
      expect(
        (await h.call('GET', `/learning/analytics/courses/${W.course.id}`, cookie)).statusCode,
        who,
      ).toBe(expected);
    }
  });

  it('gives each teacher an overview of their own courses and an administrator all of them', async () => {
    const mine = await made<{
      totals: { courses: number; enrollments: number };
      courses: { id: string; enrolled: number; lessonCompletion: number }[];
    }>(h.call('GET', '/learning/analytics/overview', W.teacher.cookie));
    expect(mine.courses.map((c) => c.id)).toEqual([W.course.id]);
    expect(mine.courses[0]?.enrolled).toBe(2);
    expect(mine.totals.enrollments).toBe(2);
    const none = await made<{ courses: unknown[] }>(
      h.call('GET', '/learning/analytics/overview', W.otherTeacher.cookie),
    );
    expect(none.courses).toEqual([]);
    const all = await made<{ courses: { id: string }[] }>(
      h.call('GET', '/learning/analytics/overview', h.adminA),
    );
    expect(all.courses.map((c) => c.id)).toContain(W.course.id);
    expect(
      (
        await made<{ courses: { id: string }[] }>(
          h.call('GET', '/learning/analytics/overview', h.adminB),
        )
      ).courses.map((c) => c.id),
    ).not.toContain(W.course.id);
  });

  it('gives a guardian a summary of each linked child, with published results only', async () => {
    const kids = await made<(Prof & { recentQuizzes: { title: string; percent: number }[] })[]>(
      h.call('GET', '/learning/children', W.s1.guardianCookie),
    );
    expect(kids).toHaveLength(1);
    expect(kids[0]?.student.id).toBe(W.s1.userId);
    expect(kids[0]?.points.total).toBeGreaterThan(0);
    expect(kids[0]?.recentQuizzes.map((q) => q.title)).toContain('Revision quiz'); // published
    const other = await made<(Prof & { recentQuizzes: unknown[] })[]>(
      h.call('GET', '/learning/children', W.s2.guardianCookie),
    );
    expect(other).toHaveLength(1);
    expect(other[0]?.student.id).toBe(W.s2.userId);
    for (const cookie of [W.s1.cookie, W.teacher.cookie])
      expect((await h.call('GET', '/learning/children', cookie)).statusCode).toBe(403);
  });
});
