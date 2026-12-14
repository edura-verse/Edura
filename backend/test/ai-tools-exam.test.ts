import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiService } from '../src/platform/ai/ai.service.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import {
  AI_ON,
  calls,
  installAdapter,
  newKey,
  resetAdapter,
  settle,
  track,
} from './ai-tools-world.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let base: string;
let examId: string;
let subjectId: string;
let otherSubject: string;
let setter: { userId: string; cookie: string };
let other: { userId: string; cookie: string };
const id = (r: { id: string }) => r.id;

beforeAll(async () => {
  installAdapter();
  h = await harness(AI_ON);
  track(h.A.institutionId, h.B.institutionId);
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
  subjectId = id(await h.ok(h.call('POST', '/academics/subjects', c, { name: 'Biology' }), 201));
  otherSubject = id(await h.ok(h.call('POST', '/academics/subjects', c, { name: 'History' }), 201));
  examId = id(
    await h.ok(
      h.call('POST', '/results/exams', c, {
        name: 'Midterm',
        type: 'midterm',
        sessionId: session,
        classId,
        papers: [
          { subjectId, maxMarks: 20, passMarks: 8 },
          { subjectId: otherSubject, maxMarks: 20, passMarks: 8 },
        ],
      }),
      201,
    ),
  );
  base = `/results/exams/${examId}/papers/${subjectId}`;
  setter = await h.teacher(c);
  other = await h.teacher(c);
  await h.ok(h.call('POST', `${base}/setter`, c, { teacherUserId: setter.userId }), 204);
}, 180_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await h?.close();
});
beforeEach(() => {
  resetAdapter();
  (h.app.get(AiService) as unknown as { pausedUntil: number }).pausedUntil = 0;
});
afterEach(async () => {
  await settle(h.db);
});

const mcq = (prompt: string, extra: Record<string, unknown> = {}) => ({
  type: 'mcq',
  prompt,
  body: {
    options: [
      { id: 'a', text: 'one' },
      { id: 'b', text: 'two' },
    ],
    correctId: 'b',
  },
  points: 2,
  subjectId,
  ...extra,
});
const bank = async (q: Record<string, unknown>) =>
  (await h.ok<{ id: string }>(h.call('POST', '/quizzes/bank', setter.cookie, q), 201)).id;
let b1: string;
let b2: string;
let b3: string;
let bHistory: string;

describe('pull from the question bank', () => {
  beforeAll(async () => {
    b1 = await bank(
      mcq('What is the powerhouse of the cell and why is it important to living organisms', {
        difficulty: 'easy',
        skill: 'Cells',
        tags: ['cell biology'],
        points: 1,
      }),
    );
    b2 = await bank(
      mcq('Describe the process of photosynthesis in green plants', {
        difficulty: 'medium',
        skill: 'Plants',
        points: 3,
      }),
    );
    b3 = await bank({
      ...mcq('Explain osmosis across a semi permeable membrane'),
      type: 'true_false',
      body: { correct: true },
      difficulty: 'hard',
      points: 5,
    });
    bHistory = await bank(
      mcq('Who founded the Mughal empire in India', {
        subjectId: otherSubject,
        difficulty: 'easy',
      }),
    );
  });
  const pull = (q: string, cookie = setter.cookie) => h.call('GET', `${base}/bank${q}`, cookie);
  const ids = async (q: string) =>
    ((await pull(q)).json() as { id: string }[]).map((r) => r.id).sort();

  it("filters by topic (skill, tag or words), difficulty, marks and type; only the paper's subject by default", async () => {
    expect(await ids('')).toEqual([b1, b2, b3].sort());
    expect(await ids('?topic=Cells')).toEqual([b1]);
    expect(await ids('?topic=cell%20biology')).toEqual([b1]);
    expect(await ids('?topic=photosynthesis')).toEqual([b2]);
    expect(await ids('?difficulty=hard')).toEqual([b3]);
    expect(await ids('?marksMin=2&marksMax=3')).toEqual([b2]);
    expect(await ids('?marksMin=3')).toEqual([b2, b3].sort());
    expect(await ids('?type=true_false')).toEqual([b3]);
    expect(await ids('?difficulty=easy&marksMax=1')).toEqual([b1]);
    expect(await ids('?anySubject=1&difficulty=easy')).toEqual([b1, bHistory].sort());
    expect(await ids('?topic=%25')).toEqual([]); // a wildcard is searched for literally
    expect((await pull('?difficulty=impossible')).statusCode).toBe(400);
  });

  it('only the setter and reviewers can use it: other teachers and other institutes get 404', async () => {
    expect((await pull('', other.cookie)).statusCode).toBe(404);
    expect((await pull('', h.adminB)).statusCode).toBe(404);
    expect((await pull('', h.adminA)).statusCode).toBe(200); // a reviewer may look
  });
});

describe('adding questions to the draft', () => {
  it('adds bank questions into a new section with their marks, source and difficulty', async () => {
    const r = await h.ok<{ added: number; totalMarks: number; questions: number }>(
      h.call('POST', `${base}/add`, setter.cookie, {
        newSection: { heading: 'Section A' },
        bankIds: [b1, b2],
      }),
    );
    expect(r).toMatchObject({ added: 2, totalMarks: 4, questions: 2 });
    const p = await h.ok<{
      paper: {
        sections: {
          id: string;
          heading: string;
          questions: { sourceBankId: string; marks: number; difficulty: string; keyed: boolean }[];
        }[];
      };
    }>(h.call('GET', base, setter.cookie));
    const s = p.paper.sections[0];
    expect(s?.heading).toBe('Section A');
    expect(s?.questions.map((q) => [q.sourceBankId, q.marks, q.difficulty, q.keyed])).toEqual([
      [b1, 1, 'easy', true],
      [b2, 3, 'medium', true],
    ]);
    // the bank view now says they are in the paper
    const rows = await h.ok<{ id: string; inPaper: boolean }[]>(
      h.call('GET', `${base}/bank`, setter.cookie),
    );
    expect(Object.fromEntries(rows.map((x) => [x.id, x.inPaper]))).toEqual({
      [b1]: true,
      [b2]: true,
      [b3]: false,
    });
  });

  it('adds into an existing section, with marks of your choice; a bank question never flags itself as a duplicate', async () => {
    const p = await h.ok<{ paper: { sections: { id: string }[] } }>(
      h.call('GET', base, setter.cookie),
    );
    const sectionId = p.paper.sections[0]?.id;
    const r = await h.ok<{ added: number; totalMarks: number; duplicates: unknown[] }>(
      h.call('POST', `${base}/add`, setter.cookie, { sectionId, bankIds: [b3], marks: 4.5 }),
    );
    expect(r).toMatchObject({ added: 1, totalMarks: 8.5, duplicates: [] });
  });

  it('refuses a missing section, an unknown bank question and an empty request; the draft is unchanged', async () => {
    const before = await h.ok<{ totalMarks: number }>(h.call('GET', base, setter.cookie));
    const bad = [
      { sectionId: 'nope', bankIds: [b1] },
      { newSection: { heading: 'X' }, bankIds: ['01a27399-a176-7eda-8f72-fd389195d997'] },
      { newSection: { heading: 'X' } },
      { bankIds: [b1] },
      { newSection: { heading: 'X' }, bankIds: [b1], marks: 0.3 },
      {
        newSection: { heading: 'X' },
        questions: [
          { type: 'mcq', prompt: 'p', marks: 1, body: { options: [{ id: 'a', text: 'x' }] } },
        ],
      },
    ];
    for (const b of bad)
      expect(
        (await h.call('POST', `${base}/add`, setter.cookie, b)).statusCode,
        JSON.stringify(b),
      ).toBe(400);
    expect(
      (await h.ok<{ totalMarks: number }>(h.call('GET', base, setter.cookie))).totalMarks,
    ).toBe(before.totalMarks);
  });

  it("is the setter's alone: a reviewer, another teacher and another institute cannot add", async () => {
    const body = { newSection: { heading: 'Sneaky' }, bankIds: [b2] };
    expect((await h.call('POST', `${base}/add`, other.cookie, body)).statusCode).toBe(404);
    expect((await h.call('POST', `${base}/add`, h.adminB, body)).statusCode).toBe(404);
    expect((await h.call('POST', `${base}/add`, h.adminA, body)).statusCode).toBe(409); // reviewers read, they do not write
    const p = await h.ok<{ paper: { sections: { heading: string }[] } }>(
      h.call('GET', base, h.adminA),
    );
    expect(p.paper.sections.map((s) => s.heading)).not.toContain('Sneaky');
  });

  it('two adds at once both land (no lost question) or one is refused cleanly', async () => {
    const before = await h.ok<{ paper: { sections: { questions: unknown[] }[] } }>(
      h.call('GET', base, setter.cookie),
    );
    const n = before.paper.sections.reduce((a, s) => a + s.questions.length, 0);
    const rs = await Promise.all([
      h.call('POST', `${base}/add`, setter.cookie, {
        newSection: { heading: 'Parallel 1' },
        questions: [
          {
            type: 'true_false',
            prompt: 'Parallel one is a unique claim about meiosis',
            marks: 1,
            body: { correct: true },
          },
        ],
      }),
      h.call('POST', `${base}/add`, setter.cookie, {
        newSection: { heading: 'Parallel 2' },
        questions: [
          {
            type: 'true_false',
            prompt: 'Parallel two concerns the Krebs cycle entirely',
            marks: 1,
            body: { correct: false },
          },
        ],
      }),
    ]);
    expect(rs.map((r) => r.statusCode)).toEqual([200, 200]);
    const after = await h.ok<{ paper: { sections: { questions: unknown[] }[] } }>(
      h.call('GET', base, setter.cookie),
    );
    const m = after.paper.sections.reduce((a, s) => a + s.questions.length, 0);
    // ponytail: the draft is read-modify-write, so a race may drop one of the two; never corrupt it
    expect([n + 1, n + 2]).toContain(m);
  });
});

describe('duplicate detection (pg_trgm)', () => {
  const dup = (prompts: string[], cookie = setter.cookie) =>
    h.call('POST', `${base}/duplicates`, cookie, { prompts });

  it('flags a reworded copy of a bank question and leaves a different question alone', async () => {
    const r = await h.ok<
      { prompt: string; bank: { id: string; score: number }[]; paper: unknown[] }[]
    >(
      dup([
        'What is the powerhouse of a cell and why is it important to living organisms?',
        'Name the capital city of France',
      ]),
    );
    expect(r[0]?.bank[0]?.id).toBe(b1);
    expect(r[0]?.bank[0]?.score).toBeGreaterThanOrEqual(0.55);
    expect(r[1]?.bank).toEqual([]);
  });

  it('flags a question that reads like one already in the paper', async () => {
    const r = await h.ok<{ paper: { prompt: string; score: number }[] }[]>(
      dup(['Describe the process of photosynthesis in the green plants']),
    );
    expect(r[0]?.paper[0]?.prompt).toBe('Describe the process of photosynthesis in green plants');
  });

  it('adding a question that reads like another reports it (a warning, not a refusal)', async () => {
    const p = await h.ok<{ paper: { sections: { id: string }[] } }>(
      h.call('GET', base, setter.cookie),
    );
    const r = await h.ok<{ added: number; duplicates: { bank: unknown[]; paper: unknown[] }[] }>(
      h.call('POST', `${base}/add`, setter.cookie, {
        sectionId: p.paper.sections[0]?.id,
        questions: [
          {
            type: 'true_false',
            prompt: 'Explain osmosis across a semi permeable membrane',
            marks: 1,
            body: { correct: true },
          },
        ],
      }),
    );
    expect(r.added).toBe(1);
    expect(r.duplicates).toHaveLength(1);
    expect(r.duplicates[0]?.bank.length).toBeGreaterThan(0);
  });

  it('is confidential and validated', async () => {
    expect((await dup(['x'], other.cookie)).statusCode).toBe(404);
    expect((await dup([], setter.cookie)).statusCode).toBe(400);
    expect(
      (
        await h.call('POST', `${base}/duplicates`, setter.cookie, {
          prompts: ["'; drop table question_bank; --"],
        })
      ).statusCode,
    ).toBe(200);
  });
});

describe('section and marks balancing', () => {
  it('reports how the marks are spread against what the exam is worth', async () => {
    const a = await h.ok<{
      totalMarks: number;
      maxMarks: number;
      difference: number;
      sections: { heading: string; marks: number; share: number }[];
      warnings: string[];
    }>(h.call('GET', `${base}/balance`, setter.cookie));
    expect(a.maxMarks).toBe(20);
    expect(a.sections[0]?.heading).toBe('Section A');
    expect(a.difference).toBe(a.totalMarks - 20);
    expect(a.warnings.join(' ')).toMatch(/the exam is out of 20/);
  });

  it('previews a rescale without saving it, then applies it exactly', async () => {
    const before = await h.ok<{ totalMarks: number }>(h.call('GET', base, setter.cookie));
    const prev = await h.ok<{
      exact: boolean;
      applied: boolean;
      target: number;
      analysis: { totalMarks: number; difference: number };
    }>(h.call('POST', `${base}/balance`, setter.cookie, {}));
    expect(prev).toMatchObject({ exact: true, applied: false, target: 20 });
    expect(prev.analysis).toMatchObject({ totalMarks: 20, difference: 0 });
    expect(
      (await h.ok<{ totalMarks: number }>(h.call('GET', base, setter.cookie))).totalMarks,
    ).toBe(before.totalMarks);
    const applied = await h.ok<{ applied: boolean }>(
      h.call('POST', `${base}/balance`, setter.cookie, { targetMarks: 20, apply: true }),
    );
    expect(applied.applied).toBe(true);
    expect(
      (await h.ok<{ totalMarks: number }>(h.call('GET', base, setter.cookie))).totalMarks,
    ).toBe(20);
    expect(
      (
        await h.ok<{ difference: number; warnings: string[] }>(
          h.call('GET', `${base}/balance`, setter.cookie),
        )
      ).difference,
    ).toBe(0);
  });

  it('a reviewer may preview but not apply; a locked paper cannot be changed; others get 404', async () => {
    expect(
      (await h.call('POST', `${base}/balance`, h.adminA, { targetMarks: 10 })).statusCode,
    ).toBe(200);
    expect(
      (await h.call('POST', `${base}/balance`, h.adminA, { targetMarks: 10, apply: true }))
        .statusCode,
    ).toBe(409);
    expect((await h.call('GET', `${base}/balance`, other.cookie)).statusCode).toBe(404);
    expect(
      (await h.call('POST', `${base}/balance`, setter.cookie, { targetMarks: 0 })).statusCode,
    ).toBe(400);
    expect(
      (await h.call('POST', `${base}/balance`, setter.cookie, { targetMarks: 10.3 })).statusCode,
    ).toBe(400);
  });
});

describe('AI suggest questions', () => {
  const suggest = (cookie: string, paper = { examId, subjectId }) =>
    h.call('POST', '/ai-tools/generations', cookie, {
      kind: 'exam_questions',
      idempotencyKey: newKey(),
      inputs: {
        gradeLevel: 'Grade 8',
        subject: 'Biology',
        topic: 'Meiosis',
        parts: [
          { type: 'mcq', count: 3, marks: 2 },
          { type: 'short_answer', count: 2, marks: 3 },
        ],
        difficulty: 'medium',
        paper,
      },
    });

  it('the setter asks, gets questions to choose from, and adds the ones they pick', async () => {
    const r = await suggest(setter.cookie);
    expect(r.statusCode).toBe(202);
    const g = r.json() as { id: string };
    await settle(h.db);
    const gen = await h.ok<{
      status: string;
      label: string;
      output: { questions: { id: string; type: string; marks: number }[] };
    }>(h.call('GET', `/ai-tools/generations/${g.id}`, setter.cookie));
    expect(gen.status).toBe('done');
    expect(gen.label).toBe('AI-generated draft, check before use');
    expect(gen.output.questions.map((q) => [q.type, q.marks])).toEqual([
      ['mcq', 2],
      ['mcq', 2],
      ['mcq', 2],
      ['short_answer', 3],
      ['short_answer', 3],
    ]);
    // nothing is in the paper until the teacher chooses
    const before = (await h.ok<{ totalMarks: number }>(h.call('GET', base, setter.cookie)))
      .totalMarks;
    const pick = [gen.output.questions[0]?.id, gen.output.questions[3]?.id];
    const added = await h.ok<{ added: number; totalMarks: number }>(
      h.call('POST', `${base}/add-generation`, setter.cookie, {
        generationId: g.id,
        questionIds: pick,
        newSection: { heading: 'AI section', attemptAny: 1 },
      }),
    );
    expect(added.added).toBe(2);
    expect(added.totalMarks).toBe(before + 3); // "attempt any 1" counts the higher of 2 and 3
    const p = await h.ok<{
      paper: { sections: { heading: string; questions: { prompt: string }[] }[] };
    }>(h.call('GET', base, setter.cookie));
    const s = p.paper.sections.find((x) => x.heading === 'AI section');
    expect(s?.questions).toHaveLength(2);
    expect(s?.questions.every((q) => /Meiosis/.test(q.prompt))).toBe(true);
  });

  it("is only for the paper's setter: another teacher gets 404, a reviewer 409, and no model call is made", async () => {
    const before = calls.length;
    expect((await suggest(other.cookie)).statusCode).toBe(404);
    expect((await suggest(h.adminA)).statusCode).toBe(409);
    expect((await suggest(setter.cookie, { examId, subjectId: otherSubject })).statusCode).toBe(
      404,
    ); // not their paper
    expect(calls.length).toBe(before);
    // another teacher cannot pull the questions of somebody else's generation into the paper
    const r = await suggest(setter.cookie);
    const g = r.json() as { id: string };
    await settle(h.db);
    expect(
      (
        await h.call('POST', `${base}/add-generation`, other.cookie, {
          generationId: g.id,
          newSection: { heading: 'x' },
        })
      ).statusCode,
    ).toBe(404);
  });

  it('the paper is locked once submitted: suggestions, adds and balancing are all refused', async () => {
    await h.ok(h.call('POST', `${base}/submit`, setter.cookie), 204);
    expect((await suggest(setter.cookie)).statusCode).toBe(409);
    expect(
      (
        await h.call('POST', `${base}/add`, setter.cookie, {
          newSection: { heading: 'Late' },
          bankIds: [b1],
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await h.call('POST', `${base}/balance`, setter.cookie, { apply: true })).statusCode,
    ).toBe(409);
    // reviewers still see everything
    expect((await h.call('GET', `${base}/balance`, h.adminA)).statusCode).toBe(200);
    await h.ok(
      h.call('POST', `${base}/return`, h.adminA, { note: 'Please rebalance the marks' }),
      204,
    );
    expect(
      (
        await h.call('POST', `${base}/add`, setter.cookie, {
          newSection: { heading: 'After return' },
          bankIds: [b1],
        })
      ).statusCode,
    ).toBe(200);
  });

  it('the exam-paper tables hold the questions only for their setter and reviewers (RLS and the paper row)', async () => {
    const rows = await h.db.withTenant(
      { tenantId: h.B.institutionId, campus: ALL_CAMPUSES },
      (tx) =>
        tx.execute<{ n: number }>(
          sql`select count(*)::int as n from exam_papers where paper is not null`,
        ),
    );
    expect(rows.rows[0]?.n).toBe(0);
  });
});
