import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let base: string;
let setter: { userId: string; cookie: string };
let other: { userId: string; cookie: string };
const id = (r: { id: string }) => r.id;

beforeAll(async () => {
  h = await harness();
  const c = h.adminA;
  const y = new Date().getFullYear();
  const session = id(
    await h.ok(
      h.call('POST', '/academics/sessions', c, {
        name: `${y}-${y + 1}`,
        startsOn: `${y - 1}-01-01`,
        endsOn: `${y + 1}-12-31`,
        isCurrent: true,
      }),
      201,
    ),
  );
  const sec = id(
    await h.ok(h.call('POST', '/academics/sections', c, { name: 'A', sessionId: session }), 201),
  );
  const classId = id(
    await h.ok(h.call('POST', '/academics/classes', c, { sectionId: sec, name: 'Grade 8' }), 201),
  );
  const subjectId = id(
    await h.ok(h.call('POST', '/academics/subjects', c, { name: 'Science' }), 201),
  );
  const exam = id(
    await h.ok(
      h.call('POST', '/results/exams', c, {
        name: 'Midterm',
        type: 'midterm',
        sessionId: session,
        classId,
        papers: [{ subjectId, maxMarks: 50, passMarks: 20 }],
      }),
      201,
    ),
  );
  base = `/results/exams/${exam}/papers/${subjectId}`;
  setter = await h.teacher(c);
  other = await h.teacher(c);
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const paper = {
  timeMinutes: 90,
  instructions: 'Answer neatly.',
  sections: [
    {
      id: 's1',
      heading: 'Choose the correct option',
      questions: [
        {
          id: 'q1',
          type: 'mcq',
          prompt: 'Water boils at',
          marks: 1,
          // No correct option chosen: kept without an answer key.
          body: {
            options: [
              { id: 'a', text: '90 °C' },
              { id: 'b', text: '100 °C' },
            ],
          },
        },
        {
          id: 'q2',
          type: 'mcq',
          prompt: 'The Sun is a',
          marks: 1,
          body: {
            options: [
              { id: 'a', text: 'planet' },
              { id: 'b', text: 'star' },
            ],
            correctId: 'b',
          },
        },
      ],
    },
    {
      id: 's2',
      heading: 'Match the columns',
      questions: [
        {
          id: 'q3',
          type: 'matching',
          prompt: '',
          marks: 3,
          body: {
            pairs: [
              { id: 'p1', left: 'Heart', right: 'pumps blood' },
              { id: 'p2', left: 'Lungs', right: 'breathe' },
              { id: 'p3', left: 'Eye', right: 'sees' },
            ],
          },
        },
      ],
    },
    {
      id: 's3',
      heading: 'Short questions',
      attemptAny: 2,
      questions: ['q4', 'q5', 'q6'].map((qid) => ({
        id: qid,
        type: 'short_answer',
        prompt: `Question ${qid}`,
        marks: qid === 'q6' ? 2.5 : 4,
        body: { accepted: [''] },
      })),
    },
  ],
};

describe('exam papers written in Edura', () => {
  it('only the assigned teacher and reviewers can see a paper', async () => {
    expect((await h.call('GET', base, setter.cookie)).statusCode).toBe(404);
    // A teacher cannot assign themselves.
    expect(
      (await h.call('POST', `${base}/setter`, setter.cookie, { teacherUserId: setter.userId }))
        .statusCode,
    ).toBe(403);
    await h.ok(h.call('POST', `${base}/setter`, h.adminA, { teacherUserId: setter.userId }), 204);
    const p = await h.ok<{ status: string; canEdit: boolean }>(h.call('GET', base, setter.cookie));
    expect(p).toMatchObject({ status: 'draft', canEdit: true });
    expect((await h.call('GET', base, other.cookie)).statusCode).toBe(404);
    expect(await h.ok<unknown[]>(h.call('GET', '/results/papers', other.cookie))).toEqual([]);
    expect(await h.ok<unknown[]>(h.call('GET', '/results/papers', setter.cookie))).toHaveLength(1);
  }, 60_000);

  it('saves any question type, with or without an answer key, and totals "attempt any"', async () => {
    expect((await h.call('POST', `${base}/submit`, setter.cookie)).statusCode).toBe(409); // empty
    const bad = await h.call('PUT', base, setter.cookie, {
      sections: [
        {
          id: 's',
          heading: 'Match',
          questions: [
            {
              id: 'x',
              type: 'matching',
              marks: 1,
              body: { pairs: [{ id: 'p', left: 'a', right: 'b' }] },
            },
          ],
        },
      ],
    });
    expect(bad.statusCode).toBe(400);
    const saved = await h.ok<{ totalMarks: number; questions: number }>(
      h.call('PUT', base, setter.cookie, paper),
    );
    // 1 + 1 + 3 + the best two of (4, 4, 2.5)
    expect(saved).toEqual({ totalMarks: 13, questions: 6 });
    const p = await h.ok<{
      paper: { sections: { questions: { keyed: boolean }[] }[] };
    }>(h.call('GET', base, setter.cookie));
    expect(p.paper.sections[0]?.questions.map((q) => q.keyed)).toEqual([false, true]);
  }, 60_000);

  it('locks on submit until an administrator returns it; approval locks it again', async () => {
    await h.ok(h.call('POST', `${base}/submit`, setter.cookie), 204);
    expect((await h.call('PUT', base, setter.cookie, paper)).statusCode).toBe(409);
    expect(
      (await h.call('POST', `${base}/return`, setter.cookie, { note: 'please fix' })).statusCode,
    ).toBe(403);
    // Not while it is submitted: the setter cannot be swapped under a locked paper.
    expect(
      (await h.call('POST', `${base}/setter`, h.adminA, { teacherUserId: other.userId }))
        .statusCode,
    ).toBe(409);
    await h.ok(
      h.call('POST', `${base}/return`, h.adminA, { note: 'Add a diagram question.' }),
      204,
    );
    const back = await h.ok<{ status: string; reviewNote: string; canEdit: boolean }>(
      h.call('GET', base, setter.cookie),
    );
    expect(back).toMatchObject({
      status: 'returned',
      reviewNote: 'Add a diagram question.',
      canEdit: true,
    });
    await h.ok(h.call('PUT', base, setter.cookie, paper), 200);
    await h.ok(h.call('POST', `${base}/submit`, setter.cookie), 204);
    await h.ok(h.call('POST', `${base}/approve`, h.adminA), 204);
    expect((await h.call('PUT', base, setter.cookie, paper)).statusCode).toBe(409);
    expect((await h.call('POST', `${base}/approve`, h.adminA)).statusCode).toBe(409);
  }, 60_000);

  it('prints without answers, and the answer key matches the printed letters', async () => {
    type Q = {
      type: string;
      view: {
        options?: { text: string }[];
        lefts?: { text: string }[];
        rights?: { text: string }[];
      };
      key?: string | null;
    };
    const plain = await h.ok<{ sections: { questions: Q[] }[]; totalMarks: number }>(
      h.call('GET', `${base}/print`, setter.cookie),
    );
    expect(plain.totalMarks).toBe(13);
    expect(JSON.stringify(plain)).not.toContain('correctId');
    expect(plain.sections[0]?.questions[0]).not.toHaveProperty('key');
    const keyed = await h.ok<{ sections: { questions: Q[] }[] }>(
      h.call('GET', `${base}/print?key=1`, h.adminA),
    );
    const [q1, q2] = keyed.sections[0]?.questions ?? [];
    expect(q1?.key).toBeNull();
    expect(q2?.key).toBe('(b) star');
    const m = keyed.sections[1]?.questions[0] as Q;
    // "1–c" means left 1 goes with the third printed right-hand item.
    for (const part of (m.key ?? '').split(', ')) {
      const [n, l] = part.split('–') as [string, string];
      const left = m.view.lefts?.[Number(n) - 1]?.text;
      const right = m.view.rights?.[l.charCodeAt(0) - 97]?.text;
      expect({ Heart: 'pumps blood', Lungs: 'breathe', Eye: 'sees' }[left as string]).toBe(right);
    }
    expect((await h.call('GET', `${base}/print`, other.cookie)).statusCode).toBe(404);
  }, 60_000);
});
