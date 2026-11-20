import { expect } from 'vitest';
import type { harness } from './harness.js';
import { uniq } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
export interface Kid {
  userId: string;
  username: string;
  cookie: string;
  guardianCookie: string;
}

/** Lenient create helper: the status differs between endpoints (200 or 201), so just require success. */
export async function made<T = Record<string, unknown>>(p: ReturnType<H['call']>): Promise<T> {
  const r = await p;
  expect(r.statusCode, r.body).toBeLessThan(300);
  return (r.body ? r.json() : {}) as T;
}

/** A teacher with the standard Teacher role: assessments read and manage, nothing administrative. */
export async function makeTeacher(h: H, admin: string) {
  const t = await h.teacher(admin);
  return { userId: t.userId, cookie: t.cookie };
}

/**
 * One organization's learning world, built through the real API: a class, a course owned by
 * `teacher`, two enrolled students (`s1`, `s2`), an `outsider` student who is not in the course,
 * and a second teacher who does not own it.
 */
export async function buildWorld(h: H, admin: string, slug: string) {
  await made(
    h.call('POST', '/academics/sessions', admin, {
      name: `Year ${uniq()}`,
      startsOn: '2026-01-01',
      endsOn: '2026-12-31',
      isCurrent: true,
    }),
  );
  const section = await made<{ id: string }>(
    h.call('POST', '/academics/sections', admin, { name: 'Primary' }),
  );
  const klass = await made<{ id: string }>(
    h.call('POST', '/academics/classes', admin, { sectionId: section.id, name: 'Class 5' }),
  );
  const teacher = await makeTeacher(h, admin);
  const otherTeacher = await makeTeacher(h, admin);
  const course = await made<{ id: string }>(
    h.call('POST', '/courses', admin, {
      name: 'Maths',
      classId: klass.id,
      teacherUserId: teacher.userId,
    }),
  );

  const kid = async (): Promise<Kid> => {
    const k = await h.student(admin);
    const cookie = await h.signIn({ school: slug, username: k.username }, k.tempPassword);
    const guardianCookie = await h.signIn({ email: k.guardianEmail }, k.guardianTemp as string);
    return { userId: k.userId, username: k.username, cookie, guardianCookie };
  };
  const s1 = await kid();
  const s2 = await kid();
  const outsider = await kid();
  await made(
    h.call('POST', `/courses/${course.id}/students`, admin, {
      studentUserIds: [s1.userId, s2.userId],
    }),
  );

  const newAssessment = async (title = 'Quiz', kind: 'quiz' | 'test' | 'assignment' = 'quiz') =>
    (
      await made<{ id: string }>(
        h.call('POST', '/assessments', teacher.cookie, {
          courseId: course.id,
          title,
          kind,
          totalMarks: 10,
        }),
      )
    ).id;

  return { admin, klass, teacher, otherTeacher, course, s1, s2, outsider, newAssessment };
}
export type World = Awaited<ReturnType<typeof buildWorld>>;

// ── a quiz that uses a spread of question types ─────────────────────────
export const OPTIONS = [
  { id: 'a', text: 'Three' },
  { id: 'b', text: 'Four' },
  { id: 'c', text: 'Five' },
];

/** 13 points: mcq 2, numeric 3, long answer 5 (teacher marks), then a passage with short answer 2 + true/false 1. */
export const QUESTIONS = [
  {
    ref: 'q1',
    type: 'mcq',
    prompt: 'What is 2 + 2?',
    body: { options: OPTIONS, correctId: 'b' },
    points: 2,
    explanation: 'Two and two make four.',
  },
  {
    ref: 'q2',
    type: 'numeric',
    prompt: 'What is 3 × 4?',
    body: { answer: 12, tolerance: 0 },
    points: 3,
  },
  {
    ref: 'q3',
    type: 'long_answer',
    prompt: 'Explain what a prime number is.',
    body: { rubric: 'Divisible only by 1 and itself' },
    points: 5,
  },
  {
    ref: 'p1',
    type: 'passage',
    prompt: 'Read this',
    body: { text: 'Paris is the capital of France.' },
    points: 0,
  },
  {
    ref: 'q4',
    parentRef: 'p1',
    type: 'short_answer',
    prompt: 'Capital of France?',
    body: { accepted: ['Paris'] },
    points: 2,
  },
  {
    ref: 'q5',
    parentRef: 'p1',
    type: 'true_false',
    prompt: 'Paris is in Italy.',
    body: { correct: false },
    points: 1,
  },
] as const;

export const SETTINGS = {
  maxAttempts: 1,
  shuffleQuestions: false,
  shuffleOptions: false,
  scoring: 'highest',
  showAnswers: true,
} as const;

/** Teacher builds and opens the quiz. Returns the quiz id (for students) and the question ids by ref. */
export async function openQuiz(
  h: H,
  w: World,
  assessmentId: string,
  opts: Record<string, unknown> = {},
  questions: readonly Record<string, unknown>[] = QUESTIONS,
) {
  await made(
    h.call('PUT', `/quizzes/by-assessment/${assessmentId}/settings`, w.teacher.cookie, {
      ...SETTINGS,
      ...opts,
    }),
  );
  await made(
    h.call('PUT', `/quizzes/by-assessment/${assessmentId}/questions`, w.teacher.cookie, {
      questions,
    }),
  );
  await made(h.call('POST', `/quizzes/by-assessment/${assessmentId}/go-live`, w.teacher.cookie));
  const got = await made<{
    quiz: { id: string };
    questions: { id: string; prompt: string }[];
  }>(h.call('GET', `/quizzes/by-assessment/${assessmentId}`, w.teacher.cookie));
  // Map each ref to its stored id through the prompt (refs are not stored).
  const byPrompt = new Map(got.questions.map((q) => [q.prompt, q.id]));
  const ids = Object.fromEntries(
    questions.map((q) => [q.ref as string, byPrompt.get(q.prompt as string) as string]),
  );
  return { quizId: got.quiz.id, ids };
}

/** Student starts a quiz and returns the attempt id. */
export async function startAttempt(h: H, cookie: string, quizId: string) {
  return (
    await made<{ attemptId: string }>(h.call('POST', `/quizzes/mine/${quizId}/start`, cookie))
  ).attemptId;
}
