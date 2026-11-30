// Audit F7: the take view of matching and ordering questions must not carry the answer key
// (matching right ids equal to the pair ids, ordering ids in creation order), and saved answers
// must be echoed back as view tokens, never as authoring ids.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { harness } from './harness.js';
import { buildWorld, made, openQuiz, startAttempt, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
type Piece = { id: string; text: string };
let h: H;
let W: World;
const BIG = '1000000';

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: BIG,
    RATE_LIMIT_USER_PER_MINUTE: BIG,
    RATE_LIMIT_TENANT_PER_MINUTE: BIG,
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
}, 240_000);
afterAll(async () => {
  await h.close();
});

it('take view hides the matching/ordering key; token answers still score full marks', async () => {
  const pairs = [
    { id: 'zeta', left: 'Lahore', right: 'Punjab' },
    { id: 'alpha', left: 'Karachi', right: 'Sindh' },
    { id: 'q7', left: 'Peshawar', right: 'Khyber Pakhtunkhwa' },
    { id: 'mid', left: 'Quetta', right: 'Balochistan' },
  ];
  const items = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((text, i) => ({
    id: `i${i}`,
    text,
  }));
  const aid = await W.newAssessment('Answer key');
  const { quizId, ids } = await openQuiz(
    h,
    W,
    aid,
    { shuffleQuestions: true, shuffleOptions: true, showAnswers: false },
    [
      { ref: 'm', type: 'matching', prompt: 'Match', body: { pairs }, points: 4 },
      { ref: 'o', type: 'ordering', prompt: 'Order', body: { items }, points: 6 },
    ],
  );
  const m = ids.m as string;
  const o = ids.o as string;
  const at = await startAttempt(h, W.s1.cookie, quizId);
  const take = () =>
    made<{
      answers: Record<string, unknown>;
      questions: { id: string; view: Record<string, Piece[]> }[];
    }>(h.call('GET', `/quizzes/my-attempts/${at}`, W.s1.cookie));
  const v = await take();
  const mv = v.questions.find((q) => q.id === m)?.view ?? {};
  const ov = v.questions.find((q) => q.id === o)?.view ?? {};
  const authoring = new Set([...pairs.map((p) => p.id), ...items.map((i) => i.id)]);
  expect(mv.rights?.some((r) => authoring.has(r.id))).toBe(false);
  expect(ov.items?.some((x) => authoring.has(x.id))).toBe(false);

  // The old exploit (identity map / authoring ids) earns nothing and is never echoed as ids.
  const save = (answers: Record<string, unknown>) =>
    made(h.call('PUT', `/quizzes/my-attempts/${at}/answers`, W.s1.cookie, { answers }));
  await save({
    [m]: Object.fromEntries(pairs.map((p) => [p.id, p.id])),
    [o]: items.map((i) => i.id),
  });
  const echoed = (await take()).answers;
  const values = [
    ...Object.values(echoed[m] as Record<string, string>),
    ...(echoed[o] as string[]),
  ];
  expect(values.some((x) => authoring.has(x))).toBe(false);

  // The real answer, picked by text from the view, saves as tokens and scores full marks.
  const tok = (list: Piece[] | undefined, text: string) =>
    list?.find((x) => x.text === text)?.id as string;
  const right = {
    [m]: Object.fromEntries(pairs.map((p) => [p.id, tok(mv.rights, p.right)])),
    [o]: items.map((i) => tok(ov.items, i.text)),
  };
  await save(right);
  expect((await take()).answers).toEqual(right);
  await made(h.call('POST', `/quizzes/my-attempts/${at}/submit`, W.s1.cookie));
  const rev = await made<{ questions: { id: string; awarded: number }[] }>(
    h.call('GET', `/quizzes/attempts/${at}`, W.teacher.cookie),
  );
  const got = Object.fromEntries(rev.questions.map((q) => [q.id, q.awarded]));
  expect(got[m]).toBe(4);
  expect(got[o]).toBe(6);
});
