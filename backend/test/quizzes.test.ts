import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { addCampus } from './fixtures.js';
import { harness } from './harness.js';
import {
  buildWorld,
  made,
  OPTIONS,
  openQuiz,
  SETTINGS,
  startAttempt,
  type World,
} from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World; // organization A
let WB: World; // organization B

const BIG = '1000000';
beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: BIG,
    RATE_LIMIT_USER_PER_MINUTE: BIG,
    RATE_LIMIT_TENANT_PER_MINUTE: BIG,
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  WB = await buildWorld(h, h.adminB, h.B.slug);
}, 240_000);
afterAll(async () => {
  await h.close();
});

const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code;
const put = (ids: Record<string, string>, map: Record<string, unknown>) => ({
  answers: Object.fromEntries(Object.entries(map).map(([ref, v]) => [ids[ref], v])),
});
/** Runs SQL as the audited platform role (fixtures only: moving clocks, counting rows). */
const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform(
    { actor: 'test', action: 'test.fixture', reason: 'quiz tests' },
    fn,
  ) as Promise<T>;
const expire = (attemptId: string) =>
  asPlatform((tx) =>
    tx.execute(
      sql`update quiz_attempts set due_at = now() - interval '1 hour' where id = ${attemptId}`,
    ),
  );

/** A small quiz made only of automatically marked questions (4 points). */
const AUTO = [
  {
    ref: 'm',
    type: 'mcq',
    prompt: 'Pick four',
    body: { options: OPTIONS, correctId: 'b' },
    points: 2,
  },
  {
    ref: 'n',
    type: 'numeric',
    prompt: 'Seven plus one',
    body: { answer: 8, tolerance: 0 },
    points: 2,
  },
] as const;

describe('teacher builds a quiz', () => {
  it('creates settings and questions, totals the marks, opens it, and students are notified', async () => {
    const aid = await W.newAssessment('Build quiz');
    const { quizId } = await openQuiz(h, W, aid);
    const got = await made<{
      assessment: { totalMarks: number };
      quiz: { status: string };
      questions: unknown[];
    }>(h.call('GET', `/quizzes/by-assessment/${aid}`, W.teacher.cookie));
    expect(got.quiz.status).toBe('live');
    expect(got.questions).toHaveLength(6);
    expect(got.assessment.totalMarks).toBe(13); // 2 + 3 + 5 + 2 + 1, the passage adds nothing
    const inbox = await made<{ kind: string; link: string | null }[]>(
      h.call('GET', '/communications/notifications', W.s1.cookie),
    );
    expect(inbox.some((n) => n.kind === 'quiz' && n.link === `/quizzes/${quizId}`)).toBe(true);
    const outsiderInbox = await made<{ kind: string }[]>(
      h.call('GET', '/communications/notifications', W.outsider.cookie),
    );
    expect(outsiderInbox.some((n) => n.kind === 'quiz')).toBe(false);
  });

  it('refuses a quiz on an assignment, an empty quiz, and invalid questions', async () => {
    const asg = await W.newAssessment('Just an assignment', 'assignment');
    const r1 = await h.call(
      'PUT',
      `/quizzes/by-assessment/${asg}/settings`,
      W.teacher.cookie,
      SETTINGS,
    );
    expect(r1.statusCode).toBe(400);
    expect(code(r1)).toBe('QUIZ_NOT_A_QUIZ');

    const aid = await W.newAssessment('Empty quiz');
    await made(h.call('PUT', `/quizzes/by-assessment/${aid}/settings`, W.teacher.cookie, SETTINGS));
    const live = await h.call('POST', `/quizzes/by-assessment/${aid}/go-live`, W.teacher.cookie);
    expect(live.statusCode).toBe(400);
    expect(code(live)).toBe('QUIZ_INVALID');

    const bad = (questions: unknown[]) =>
      h.call('PUT', `/quizzes/by-assessment/${aid}/questions`, W.teacher.cookie, { questions });
    const wrongCorrect = await bad([
      {
        ref: 'a',
        type: 'mcq',
        prompt: 'x',
        body: { options: OPTIONS, correctId: 'zzz' },
        points: 1,
      },
    ]);
    expect(wrongCorrect.statusCode).toBe(400);
    expect(code(wrongCorrect)).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(wrongCorrect.json())).toContain('questions.0.body');
    const lonelyPassage = await bad([
      { ref: 'p', type: 'passage', prompt: 'p', body: { text: 'hi' }, points: 0 },
    ]);
    expect(lonelyPassage.statusCode).toBe(400);
    const orphan = await bad([
      {
        ref: 'a',
        parentRef: 'nope',
        type: 'true_false',
        prompt: 'x',
        body: { correct: true },
        points: 1,
      },
    ]);
    expect(orphan.statusCode).toBe(400);
    const noPoints = await bad([
      { ref: 'a', type: 'true_false', prompt: 'x', body: { correct: true }, points: 0 },
    ]);
    expect(noPoints.statusCode).toBe(400);
  });

  it('keeps a draft invisible to students', async () => {
    const aid = await W.newAssessment('Draft quiz');
    await made(h.call('PUT', `/quizzes/by-assessment/${aid}/settings`, W.teacher.cookie, SETTINGS));
    await made(
      h.call('PUT', `/quizzes/by-assessment/${aid}/questions`, W.teacher.cookie, {
        questions: AUTO,
      }),
    );
    const quizId = (
      await made<{ quiz: { id: string } }>(
        h.call('GET', `/quizzes/by-assessment/${aid}`, W.teacher.cookie),
      )
    ).quiz.id;
    const mine = await made<{ id: string }[]>(h.call('GET', '/quizzes/mine', W.s1.cookie));
    expect(mine.some((q) => q.id === quizId)).toBe(false);
    expect((await h.call('GET', `/quizzes/mine/${quizId}`, W.s1.cookie)).statusCode).toBe(404);
    expect((await h.call('POST', `/quizzes/mine/${quizId}/start`, W.s1.cookie)).statusCode).toBe(
      404,
    );
  });

  it('locks the questions once a student has attempted', async () => {
    const aid = await W.newAssessment('Locked quiz');
    const { quizId } = await openQuiz(h, W, aid, {}, AUTO);
    await startAttempt(h, W.s1.cookie, quizId);
    const r = await h.call('PUT', `/quizzes/by-assessment/${aid}/questions`, W.teacher.cookie, {
      questions: AUTO,
    });
    expect(r.statusCode).toBe(409);
    expect(code(r)).toBe('QUIZ_HAS_ATTEMPTS');
  });
});

describe('a student takes the quiz end to end', () => {
  let aid: string;
  let quizId: string;
  let ids: Record<string, string>;
  let attemptId: string;

  beforeAll(async () => {
    aid = await W.newAssessment('Flow quiz');
    ({ quizId, ids } = await openQuiz(h, W, aid));
  });

  it('shows the quiz to enrolled students only', async () => {
    const mine = await made<{ id: string; attemptsUsed: number }[]>(
      h.call('GET', '/quizzes/mine', W.s1.cookie),
    );
    expect(mine.find((q) => q.id === quizId)?.attemptsUsed).toBe(0);
    const outsider = await made<{ id: string }[]>(
      h.call('GET', '/quizzes/mine', W.outsider.cookie),
    );
    expect(outsider.some((q) => q.id === quizId)).toBe(false);
    expect(
      (await h.call('POST', `/quizzes/mine/${quizId}/start`, W.outsider.cookie)).statusCode,
    ).toBe(404);
  });

  it('starts an attempt that carries no solutions', async () => {
    attemptId = await startAttempt(h, W.s1.cookie, quizId);
    const view = await made<{ mode: string; questions: { id: string; type: string }[] }>(
      h.call('GET', `/quizzes/my-attempts/${attemptId}`, W.s1.cookie),
    );
    expect(view.mode).toBe('take');
    expect(view.questions).toHaveLength(6);
    const text = JSON.stringify(view);
    for (const secret of [
      'correctId',
      'accepted',
      'rubric',
      'explanation',
      'Two and two',
      'Divisible only',
    ]) {
      expect(text, `leaked ${secret}`).not.toContain(secret);
    }
  });

  it('saves answers as the student goes, rejects malformed ones, and can clear one', async () => {
    await made(
      h.call(
        'PUT',
        `/quizzes/my-attempts/${attemptId}/answers`,
        W.s1.cookie,
        put(ids, { q1: 'b', q2: '12', q4: 'paris' }),
      ),
    );
    const back = await made<{ answers: Record<string, unknown> }>(
      h.call('GET', `/quizzes/my-attempts/${attemptId}`, W.s1.cookie),
    );
    expect(back.answers[ids.q1 as string]).toBe('b');
    expect(back.answers[ids.q2 as string]).toBe('12');

    const wrongShape = await h.call(
      'PUT',
      `/quizzes/my-attempts/${attemptId}/answers`,
      W.s1.cookie,
      put(ids, { q1: 5 }),
    );
    expect(wrongShape.statusCode).toBe(400);
    expect(code(wrongShape)).toBe('VALIDATION_FAILED');
    const unknown = await h.call('PUT', `/quizzes/my-attempts/${attemptId}/answers`, W.s1.cookie, {
      answers: { [randomUUID()]: 'x' },
    });
    expect(unknown.statusCode).toBe(400);
    const passage = await h.call(
      'PUT',
      `/quizzes/my-attempts/${attemptId}/answers`,
      W.s1.cookie,
      put(ids, { p1: 'x' }),
    );
    expect(passage.statusCode).toBe(400);

    await made(
      h.call(
        'PUT',
        `/quizzes/my-attempts/${attemptId}/answers`,
        W.s1.cookie,
        put(ids, { q1: null }),
      ),
    );
    const cleared = await made<{ answers: Record<string, unknown> }>(
      h.call('GET', `/quizzes/my-attempts/${attemptId}`, W.s1.cookie),
    );
    expect(cleared.answers[ids.q1 as string]).toBeUndefined();
    await made(
      h.call(
        'PUT',
        `/quizzes/my-attempts/${attemptId}/answers`,
        W.s1.cookie,
        put(ids, { q1: 'b', q3: 'A prime has two factors.', q5: true }),
      ),
    );
  });

  it('keeps another student out of this attempt, whatever they try', async () => {
    for (const [method, path, body] of [
      ['GET', `/quizzes/my-attempts/${attemptId}`, undefined],
      ['PUT', `/quizzes/my-attempts/${attemptId}/answers`, put(ids, { q1: 'a' })],
      ['POST', `/quizzes/my-attempts/${attemptId}/submit`, undefined],
    ] as const) {
      const r = await h.call(method, path, W.s2.cookie, body);
      expect(r.statusCode, `${method} ${path}`).toBe(404);
    }
    // And a student from another organization.
    expect(
      (await h.call('GET', `/quizzes/my-attempts/${attemptId}`, WB.s1.cookie)).statusCode,
    ).toBe(404);
  });

  it('submits once: marks the objective questions and holds the long answer for the teacher', async () => {
    const first = await made<{ status: string; submitReason: string }>(
      h.call('POST', `/quizzes/my-attempts/${attemptId}/submit`, W.s1.cookie),
    );
    expect(first.status).toBe('submitted'); // the long answer is waiting
    expect(first.submitReason).toBe('student');
    const again = await made<{ status: string }>(
      h.call('POST', `/quizzes/my-attempts/${attemptId}/submit`, W.s1.cookie),
    );
    expect(again.status).toBe('submitted'); // idempotent, not an error

    const late = await h.call(
      'PUT',
      `/quizzes/my-attempts/${attemptId}/answers`,
      W.s1.cookie,
      put(ids, { q1: 'a' }),
    );
    expect(late.statusCode).toBe(409);
    expect(code(late)).toBe('QUIZ_ATTEMPT_CLOSED');

    const more = await h.call('POST', `/quizzes/mine/${quizId}/start`, W.s1.cookie);
    expect(more.statusCode).toBe(409);
    expect(code(more)).toBe('QUIZ_NO_ATTEMPTS_LEFT');

    // The student sees that it arrived, and no score or marking before publish.
    const waiting = await made<Record<string, unknown>>(
      h.call('GET', `/quizzes/my-attempts/${attemptId}`, W.s1.cookie),
    );
    expect(waiting.mode).toBe('waiting');
    expect(JSON.stringify(waiting)).not.toMatch(/"score"|"awarded"/);
  });

  it('shows the teacher the answers, the auto marks and what still needs marking', async () => {
    const list = await made<{
      attempts: { id: string; status: string; pendingManual: number; score: number }[];
      notStarted: { userId: string }[];
    }>(h.call('GET', `/quizzes/by-assessment/${aid}/attempts`, W.teacher.cookie));
    const row = list.attempts.find((a) => a.id === attemptId);
    expect(row).toMatchObject({ status: 'submitted', pendingManual: 1, score: 7 }); // 2 + 3 + 2 + 0
    expect(list.notStarted.map((n) => n.userId)).toContain(W.s2.userId);

    const rev = await made<{
      questions: { id: string; awarded: number | null; answer: unknown; body: unknown }[];
    }>(h.call('GET', `/quizzes/attempts/${attemptId}`, W.teacher.cookie));
    const byId = new Map(rev.questions.map((q) => [q.id, q]));
    expect(byId.get(ids.q1 as string)?.awarded).toBe(2);
    expect(byId.get(ids.q3 as string)?.awarded).toBeNull(); // waiting
    expect(byId.get(ids.q3 as string)?.answer).toBe('A prime has two factors.');
    expect(byId.get(ids.q5 as string)?.awarded).toBe(0); // answered true; the right answer is false
  });

  it('refuses to publish while an answer is unmarked, then publishes after the teacher marks it', async () => {
    const blocked = await h.call('POST', `/assessments/${aid}/publish`, W.teacher.cookie);
    expect(blocked.statusCode).toBe(409);
    expect(code(blocked)).toBe('QUIZ_PENDING_REVIEW');

    const tooMany = await h.call('PUT', `/quizzes/attempts/${attemptId}/marks`, W.teacher.cookie, {
      marks: [{ questionId: ids.q3, points: 6 }],
    });
    expect(tooMany.statusCode).toBe(400); // the question is worth 5

    const marked = await made<{ score: number; pendingManual: number }>(
      h.call('PUT', `/quizzes/attempts/${attemptId}/marks`, W.teacher.cookie, {
        marks: [{ questionId: ids.q3, points: 4, feedback: 'Good, mention that 1 is not prime.' }],
        feedback: 'Well done.',
      }),
    );
    expect(marked).toEqual({ score: 11, pendingManual: 0 });

    // Nothing is visible to the student or guardian before publish.
    expect(
      (await made<unknown[]>(h.call('GET', '/me/results', W.s1.cookie))).some(
        (r) => (r as { id: string }).id === aid,
      ),
    ).toBe(false);
    expect(
      (await made<unknown[]>(h.call('GET', '/me/results', W.s1.guardianCookie))).some(
        (r) => (r as { id: string }).id === aid,
      ),
    ).toBe(false);

    const res = await h.call('POST', `/assessments/${aid}/publish`, W.teacher.cookie);
    expect(res.statusCode).toBe(204);
    const results = await made<{ id: string; marks: number; totalMarks: number }[]>(
      h.call('GET', '/me/results', W.s1.cookie),
    );
    expect(results.find((r) => r.id === aid)).toMatchObject({ marks: 11, totalMarks: 13 });
  });

  it('shows the published review to the student and the mark to the guardian, and only that guardian', async () => {
    const review = await made<{
      mode: string;
      score: number;
      feedback: string;
      questions: { id: string; awarded: number; solution?: unknown; feedback: string | null }[];
    }>(h.call('GET', `/quizzes/my-attempts/${attemptId}`, W.s1.cookie));
    expect(review.mode).toBe('review');
    expect(review.score).toBe(11);
    expect(review.feedback).toBe('Well done.');
    const q3 = review.questions.find((q) => q.id === ids.q3);
    expect(q3).toMatchObject({ awarded: 4, feedback: 'Good, mention that 1 is not prime.' });
    expect(review.questions.find((q) => q.id === ids.q1)?.solution).toBeDefined(); // showAnswers is on

    const asGuardian = await made<{ id: string; marks: number; studentName: string }[]>(
      h.call('GET', '/me/results', W.s1.guardianCookie),
    );
    expect(asGuardian.find((r) => r.id === aid)?.marks).toBe(11);
    const otherGuardian = await made<{ id: string }[]>(
      h.call('GET', '/me/results', W.s2.guardianCookie),
    );
    expect(otherGuardian.some((r) => r.id === aid)).toBe(false);
    // A published result can no longer be marked or reopened.
    const remark = await h.call('PUT', `/quizzes/attempts/${attemptId}/marks`, W.teacher.cookie, {
      marks: [{ questionId: ids.q3, points: 5 }],
    });
    expect(remark.statusCode).toBe(409);
    expect(code(remark)).toBe('ASSESSMENT_PUBLISHED');
  });

  it('hides the solutions when the teacher chose not to show them', async () => {
    const a2 = await W.newAssessment('No-answers quiz');
    const q = await openQuiz(h, W, a2, { showAnswers: false }, AUTO);
    const at = await startAttempt(h, W.s1.cookie, q.quizId);
    await made(
      h.call(
        'PUT',
        `/quizzes/my-attempts/${at}/answers`,
        W.s1.cookie,
        put(q.ids, { m: 'b', n: '8' }),
      ),
    );
    await made(h.call('POST', `/quizzes/my-attempts/${at}/submit`, W.s1.cookie));
    expect((await h.call('POST', `/assessments/${a2}/publish`, W.teacher.cookie)).statusCode).toBe(
      204,
    );
    const review = await made<{ score: number; questions: Record<string, unknown>[] }>(
      h.call('GET', `/quizzes/my-attempts/${at}`, W.s1.cookie),
    );
    expect(review.score).toBe(4);
    expect(JSON.stringify(review)).not.toMatch(/"solution"|"explanation"|correctId/);
  });
});

describe('time, attempts and interruptions', () => {
  it('lets two simultaneous starts create exactly one attempt', async () => {
    const aid = await W.newAssessment('Double click');
    const { quizId } = await openQuiz(h, W, aid, {}, AUTO);
    // Ten at once: a click that lands while another one commits must resume, never be refused.
    const ids = await Promise.all(
      Array.from({ length: 10 }, () => startAttempt(h, W.s1.cookie, quizId)),
    );
    expect(new Set(ids).size).toBe(1);
    const n = await asPlatform<{ rows: { n: number }[] }>((tx) =>
      tx.execute(sql`select count(*)::int as n from quiz_attempts where quiz_id = ${quizId}`),
    );
    expect(n.rows[0]?.n).toBe(1);
  });

  it('resumes the open attempt with the same order, and shuffles per student, not per request', async () => {
    const aid = await W.newAssessment('Shuffle quiz');
    const many = Array.from({ length: 8 }, (_, i) => ({
      ref: `t${i}`,
      type: 'true_false',
      prompt: `Statement ${i}`,
      body: { correct: true },
      points: 1,
    }));
    const { quizId } = await openQuiz(h, W, aid, { shuffleQuestions: true }, many);
    const at = await startAttempt(h, W.s1.cookie, quizId);
    const order = async () =>
      (
        await made<{ questions: { prompt: string }[] }>(
          h.call('GET', `/quizzes/my-attempts/${at}`, W.s1.cookie),
        )
      ).questions.map((q) => q.prompt);
    const first = await order();
    expect(await order()).toEqual(first); // stable across reloads
    expect(await startAttempt(h, W.s1.cookie, quizId)).toBe(at); // resume, not a new attempt
    expect([...first].sort()).toEqual(many.map((q) => q.prompt).sort());
  });

  it('gives the countdown timestamps every browser can parse, matching the time limit', async () => {
    const aid = await W.newAssessment('Clock quiz');
    const { quizId } = await openQuiz(h, W, aid, { durationMinutes: 30 }, AUTO);
    const at = await startAttempt(h, W.s1.cookie, quizId);
    const v = await made<{ serverNow: string; attempt: { dueAt: string; startedAt: string } }>(
      h.call('GET', `/quizzes/my-attempts/${at}`, W.s1.cookie),
    );
    for (const t of [v.serverNow, v.attempt.dueAt, v.attempt.startedAt]) {
      expect(t).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/); // ISO 8601
      expect(Number.isNaN(Date.parse(t)), t).toBe(false);
    }
    const left = Date.parse(v.attempt.dueAt) - Date.parse(v.serverNow);
    expect(left).toBeGreaterThan(29 * 60_000);
    expect(left).toBeLessThanOrEqual(30 * 60_000);
  });

  it('ends an attempt whose time ran out: keeps and marks what was saved, refuses later saves', async () => {
    const aid = await W.newAssessment('Timed quiz');
    const { quizId, ids } = await openQuiz(h, W, aid, { durationMinutes: 30 }, AUTO);
    const at = await startAttempt(h, W.s1.cookie, quizId);
    await made(
      h.call('PUT', `/quizzes/my-attempts/${at}/answers`, W.s1.cookie, put(ids, { m: 'b' })),
    );
    await expire(at);
    const late = await h.call(
      'PUT',
      `/quizzes/my-attempts/${at}/answers`,
      W.s1.cookie,
      put(ids, { n: '8' }),
    );
    expect(late.statusCode).toBe(409);
    expect(code(late)).toBe('QUIZ_ATTEMPT_CLOSED');
    // The closure survived the refused request: the saved answer was marked, the late one is gone.
    const rev = await made<{
      attempt: { status: string; score: number | null; submitReason: string };
      questions: { id: string; awarded: number | null }[];
    }>(h.call('GET', `/quizzes/attempts/${at}`, W.teacher.cookie));
    expect(rev.attempt).toMatchObject({ status: 'graded', score: 2, submitReason: 'timeout' });
    expect(rev.questions.find((q) => q.id === ids.n)?.awarded).toBe(0);
  });

  it('closes an abandoned attempt the next time anyone looks', async () => {
    const aid = await W.newAssessment('Abandoned quiz');
    const { quizId, ids } = await openQuiz(h, W, aid, { durationMinutes: 10 }, AUTO);
    const at = await startAttempt(h, W.s2.cookie, quizId);
    await made(
      h.call('PUT', `/quizzes/my-attempts/${at}/answers`, W.s2.cookie, put(ids, { n: '8' })),
    );
    await expire(at); // the student closed the browser and never came back
    const list = await made<{
      attempts: { id: string; status: string; score: number; submitReason: string }[];
    }>(h.call('GET', `/quizzes/by-assessment/${aid}/attempts`, W.teacher.cookie));
    expect(list.attempts.find((a) => a.id === at)).toMatchObject({
      status: 'graded',
      score: 2,
      submitReason: 'timeout',
    });
  });

  it('respects the opening and closing times', async () => {
    const aid = await W.newAssessment('Scheduled quiz');
    const soon = new Date(Date.now() + 3_600_000).toISOString();
    const { quizId } = await openQuiz(h, W, aid, { opensAt: soon }, AUTO);
    const early = await h.call('POST', `/quizzes/mine/${quizId}/start`, W.s1.cookie);
    expect(early.statusCode).toBe(409);
    expect(code(early)).toBe('QUIZ_NOT_OPEN');
    await asPlatform((tx) =>
      tx.execute(
        sql`update quizzes set opens_at = now() - interval '2 hours', closes_at = now() - interval '1 hour' where id = ${quizId}`,
      ),
    );
    const after = await h.call('POST', `/quizzes/mine/${quizId}/start`, W.s1.cookie);
    expect(after.statusCode).toBe(409);
    expect(code(after)).toBe('QUIZ_NOT_OPEN');
  });

  it('counts the best attempt when the quiz allows two and scores the highest', async () => {
    const aid = await W.newAssessment('Two tries');
    const { quizId, ids } = await openQuiz(h, W, aid, { maxAttempts: 2, scoring: 'highest' }, AUTO);
    const a1 = await startAttempt(h, W.s1.cookie, quizId);
    await made(
      h.call(
        'PUT',
        `/quizzes/my-attempts/${a1}/answers`,
        W.s1.cookie,
        put(ids, { m: 'b', n: '8' }),
      ),
    );
    await made(h.call('POST', `/quizzes/my-attempts/${a1}/submit`, W.s1.cookie));
    const a2 = await startAttempt(h, W.s1.cookie, quizId);
    expect(a2).not.toBe(a1);
    await made(
      h.call('PUT', `/quizzes/my-attempts/${a2}/answers`, W.s1.cookie, put(ids, { m: 'a' })),
    );
    await made(h.call('POST', `/quizzes/my-attempts/${a2}/submit`, W.s1.cookie));
    expect((await h.call('POST', `/quizzes/mine/${quizId}/start`, W.s1.cookie)).statusCode).toBe(
      409,
    );
    expect((await h.call('POST', `/assessments/${aid}/publish`, W.teacher.cookie)).statusCode).toBe(
      204,
    );
    const res = await made<{ id: string; marks: number }[]>(
      h.call('GET', '/me/results', W.s1.cookie),
    );
    expect(res.find((r) => r.id === aid)?.marks).toBe(4); // the first attempt, not the weaker second one
  });

  it('will not publish while a student is still part-way through', async () => {
    const aid = await W.newAssessment('Still going');
    const { quizId } = await openQuiz(h, W, aid, { durationMinutes: 60 }, AUTO);
    await startAttempt(h, W.s1.cookie, quizId);
    const r = await h.call('POST', `/assessments/${aid}/publish`, W.teacher.cookie);
    expect(r.statusCode).toBe(409);
    expect(code(r)).toBe('QUIZ_ATTEMPTS_OPEN');
    // Closing the quiz ends the open attempt with what was saved, after which publishing works.
    await made(h.call('POST', `/quizzes/by-assessment/${aid}/close`, W.teacher.cookie));
    expect((await h.call('POST', `/assessments/${aid}/publish`, W.teacher.cookie)).statusCode).toBe(
      204,
    );
  });
});

describe('access control', () => {
  let aid: string;
  let quizId: string;
  let attemptId: string;
  beforeAll(async () => {
    aid = await W.newAssessment('Guarded quiz');
    ({ quizId } = await openQuiz(h, W, aid, {}, AUTO));
    attemptId = await startAttempt(h, W.s1.cookie, quizId);
  });

  it('turns away anyone without a session', async () => {
    for (const [method, path] of [
      ['GET', '/quizzes/mine'],
      ['GET', `/quizzes/mine/${quizId}`],
      ['POST', `/quizzes/mine/${quizId}/start`],
      ['GET', `/quizzes/my-attempts/${attemptId}`],
      ['PUT', `/quizzes/my-attempts/${attemptId}/answers`],
      ['POST', `/quizzes/my-attempts/${attemptId}/submit`],
      ['GET', '/quizzes/bank'],
      ['POST', '/quizzes/bank'],
      ['GET', `/quizzes/attempts/${attemptId}`],
      ['PUT', `/quizzes/attempts/${attemptId}/marks`],
      ['GET', `/quizzes/by-assessment/${aid}`],
      ['PUT', `/quizzes/by-assessment/${aid}/settings`],
      ['PUT', `/quizzes/by-assessment/${aid}/questions`],
      ['POST', `/quizzes/by-assessment/${aid}/go-live`],
      ['POST', `/quizzes/by-assessment/${aid}/close`],
      ['GET', `/quizzes/by-assessment/${aid}/attempts`],
      ['GET', `/quizzes/by-assessment/${aid}/analytics`],
    ] as const) {
      const r = await h.app.inject({
        method,
        url: `/v1${path}`,
        headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
        payload: method === 'GET' ? undefined : '{}',
      });
      expect(r.statusCode, `${method} ${path}`).toBe(401);
    }
  });

  it('keeps students and guardians out of the teacher tools', async () => {
    for (const cookie of [W.s1.cookie, W.s1.guardianCookie]) {
      for (const [method, path, body] of [
        ['GET', `/quizzes/by-assessment/${aid}`, undefined],
        ['PUT', `/quizzes/by-assessment/${aid}/questions`, { questions: [] }],
        ['POST', `/quizzes/by-assessment/${aid}/go-live`, undefined],
        ['GET', `/quizzes/by-assessment/${aid}/attempts`, undefined],
        ['GET', `/quizzes/by-assessment/${aid}/analytics`, undefined],
        ['GET', `/quizzes/attempts/${attemptId}`, undefined],
        ['PUT', `/quizzes/attempts/${attemptId}/marks`, { marks: [] }],
        ['GET', '/quizzes/bank', undefined],
      ] as const) {
        const r = await h.call(method, path, cookie, body);
        expect(r.statusCode, `${method} ${path}`).toBe(403);
      }
    }
  });

  it("keeps guardians and teachers from taking a quiz in a student's place", async () => {
    for (const cookie of [W.s1.guardianCookie, W.teacher.cookie, h.adminA]) {
      expect((await h.call('GET', '/quizzes/mine', cookie)).statusCode).toBe(403);
      expect((await h.call('POST', `/quizzes/mine/${quizId}/start`, cookie)).statusCode).toBe(403);
      expect((await h.call('GET', `/quizzes/my-attempts/${attemptId}`, cookie)).statusCode).toBe(
        403,
      );
    }
  });

  it('shows a teacher who does not own the course nothing of it', async () => {
    const other = W.otherTeacher.cookie;
    for (const [method, path, body] of [
      ['GET', `/quizzes/by-assessment/${aid}`, undefined],
      ['PUT', `/quizzes/by-assessment/${aid}/settings`, SETTINGS],
      ['PUT', `/quizzes/by-assessment/${aid}/questions`, { questions: [] }],
      ['POST', `/quizzes/by-assessment/${aid}/go-live`, undefined],
      ['POST', `/quizzes/by-assessment/${aid}/close`, undefined],
      ['GET', `/quizzes/by-assessment/${aid}/attempts`, undefined],
      ['GET', `/quizzes/by-assessment/${aid}/analytics`, undefined],
      ['GET', `/quizzes/attempts/${attemptId}`, undefined],
      ['PUT', `/quizzes/attempts/${attemptId}/marks`, { marks: [] }],
    ] as const) {
      const r = await h.call(method, path, other, body);
      expect(r.statusCode, `${method} ${path}`).toBe(404);
    }
    // The owner and an administrator can.
    expect(
      (await h.call('GET', `/quizzes/by-assessment/${aid}`, W.teacher.cookie)).statusCode,
    ).toBe(200);
    expect((await h.call('GET', `/quizzes/by-assessment/${aid}`, h.adminA)).statusCode).toBe(200);
  });

  it("keeps another organization's staff and students out entirely", async () => {
    for (const cookie of [h.adminB, WB.teacher.cookie]) {
      for (const [method, path] of [
        ['GET', `/quizzes/by-assessment/${aid}`],
        ['GET', `/quizzes/by-assessment/${aid}/attempts`],
        ['GET', `/quizzes/by-assessment/${aid}/analytics`],
        ['GET', `/quizzes/attempts/${attemptId}`],
      ] as const) {
        expect((await h.call(method, path, cookie)).statusCode, `${method} ${path}`).toBe(404);
      }
    }
    expect((await h.call('GET', `/quizzes/mine/${quizId}`, WB.s1.cookie)).statusCode).toBe(404);
    expect((await h.call('POST', `/quizzes/mine/${quizId}/start`, WB.s1.cookie)).statusCode).toBe(
      404,
    );
  });

  it('is enforced by the database too: tenant and campus isolation on every quiz table', async () => {
    const tables = [
      'quizzes',
      'quiz_questions',
      'quiz_assignees',
      'quiz_attempts',
      'quiz_answers',
      'question_bank',
    ];
    const count = (
      table: string,
      tenantId: string,
      campus: Parameters<H['db']['withTenant']>[0]['campus'],
    ) =>
      h.db.withTenant(
        { tenantId, campus },
        async (tx) =>
          (await tx.execute<{ n: number }>(sql.raw(`select count(*)::int as n from ${table}`)))
            .rows[0]?.n ?? 0,
      );
    const second = await addCampus(h.db, h.A, `Second campus ${Date.now()}`);
    // Make sure each table has at least one row to protect.
    await made(
      h.call('POST', '/quizzes/bank', W.teacher.cookie, {
        type: 'true_false',
        prompt: 'Sky is blue',
        body: { correct: true },
        points: 1,
      }),
    );
    await made(
      h.call('PUT', `/quizzes/my-attempts/${attemptId}/answers`, W.s1.cookie, {
        answers: {
          [(
            await asPlatform<{ rows: { id: string }[] }>((tx) =>
              tx.execute(sql`select id from quiz_questions where quiz_id = ${quizId} limit 1`),
            )
          ).rows[0]?.id as string]: '8',
        },
      }),
    );
    await asPlatform((tx) =>
      tx.execute(
        sql`insert into quiz_assignees (institution_id, campus_id, quiz_id, student_user_id) select institution_id, campus_id, id, ${W.s1.userId}::uuid from quizzes where id = ${quizId} on conflict do nothing`,
      ),
    );
    for (const t of tables) {
      expect(
        await count(t, h.A.institutionId, { campusId: h.A.campusId }),
        `${t} visible in its own campus`,
      ).toBeGreaterThan(0);
      expect(
        await count(t, h.A.institutionId, ALL_CAMPUSES),
        `${t} visible at organization level`,
      ).toBeGreaterThan(0);
      expect(
        await count(t, h.A.institutionId, { campusId: second }),
        `${t} must be invisible in another campus`,
      ).toBe(0);
      expect(
        await count(t, h.B.institutionId, { campusId: h.B.campusId }),
        `${t} must be invisible to another organization`,
      ).toBe(0);
    }
    // Organization B's rows never include A's quiz.
    const leak = await h.db.withTenant(
      { tenantId: h.B.institutionId, campus: ALL_CAMPUSES },
      async (tx) =>
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from quizzes where id = ${quizId}`,
          )
        ).rows[0]?.n,
    );
    expect(leak).toBe(0);
  });
});

describe('analytics are computed from the real attempts', () => {
  it('reports participation, scores, per-question results and distractors', async () => {
    const aid = await W.newAssessment('Analytics quiz');
    const { quizId, ids } = await openQuiz(h, W, aid, {}, AUTO);
    const run = async (cookie: string, m: string, n: string) => {
      const at = await startAttempt(h, cookie, quizId);
      await made(h.call('PUT', `/quizzes/my-attempts/${at}/answers`, cookie, put(ids, { m, n })));
      await made(h.call('POST', `/quizzes/my-attempts/${at}/submit`, cookie));
    };
    await run(W.s1.cookie, 'b', '8'); // 4 / 4
    await run(W.s2.cookie, 'c', '9'); // 0 / 4
    const a = await made<{
      participation: { enrolled: number; started: number; completed: number };
      scores: {
        average: number;
        median: number;
        highest: number;
        lowest: number;
        count: number;
        distribution: { students: number }[];
      };
      questions: {
        id: string;
        percentCorrect: number;
        distractors?: { id: string; chosen: number; correct: boolean }[];
      }[];
    }>(h.call('GET', `/quizzes/by-assessment/${aid}/analytics`, W.teacher.cookie));
    expect(a.participation).toMatchObject({ enrolled: 2, started: 2, completed: 2 });
    expect(a.scores).toMatchObject({ average: 2, median: 2, highest: 4, lowest: 0, count: 2 });
    expect(a.scores.distribution.reduce((n, b) => n + b.students, 0)).toBe(2);
    expect(a.scores.distribution[0]?.students).toBe(1); // 0%
    expect(a.scores.distribution[9]?.students).toBe(1); // 100%
    const m = a.questions.find((q) => q.id === ids.m);
    expect(m?.percentCorrect).toBe(50);
    expect(m?.distractors?.find((d) => d.id === 'b')).toMatchObject({ chosen: 1, correct: true });
    expect(m?.distractors?.find((d) => d.id === 'c')).toMatchObject({ chosen: 1, correct: false });
    expect(m?.distractors?.find((d) => d.id === 'a')?.chosen).toBe(0);
  });
});

describe('question bank', () => {
  it('lets teachers keep reusable questions, validates them, and archives only their own', async () => {
    const good = {
      type: 'mcq',
      prompt: 'Bank question',
      body: { options: OPTIONS, correctId: 'a' },
      points: 2,
      tags: ['algebra'],
    };
    const { id } = await made<{ id: string }>(
      h.call('POST', '/quizzes/bank', W.teacher.cookie, good),
    );
    const bad = await h.call('POST', '/quizzes/bank', W.teacher.cookie, {
      ...good,
      body: { options: OPTIONS, correctId: 'zzz' },
    });
    expect(bad.statusCode).toBe(400);
    const passage = await h.call('POST', '/quizzes/bank', W.teacher.cookie, {
      type: 'passage',
      prompt: 'p',
      body: { text: 'x' },
      points: 1,
    });
    expect(passage.statusCode).toBe(400);

    const list = await made<{ id: string; mine: boolean; body: unknown }[]>(
      h.call('GET', '/quizzes/bank?type=mcq', W.otherTeacher.cookie),
    );
    expect(list.find((q) => q.id === id)?.mine).toBe(false); // shared inside the campus

    expect((await h.call('DELETE', `/quizzes/bank/${id}`, W.otherTeacher.cookie)).statusCode).toBe(
      404,
    );
    expect((await h.call('DELETE', `/quizzes/bank/${id}`, W.teacher.cookie)).statusCode).toBe(204);
    const after = await made<{ id: string }[]>(h.call('GET', '/quizzes/bank', W.teacher.cookie));
    expect(after.some((q) => q.id === id)).toBe(false);

    // Another organization never sees it.
    const theirs = await made<{ id: string }[]>(h.call('GET', '/quizzes/bank', WB.teacher.cookie));
    expect(theirs.some((q) => q.id === id)).toBe(false);
  });
});

describe('everything the quiz page needs is wired', () => {
  it('lets a student review every question type end to end', async () => {
    const aid = await W.newAssessment('All types');
    const types = [
      {
        ref: 'mcq',
        type: 'mcq',
        prompt: 'T1',
        body: { options: OPTIONS, correctId: 'a' },
        points: 1,
      },
      {
        ref: 'multi',
        type: 'multi',
        prompt: 'T2',
        body: { options: OPTIONS, correctIds: ['a', 'b'] },
        points: 2,
      },
      { ref: 'tf', type: 'true_false', prompt: 'T3', body: { correct: true }, points: 1 },
      { ref: 'short', type: 'short_answer', prompt: 'T4', body: { accepted: ['yes'] }, points: 1 },
      {
        ref: 'fill',
        type: 'fill_blank',
        prompt: 'T5',
        body: {
          text: 'A {{1}} B {{2}}',
          blanks: { '1': { accepted: ['x'] }, '2': { accepted: ['y'] } },
        },
        points: 2,
      },
      {
        ref: 'num',
        type: 'numeric',
        prompt: 'T6',
        body: { answer: 2.5, tolerance: 0.1 },
        points: 1,
      },
      {
        ref: 'match',
        type: 'matching',
        prompt: 'T7',
        body: {
          pairs: [
            { id: 'p1', left: 'L1', right: 'R1' },
            { id: 'p2', left: 'L2', right: 'R2' },
          ],
        },
        points: 2,
      },
      {
        ref: 'order',
        type: 'ordering',
        prompt: 'T8',
        body: {
          items: [
            { id: 'i1', text: 'one' },
            { id: 'i2', text: 'two' },
            { id: 'i3', text: 'three' },
          ],
        },
        points: 3,
      },
      {
        ref: 'cat',
        type: 'categorize',
        prompt: 'T9',
        body: {
          buckets: [
            { id: 'u', name: 'Up' },
            { id: 'd', name: 'Down' },
          ],
          items: [
            { id: 'x1', text: 'Sky', bucketId: 'u' },
            { id: 'x2', text: 'Floor', bucketId: 'd' },
          ],
        },
        points: 2,
      },
    ] as const;
    const { quizId, ids } = await openQuiz(h, W, aid, {}, types);
    const at = await startAttempt(h, W.s1.cookie, quizId);
    const view = await made<{
      questions: { id: string; type: string; view: Record<string, unknown[]> }[];
    }>(h.call('GET', `/quizzes/my-attempts/${at}`, W.s1.cookie));
    // The student view of matching/ordering/categorize offers the pieces without the pairing.
    const match = view.questions.find((q) => q.id === ids.match);
    expect(match?.view.lefts).toHaveLength(2);
    expect(match?.view.rights).toHaveLength(2);
    expect(JSON.stringify(view)).not.toContain('bucketId');
    // Matching rights and ordering items carry per-attempt tokens; answers use them, picked by text.
    const order = view.questions.find((q) => q.id === ids.order);
    const tok = (list: unknown[] | undefined, text: string) =>
      (list as { id: string; text: string }[]).find((x) => x.text === text)?.id;
    const r = (text: string) => tok(match?.view.rights, text);
    const o = (text: string) => tok(order?.view.items, text);

    await made(
      h.call(
        'PUT',
        `/quizzes/my-attempts/${at}/answers`,
        W.s1.cookie,
        put(ids, {
          mcq: 'a',
          multi: ['a', 'b'],
          tf: true,
          short: ' YES ',
          fill: { '1': 'x', '2': 'wrong' },
          num: '2,55',
          match: { p1: r('R1'), p2: r('R2') },
          order: [o('one'), o('three'), o('two')],
          cat: { x1: 'u', x2: 'd' },
        }),
      ),
    );
    const done = await made<{ status: string }>(
      h.call('POST', `/quizzes/my-attempts/${at}/submit`, W.s1.cookie),
    );
    expect(done.status).toBe('graded'); // nothing here needs the teacher
    const rev = await made<{
      attempt: { score: number };
      questions: { id: string; awarded: number }[];
    }>(h.call('GET', `/quizzes/attempts/${at}`, W.teacher.cookie));
    const got = Object.fromEntries(rev.questions.map((q) => [q.id, q.awarded]));
    expect(got[ids.mcq as string]).toBe(1);
    expect(got[ids.multi as string]).toBe(2);
    expect(got[ids.tf as string]).toBe(1);
    expect(got[ids.short as string]).toBe(1);
    expect(got[ids.fill as string]).toBe(1); // one blank of two
    expect(got[ids.num as string]).toBe(1);
    expect(got[ids.match as string]).toBe(2);
    expect(got[ids.order as string]).toBe(1); // i1 right, the other two swapped: 1 of 3 positions
    expect(got[ids.cat as string]).toBe(2);
    expect(rev.attempt.score).toBe(12);
  });
});
