import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Round } from '../src/modules/games/application/rounds.js';
import { AccessCache } from '../src/modules/identity/application/sessions.service.js';
import { makeDocx } from './games/make-office.js';
import { harness } from './harness.js';
import { buildWorld, made, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;
const ORIGIN = { origin: 'http://localhost:3000' };

const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform(
    { actor: 'test', action: 'test.fixture', reason: 'games tests' },
    fn,
  ) as Promise<T>;
const upload = (cookie: string, courseId: string, bytes: Uint8Array, name = 'english.docx') =>
  h.app.inject({
    method: 'POST',
    url: `/v1/games/courses/${courseId}/file?name=${encodeURIComponent(name)}`,
    headers: { cookie, ...ORIGIN, 'content-type': 'application/octet-stream' },
    payload: Buffer.from(bytes),
  });

const FILE = makeDocx([
  { title: 'English' },
  { h1: 'Words' },
  { h2: 'Opposites' },
  {
    table: [
      ['Word', 'Opposite'],
      ['big', 'small'],
      ['hot', 'cold'],
      ['tall', 'short'],
      ['happy', 'sad'],
      ['fast', 'slow'],
      ['early', 'late'],
    ],
  },
  { h2: 'Animals' },
  { p: 'Farm animals:' },
  { bullet: 'cow' },
  { bullet: 'hen' },
  { bullet: 'goat' },
  { p: 'Wild animals:' },
  { bullet: 'lion' },
  { bullet: 'tiger' },
  { bullet: 'bear' },
  { h1: 'Thin topic' },
  { h2: 'Nothing yet' },
  { p: 'Hello there.' },
]);

interface Outline {
  topics: {
    id: string;
    title: string;
    status: string;
    levels: { id: string; title: string; games: string[]; items: { id: string }[] }[];
  }[];
}
interface Map {
  levels: {
    id: string;
    title: string;
    locked: boolean;
    cleared: boolean;
    needsPractice: boolean;
    stars: number;
  }[];
  quiz: { open: boolean; mastered: boolean; attempts: number };
}
const rounds = async (playId: string) =>
  (
    await asPlatform<{ rows: { rounds: Round[] }[] }>((tx) =>
      tx.execute(sql`select rounds from game_plays where id = ${playId}`),
    )
  ).rows[0]?.rounds as Round[];
/** The right answer to a round, from the stored solution (never sent to the browser). */
function rightAnswer(r: Round): unknown {
  switch (r.type) {
    case 'choice':
      return r.correctId;
    case 'truefalse':
      return r.correct;
    case 'match':
    case 'sort':
      return r.solution;
    case 'order':
      return r.solution;
    case 'word':
      return r.word;
    case 'memory': {
      const by = new globalThis.Map<string, string[]>();
      for (const c of r.cards) by.set(c.pair, [...(by.get(c.pair) ?? []), c.id]);
      return [...by.values()];
    }
  }
}
function wrongAnswer(r: Round): unknown {
  if (r.type === 'choice') return r.options.find((o) => o.id !== r.correctId)?.id;
  if (r.type === 'truefalse') return !r.correct;
  throw new Error(`no wrong answer for ${r.type}`);
}
const answer = (cookie: string, playId: string, round: number, a: unknown) =>
  h.call('POST', `/games/play/plays/${playId}/answers`, cookie, { round, answer: a });
/** Answers round after round, repeats included, until the play is finished. */
async function playAll(cookie: string, playId: string, pick: (r: Round) => unknown = rightAnswer) {
  const answered = (
    await asPlatform<{ rows: { results: unknown[] }[] }>((tx) =>
      tx.execute(sql`select results from game_plays where id = ${playId}`),
    )
  ).rows[0]?.results;
  for (let i = 0; ; i++) {
    if (answered?.[i]) continue;
    const r = (await rounds(playId))[i];
    if (!r) throw new Error('the play did not finish');
    const last = await made<Record<string, unknown>>(answer(cookie, playId, i, pick(r)));
    if (last.finished)
      return last as { finished: Record<string, unknown> } & Record<string, unknown>;
  }
}
const keepGoing = (cookie: string, topicId: string) =>
  made<{ id?: string; done?: true }>(h.call('POST', `/games/play/topics/${topicId}/next`, cookie));
const gameOf = async (playId: string) =>
  (
    await asPlatform<{ rows: { game: string; level_id: string | null }[] }>((tx) =>
      tx.execute(sql`select game, level_id from game_plays where id = ${playId}`),
    )
  ).rows[0];
const map = (cookie: string, topicId: string) =>
  made<Map>(h.call('GET', `/games/play/topics/${topicId}`, cookie));

let words: Outline['topics'][number];
let thin: Outline['topics'][number];

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_WRITES_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  WB = await buildWorld(h, h.adminB, h.B.slug);
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('teachers turn a course file into games', () => {
  it('refuses files it cannot read, and people who may not change the course', async () => {
    const old = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    const r1 = await upload(W.teacher.cookie, W.course.id, old, 'old.doc');
    expect(r1.statusCode).toBe(415);
    expect(r1.json().code).toBe('GAMES_OLD_FILE_FORMAT');
    const r2 = await upload(
      W.teacher.cookie,
      W.course.id,
      new TextEncoder().encode('hello'),
      'x.txt',
    );
    expect(r2.json().code).toBe('UNSUPPORTED_MEDIA_TYPE');
    expect((await upload(W.otherTeacher.cookie, W.course.id, FILE)).statusCode).toBe(404);
    expect((await upload(W.s1.cookie, W.course.id, FILE)).statusCode).toBe(403);
    expect((await upload(WB.teacher.cookie, W.course.id, FILE)).statusCode).toBe(404);
  });

  it('reads the file into draft topics and levels, with the games each level supports', async () => {
    const r = await upload(W.teacher.cookie, W.course.id, FILE);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ topics: 2, levels: 3 });
    const o = await made<Outline>(h.call('GET', `/games/courses/${W.course.id}`, W.teacher.cookie));
    [words, thin] = o.topics as [typeof words, typeof thin];
    expect(o.topics.map((t) => [t.title, t.status])).toEqual([
      ['Words', 'draft'],
      ['Thin topic', 'draft'],
    ]);
    expect(words.levels.map((l) => [l.title, l.games])).toEqual([
      ['Opposites', ['memory', 'match', 'quiz', 'truefalse', 'word']],
      ['Animals', ['sort']], // two groups give two questions; Quiz Show needs five
    ]);
    expect(thin.levels[0]?.games).toEqual([]);
    // Another organization cannot see it.
    expect(
      (await h.call('GET', `/games/courses/${W.course.id}`, WB.teacher.cookie)).statusCode,
    ).toBe(404);
  });

  it('publishes only a topic that has at least one game', async () => {
    const bad = await h.call('PATCH', `/games/topics/${thin.id}`, W.teacher.cookie, {
      status: 'published',
    });
    expect(bad.statusCode).toBe(400);
    expect((await made(h.call('GET', '/games/play', W.s1.cookie))) as unknown).toEqual([]);
    expect((await h.call('GET', `/games/play/topics/${words.id}`, W.s1.cookie)).statusCode).toBe(
      404,
    );
    await made(
      h.call('PATCH', `/games/topics/${words.id}`, W.teacher.cookie, { status: 'published' }),
    );
    expect(await made(h.call('GET', '/games/play', W.s1.cookie))).toEqual([
      { id: W.course.id, name: expect.any(String), topics: 1 },
    ]);
    // Not in the course: not found.
    expect(
      (await h.call('GET', `/games/play/topics/${words.id}`, W.outsider.cookie)).statusCode,
    ).toBe(404);
  });

  it('lets teachers fix what was read: add, edit, move and archive items, rename and reorder', async () => {
    const level = thin.levels[0]?.id as string;
    const pairs = [
      ['red', 'colour of blood'],
      ['blue', 'colour of the sky'],
      ['green', 'colour of grass'],
      ['yellow', 'colour of the sun'],
    ];
    for (const [term, meaning] of pairs)
      await made(
        h.call('POST', `/games/levels/${level}/items`, W.teacher.cookie, {
          kind: 'pair',
          term,
          meaning,
        }),
      );
    const bad = await h.call('POST', `/games/levels/${level}/items`, W.teacher.cookie, {
      kind: 'word',
      word: 'two words',
    });
    expect(bad.statusCode).toBe(400);
    let o = await made<Outline>(h.call('GET', `/games/courses/${W.course.id}`, W.teacher.cookie));
    const lv = o.topics[1]?.levels[0];
    expect(lv?.games).toContain('memory');
    await made(
      h.call('PATCH', `/games/items/${lv?.items[0]?.id}`, W.teacher.cookie, { archived: true }),
    );
    await made(h.call('PATCH', `/games/levels/${level}`, W.teacher.cookie, { title: 'Colours' }));
    await made(h.call('PATCH', `/games/topics/${thin.id}`, W.teacher.cookie, { position: 0 }));
    o = await made<Outline>(h.call('GET', `/games/courses/${W.course.id}`, W.teacher.cookie));
    expect(o.topics.map((t) => t.title)).toEqual(['Thin topic', 'Words']);
    expect(o.topics[0]?.levels[0]).toMatchObject({ title: 'Colours', games: [] }); // 3 pairs left
    // Merging moves the items and hides the level.
    const extra = await made<{ id: string }>(
      h.call('POST', `/games/topics/${thin.id}/levels`, W.teacher.cookie, { title: 'More' }),
    );
    await made(
      h.call('POST', `/games/levels/${extra.id}/items`, W.teacher.cookie, {
        kind: 'pair',
        term: 'white',
        meaning: 'colour of milk',
      }),
    );
    await made(
      h.call('POST', `/games/levels/${extra.id}/merge`, W.teacher.cookie, { intoLevelId: level }),
    );
    o = await made<Outline>(h.call('GET', `/games/courses/${W.course.id}`, W.teacher.cookie));
    expect(o.topics[0]?.levels.map((l) => [l.title, l.items.length])).toEqual([['Colours', 4]]);
    // A level of another course's topic cannot be a merge target.
    const cross = await h.call('POST', `/games/levels/${level}/merge`, W.teacher.cookie, {
      intoLevelId: words.levels[0]?.id,
    });
    expect(cross.statusCode).toBe(400);
  });
});

describe('students play level by level, then the quiz', () => {
  it('opens only Level 1 at first, and only the games it supports', async () => {
    const m = await map(W.s1.cookie, words.id);
    expect(m.levels.map((l) => [l.title, l.locked])).toEqual([
      ['Opposites', false],
      ['Animals', true],
    ]);
    expect(m.quiz.open).toBe(false);
    const animals = words.levels[1]?.id;
    const opp = words.levels[0]?.id;
    const locked = await h.call('POST', `/games/play/levels/${animals}/start`, W.s1.cookie, {
      game: 'sort',
    });
    expect(locked.json().code).toBe('GAMES_LOCKED');
    const quiz = await h.call('POST', `/games/play/topics/${words.id}/quiz`, W.s1.cookie);
    expect(quiz.json().code).toBe('GAMES_LOCKED');
    const nope = await h.call('POST', `/games/play/levels/${opp}/start`, W.s1.cookie, {
      game: 'sort',
    });
    expect(nope.json().code).toBe('GAMES_NOT_PLAYABLE');
  });

  it('never sends the answers, marks each round at once, and clears the level at 75%', async () => {
    const opp = words.levels[0]?.id;
    const { id } = await made<{ id: string }>(
      h.call('POST', `/games/play/levels/${opp}/start`, W.s1.cookie, { game: 'quiz' }),
    );
    // Starting again resumes the same play.
    expect(
      await made(h.call('POST', `/games/play/levels/${opp}/start`, W.s1.cookie, { game: 'quiz' })),
    ).toEqual({ id });
    const view = await h.call('GET', `/games/play/plays/${id}`, W.s1.cookie);
    expect(view.body).not.toMatch(/correctId|solution/);
    // Another student cannot see or answer it.
    expect((await h.call('GET', `/games/play/plays/${id}`, W.s2.cookie)).statusCode).toBe(404);
    const rs = await rounds(id);
    const first = await made<{ earned: number; solution: string }>(
      answer(W.s1.cookie, id, 0, rightAnswer(rs[0] as Round)),
    );
    expect(first.earned).toBe(1);
    expect((await answer(W.s1.cookie, id, 0, rightAnswer(rs[0] as Round))).json().code).toBe(
      'GAMES_ROUND_ANSWERED',
    );
    let last: Record<string, unknown> = {};
    for (let i = 1; i < rs.length; i++)
      last = await made(answer(W.s1.cookie, id, i, rightAnswer(rs[i] as Round)));
    expect(last.finished).toMatchObject({
      percent: 100,
      stars: 3,
      cleared: true,
      next: { title: 'Animals' },
    });
    const m = await map(W.s1.cookie, words.id);
    expect(m.levels.map((l) => [l.cleared, l.locked])).toEqual([
      [true, false],
      [false, false],
    ]);
  });

  it('a wrong answer comes back until it is right; stars count only the first try', async () => {
    const opp = words.levels[0]?.id;
    const { id } = await made<{ id: string }>(
      h.call('POST', `/games/play/levels/${opp}/start`, W.s2.cookie, { game: 'truefalse' }),
    );
    const rs = await rounds(id);
    const n = rs.length;
    // Every first try wrong: each comes back once, shuffled, flagged as a repeat, no answer shown.
    for (const [i, r] of rs.entries()) {
      const res = await made<Record<string, unknown>>(answer(W.s2.cookie, id, i, wrongAnswer(r)));
      expect(res.finished).toBeUndefined();
      expect(res.more).toMatchObject({ type: 'truefalse', retry: true, answered: false });
      expect(JSON.stringify(res.more)).not.toMatch(/correct|solution/);
    }
    const all = await rounds(id);
    expect(all).toHaveLength(2 * n);
    const view = await made<{ rounds: { retry?: boolean }[]; completed: boolean }>(
      h.call('GET', `/games/play/plays/${id}`, W.s2.cookie),
    );
    expect(view.completed).toBe(false);
    expect(view.rounds.filter((r) => r.retry)).toHaveLength(n);
    // Right the second time: the game ends, but the score is the first tries: 0%.
    const done = await playAll(W.s2.cookie, id);
    expect(done.finished).toMatchObject({ percent: 0, stars: 0, cleared: false, next: null });
    expect(await rounds(id)).toHaveLength(2 * n);
    const m = await map(W.s2.cookie, words.id);
    expect(m.levels.map((l) => l.locked)).toEqual([false, true]);
  });

  it('a game that is never answered right still ends after 30 repeats', async () => {
    const opp = words.levels[0]?.id;
    const { id } = await made<{ id: string }>(
      h.call('POST', `/games/play/levels/${opp}/start`, W.s2.cookie, { game: 'quiz' }),
    );
    const n = (await rounds(id)).length;
    const done = await playAll(W.s2.cookie, id, wrongAnswer);
    expect(done.finished).toMatchObject({ percent: 0, cleared: false });
    expect(await rounds(id)).toHaveLength(n + 30);
  });

  it('opens the quiz once every level is cleared; below 75% sends the student back to weak levels', async () => {
    const animals = words.levels[1]?.id;
    const { id } = await made<{ id: string }>(
      h.call('POST', `/games/play/levels/${animals}/start`, W.s1.cookie, { game: 'sort' }),
    );
    expect((await playAll(W.s1.cookie, id)).finished).toMatchObject({
      cleared: true,
      quizOpen: true,
    });

    const quiz = await made<{ id: string }>(
      h.call('POST', `/games/play/topics/${words.id}/quiz`, W.s1.cookie),
    );
    const rs = await rounds(quiz.id);
    expect(new Set(rs.map((r) => r.levelId))).toEqual(new Set([words.levels[0]?.id, animals]));
    // Right on Opposites except one, wrong on every Animals question: under 75%.
    let missedOne = false;
    let last: Record<string, unknown> = {};
    for (const [i, r] of rs.entries()) {
      let wrong = r.levelId === animals;
      if (!wrong && !missedOne) {
        wrong = true;
        missedOne = true;
      }
      const res = await made<Record<string, unknown>>(
        answer(W.s1.cookie, quiz.id, i, wrong ? wrongAnswer(r) : rightAnswer(r)),
      );
      if (i < rs.length - 1) expect(res).toEqual({ recorded: true }); // no right/wrong during the quiz
      last = res;
    }
    const f = last.finished as {
      passed: boolean;
      percent: number;
      weak: { title: string }[];
      points: number;
      review: unknown[];
    };
    expect(f.passed).toBe(false);
    expect(f.percent).toBeLessThan(75);
    expect(f.weak.map((w) => w.title)).toEqual(['Animals']);
    expect(f.review).toHaveLength(rs.length);

    let m = await map(W.s1.cookie, words.id);
    expect(m.levels.map((l) => [l.title, l.needsPractice])).toEqual([
      ['Opposites', false],
      ['Animals', true],
    ]);
    expect(m.quiz.open).toBe(false);
    expect(
      (await h.call('POST', `/games/play/topics/${words.id}/quiz`, W.s1.cookie)).json().code,
    ).toBe('GAMES_LOCKED');

    // Practise the weak level again, then pass the quiz: points once, mastered.
    const again = await made<{ id: string }>(
      h.call('POST', `/games/play/levels/${animals}/start`, W.s1.cookie, { game: 'sort' }),
    );
    await playAll(W.s1.cookie, again.id);
    m = await map(W.s1.cookie, words.id);
    expect(m.levels.every((l) => !l.needsPractice)).toBe(true);
    expect(m.quiz.open).toBe(true);
    const q2 = await made<{ id: string }>(
      h.call('POST', `/games/play/topics/${words.id}/quiz`, W.s1.cookie),
    );
    expect((await playAll(W.s1.cookie, q2.id)).finished).toMatchObject({
      passed: true,
      percent: 100,
      weak: [],
      points: 20,
    });
    const q3 = await made<{ id: string }>(
      h.call('POST', `/games/play/topics/${words.id}/quiz`, W.s1.cookie),
    );
    expect((await playAll(W.s1.cookie, q3.id)).finished).toMatchObject({ passed: true, points: 0 });
    m = await map(W.s1.cookie, words.id);
    expect(m.quiz).toMatchObject({ mastered: true, attempts: 3 });
    const pts = await asPlatform<{ rows: { n: number }[] }>((tx) =>
      tx.execute(
        sql`select count(*)::int as n from point_events where student_user_id = ${W.s1.userId} and kind = 'game_topic'`,
      ),
    );
    expect(pts.rows[0]?.n).toBe(1);
  });

  it("shows the teacher each student's progress", async () => {
    const r = await made<{
      levels: number;
      students: {
        userId: string;
        cleared: number;
        mastered: boolean;
        quizAttempts: number;
        weak: string[];
      }[];
    }>(h.call('GET', `/games/topics/${words.id}/progress`, W.teacher.cookie));
    expect(r.levels).toBe(2);
    const s1 = r.students.find((s) => s.userId === W.s1.userId);
    const s2 = r.students.find((s) => s.userId === W.s2.userId);
    expect(s1).toMatchObject({ cleared: 2, mastered: true, quizAttempts: 3, weak: [] });
    expect(s2).toMatchObject({ cleared: 0, mastered: false, quizAttempts: 0 });
    expect(
      (await h.call('GET', `/games/topics/${words.id}/progress`, W.otherTeacher.cookie)).statusCode,
    ).toBe(404);
  });

  it('keep going leads through every level, the quiz and the weak levels until mastered', async () => {
    const [opp, animals] = [words.levels[0]?.id, words.levels[1]?.id];
    // Level 1 again, with a different game from the last one played there (Quiz Show).
    const a = await keepGoing(W.s2.cookie, words.id);
    expect(await keepGoing(W.s2.cookie, words.id)).toEqual(a); // carries on with the open play
    expect(await gameOf(a.id as string)).toMatchObject({ level_id: opp });
    expect((await gameOf(a.id as string))?.game).not.toBe('quiz');
    expect((await playAll(W.s2.cookie, a.id as string)).finished).toMatchObject({ cleared: true });

    const b = await keepGoing(W.s2.cookie, words.id);
    expect(await gameOf(b.id as string)).toMatchObject({ level_id: animals, game: 'sort' });
    await playAll(W.s2.cookie, b.id as string);

    // Every level cleared: the quiz. Failing Animals sends keep going back there.
    const q = await keepGoing(W.s2.cookie, words.id);
    expect(await gameOf(q.id as string)).toMatchObject({ level_id: null, game: 'quiz_final' });
    let missedOne = false;
    const failed = await playAll(W.s2.cookie, q.id as string, (r) => {
      const wrong = r.levelId === animals || !missedOne;
      if (r.levelId !== animals) missedOne = true;
      return wrong ? wrongAnswer(r) : rightAnswer(r);
    });
    expect(failed.finished).toMatchObject({ passed: false });
    const c = await keepGoing(W.s2.cookie, words.id);
    expect(await gameOf(c.id as string)).toMatchObject({ level_id: animals });
    await playAll(W.s2.cookie, c.id as string);

    const q2 = await keepGoing(W.s2.cookie, words.id);
    expect((await playAll(W.s2.cookie, q2.id as string)).finished).toMatchObject({ passed: true });
    expect(await keepGoing(W.s2.cookie, words.id)).toEqual({ done: true });
    // Only for students in the course.
    expect(
      (await h.call('POST', `/games/play/topics/${words.id}/next`, WB.s1.cookie)).statusCode,
    ).toBe(404);
  });
});

describe('who may make games, and for which classes', () => {
  const teacherRolePerm = (on: boolean) =>
    asPlatform((tx) =>
      on
        ? tx.execute(sql`
            insert into role_permissions (institution_id, role_id, permission_key)
            select institution_id, id, 'games:manage' from roles where institution_id = ${h.A.institutionId} and key = 'teacher'
            on conflict do nothing`)
        : tx.execute(sql`
            delete from role_permissions where permission_key = 'games:manage'
              and role_id = (select id from roles where institution_id = ${h.A.institutionId} and key = 'teacher')`),
    ).then(() => h.app.get(AccessCache).forgetInstitution(h.A.institutionId));

  it('teachers have the Games permission by default; without it they are refused', async () => {
    expect(
      (await h.call('GET', `/games/courses/${W.course.id}`, W.teacher.cookie)).statusCode,
    ).toBe(200);
    await teacherRolePerm(false);
    expect(
      (await h.call('GET', `/games/courses/${W.course.id}`, W.teacher.cookie)).statusCode,
    ).toBe(403);
    expect((await upload(W.teacher.cookie, W.course.id, FILE)).statusCode).toBe(403);
  });

  it('a custom role gives it to chosen teachers, still only for the courses they teach', async () => {
    const role = await made<{ id: string }>(
      h.call('POST', '/roles', h.adminA, { name: 'Game maker', permissions: ['games:manage'] }),
    );
    await made(h.call('POST', `/members/${W.teacher.userId}/roles`, h.adminA, { roleId: role.id }));
    await made(
      h.call('POST', `/members/${W.otherTeacher.userId}/roles`, h.adminA, { roleId: role.id }),
    );
    expect(
      (await h.call('GET', `/games/courses/${W.course.id}`, W.teacher.cookie)).statusCode,
    ).toBe(200);
    expect(
      (await h.call('GET', `/games/courses/${W.course.id}`, W.otherTeacher.cookie)).statusCode,
    ).toBe(404);
    // Administrators (the super admin here) may use every course.
    expect((await h.call('GET', `/games/courses/${W.course.id}`, h.adminA)).statusCode).toBe(200);
    await teacherRolePerm(true);
  });

  it('the super admin picks the classes; an empty list keeps every class open', async () => {
    const before = await made<{ names: string[]; chosen: string[] }>(
      h.call('GET', '/games/classes', h.adminA),
    );
    expect(before.chosen).toEqual([]);
    expect(before.names).toContain('Class 5');
    expect((await h.call('GET', '/games/classes', W.teacher.cookie)).statusCode).toBe(403); // super admin only
    const section = await made<{ id: string }>(
      h.call('POST', '/academics/sections', h.adminA, { name: `Early ${Date.now()}` }),
    );
    await made(
      h.call('POST', '/academics/classes', h.adminA, { sectionId: section.id, name: 'Playgroup' }),
    );
    const bad = await h.call('PUT', '/games/classes', h.adminA, { names: ['Class 99'] });
    expect(bad.statusCode).toBe(400);

    // Only Playgroup: the Class 5 course loses Play & Learn for students and teachers.
    await made(h.call('PUT', '/games/classes', h.adminA, { names: ['Playgroup'] }));
    expect(await made(h.call('GET', '/games/play', W.s1.cookie))).toEqual([]);
    expect((await h.call('GET', `/games/play/topics/${words.id}`, W.s1.cookie)).statusCode).toBe(
      404,
    );
    const up = await upload(W.teacher.cookie, W.course.id, FILE);
    expect(up.json().code).toBe('GAMES_CLASS_NOT_ENABLED');
    const pub = await h.call('PATCH', `/games/topics/${words.id}`, W.teacher.cookie, {
      status: 'published',
    });
    expect(pub.json().code).toBe('GAMES_CLASS_NOT_ENABLED');
    const o = await made<{ enabled: boolean }>(
      h.call('GET', `/games/courses/${W.course.id}`, W.teacher.cookie),
    );
    expect(o.enabled).toBe(false);

    // Adding Class 5 (by name: every section and year) brings it back; clearing the list opens all.
    await made(h.call('PUT', '/games/classes', h.adminA, { names: ['Playgroup', 'Class 5'] }));
    expect((await made<unknown[]>(h.call('GET', '/games/play', W.s1.cookie))).length).toBe(1);
    await made(h.call('PUT', '/games/classes', h.adminA, { names: [] }));
    expect((await made<unknown[]>(h.call('GET', '/games/play', W.s1.cookie))).length).toBe(1);
  });
});
