import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseBody } from '../src/modules/quizzes/application/question-types.js';
import { AiService } from '../src/platform/ai/ai.service.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import {
  AI_ON,
  allCalls,
  calls,
  installAdapter,
  mode,
  newKey,
  recorded,
  resetAdapter,
  settle,
  track,
} from './ai-tools-world.js';
import { PASSWORD, seedTenant } from './fixtures.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let ai: AiService;
let teacher: { userId: string; cookie: string };
let other: { userId: string; cookie: string };
const NAMES = ['Ayesha Noor Khan', 'Farhan Ahmed Siddiqui'];

beforeAll(async () => {
  installAdapter();
  h = await harness(AI_ON);
  track(h.A.institutionId, h.B.institutionId);
  ai = h.app.get(AiService);
  teacher = await h.teacher(h.adminA);
  other = await h.teacher(h.adminA);
}, 180_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await h?.close();
});
beforeEach(() => {
  resetAdapter();
  // a failed provider pauses every call for a while: each test starts unpaused
  (ai as unknown as { pausedUntil: number }).pausedUntil = 0;
});
afterEach(async () => {
  await settle(h.db);
});

const lesson = (topic: string, extra: Record<string, unknown> = {}) => ({
  gradeLevel: 'Grade 5',
  subject: 'Science',
  topic,
  objectives: [`Explain ${topic}`],
  ...extra,
});
const parts = [
  { type: 'mcq', count: 3, marks: 1 },
  { type: 'true_false', count: 2, marks: 1 },
  { type: 'short_answer', count: 2, marks: 2 },
  { type: 'fill_blank', count: 1, marks: 2 },
  { type: 'matching', count: 1, marks: 4 },
  { type: 'long_answer', count: 1, marks: 5 },
];
const make = (cookie: string, kind: string, inputs: Record<string, unknown>, key = newKey()) =>
  h.call('POST', '/ai-tools/generations', cookie, { kind, inputs, idempotencyKey: key });
/** Creates one and waits for a background run to end. */
async function done(cookie: string, kind: string, inputs: Record<string, unknown>) {
  const r = await make(cookie, kind, inputs);
  expect([201, 202], r.body).toContain(r.statusCode);
  const g = r.json() as { id: string };
  await settle(h.db);
  return h.ok<any>(h.call('GET', `/ai-tools/generations/${g.id}`, cookie));
}
const count = async (cookie: string) =>
  (await h.ok<{ total: number }>(h.call('GET', '/ai-tools/generations?pageSize=1', cookie))).total;
const text = (x: unknown) => JSON.stringify(x);

describe('lesson planner and the generation flow', () => {
  it('different inputs give different, schema-valid plans that talk about the topic', async () => {
    const a = await done(teacher.cookie, 'lesson_plan', lesson('Photosynthesis'));
    const b = await done(
      teacher.cookie,
      'lesson_plan',
      lesson('Adding fractions', { subject: 'Maths' }),
    );
    expect(a.status).toBe('done');
    expect(a.label).toBe('AI-generated draft, check before use');
    expect(a.output.sections.length).toBeGreaterThanOrEqual(3);
    expect(a.output.sections.map((s: { id: string }) => s.id)).toEqual([
      's1',
      's2',
      's3',
      's4',
      's5',
    ]);
    expect(text(a.output)).toMatch(/Photosynthesis/);
    expect(text(a.output)).not.toMatch(/fractions/i);
    expect(text(b.output)).toMatch(/Adding fractions/);
    expect(a.output).not.toEqual(b.output);
    expect(a.title).toBe('Lesson plan: Photosynthesis');
    expect(a.inputs.subject).toBe('Science');
    expect(b.inputs.subject).toBe('Maths');
  });

  it('a long kind is queued first and finishes in the background', async () => {
    const r = await make(teacher.cookie, 'lesson_plan', lesson('Gravity'));
    expect(r.statusCode).toBe(202);
    const g = r.json() as { id: string; status: string; label: string };
    expect(g).toMatchObject({ status: 'queued', label: 'AI-generated draft, check before use' });
    await settle(h.db);
    const done = await h.ok<any>(h.call('GET', `/ai-tools/generations/${g.id}`, teacher.cookie));
    expect(done.status).toBe('done');
    // the teacher is told it is ready
    const n = await h.ok<{ rows?: { title: string }[] } | { title: string }[]>(
      h.call('GET', '/communications/notifications', teacher.cookie),
    );
    expect(text(n)).toMatch(/Your lesson plan is ready/);
  });

  it('a short kind answers in the request (201), saved and labelled', async () => {
    const r = await make(teacher.cookie, 'explanation', lesson('Magnetism'));
    expect(r.statusCode).toBe(201);
    const g = r.json();
    expect(g).toMatchObject({
      kind: 'explanation',
      status: 'done',
      label: 'AI-generated draft, check before use',
    });
    expect(text(g.output)).toMatch(/Magnetism/);
  });

  it('the academic assistant kinds each have their own shape', async () => {
    const rev = await done(
      teacher.cookie,
      'revision_plan',
      lesson('Algebra', { days: 4, minutesPerDay: 45 }),
    );
    expect(rev.output.days).toHaveLength(4);
    const act = await done(teacher.cookie, 'activities', lesson('Sound', { count: 2 }));
    expect(act.output.activities.map((x: { id: string }) => x.id)).toEqual(['a1', 'a2']);
    const map = await done(
      teacher.cookie,
      'outcome_map',
      lesson('Light', { activities: ['Prism demo'] }),
    );
    expect(map.output.rows[0].objective).toBe('Explain Light');
  });

  it('the prompt carries curriculum inputs only, and asks for JSON in the right language', async () => {
    await done(
      teacher.cookie,
      'lesson_plan',
      lesson('Volcanoes', { language: 'ur', durationMinutes: 50 }),
    );
    const c = calls.at(-1);
    expect(c?.user).toMatch(
      /^Task: lesson_plan\nGrade: Grade 5\nSubject: Science\nTopic: Volcanoes\n/,
    );
    expect(c?.user).toMatch(/Lesson length: 50 minutes/);
    expect(c?.system).toMatch(/Urdu/);
    expect(c?.system).toMatch(/ONE JSON object/);
  });

  it('validates inputs', async () => {
    const bad = [
      ['lesson_plan', { subject: 'x' }],
      ['lesson_plan', lesson('x', { durationMinutes: 5 })],
      ['worksheet', lesson('x', { parts: [] })],
      ['nonsense', lesson('x')],
    ] as const;
    for (const [kind, inputs] of bad)
      expect((await make(teacher.cookie, kind, inputs)).statusCode, kind).toBe(400);
    const noKey = await h.call('POST', '/ai-tools/generations', teacher.cookie, {
      kind: 'explanation',
      inputs: lesson('x'),
    });
    expect(noKey.statusCode).toBe(400);
  });

  it('a double click (same key, at once) makes one generation and one model call', async () => {
    const key = newKey();
    const before = calls.length;
    const [a, b] = await Promise.all([
      make(teacher.cookie, 'explanation', lesson('Double click'), key),
      make(teacher.cookie, 'explanation', lesson('Double click'), key),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([201, 201]);
    expect((a.json() as { id: string }).id).toBe((b.json() as { id: string }).id);
    expect(calls.length - before).toBe(1);
    // and a later repeat of the same key is the same generation again
    const c = await make(teacher.cookie, 'explanation', lesson('Double click'), key);
    expect((c.json() as { id: string }).id).toBe((a.json() as { id: string }).id);
    expect(calls.length - before).toBe(1);
    // long kind
    const k2 = newKey();
    const [x, y] = await Promise.all([
      make(teacher.cookie, 'lesson_plan', lesson('Double click long'), k2),
      make(teacher.cookie, 'lesson_plan', lesson('Double click long'), k2),
    ]);
    expect((x.json() as { id: string }).id).toBe((y.json() as { id: string }).id);
    await settle(h.db);
    expect(calls.length - before).toBe(2);
  });

  it('output caps: generations may be long, Rahbar stays at 300', async () => {
    await done(teacher.cookie, 'lesson_plan', lesson('Caps'));
    expect(calls.at(-1)?.maxTokens).toBe(2800);
    await done(teacher.cookie, 'worksheet', lesson('Caps', { parts }));
    expect(calls.at(-1)?.maxTokens).toBe(3000);
    expect(ai.outputCap('teacher.worksheet')).toBe(3000);
    expect(ai.outputCap('rahbar')).toBe(300);
    await ai.complete({ tenant: 'x', feature: 'rahbar', user: 'cap check', maxTokens: 5000 });
    expect(calls.at(-1)?.maxTokens).toBe(300);
  });
});

describe('worksheets and the question bank', () => {
  it('writes what was asked for: counts, marks and valid answer keys', async () => {
    const w = await done(
      teacher.cookie,
      'worksheet',
      lesson('Cell structure', { parts, difficulty: 'mixed' }),
    );
    expect(w.status).toBe('done');
    const qs = w.output.questions as {
      type: string;
      marks: number;
      body: unknown;
      prompt: string;
      difficulty: string;
    }[];
    const tally = (t: string) => qs.filter((q) => q.type === t);
    expect(tally('mcq')).toHaveLength(3);
    expect(tally('true_false')).toHaveLength(2);
    expect(tally('short_answer').map((q) => q.marks)).toEqual([2, 2]);
    expect(tally('matching')[0]?.marks).toBe(4);
    expect(qs.reduce((n, q) => n + q.marks, 0)).toBe(3 + 2 + 4 + 2 + 4 + 5);
    for (const q of qs) expect(() => parseBody(q.type as never, q.body), q.type).not.toThrow();
    expect(qs.every((q) => /Cell structure/.test(`${q.prompt}${text(q.body)}`))).toBe(true);
    expect(new Set(qs.map((q) => q.difficulty)).size).toBeGreaterThan(1);
  });

  it('prints as a sheet for students; the answer key is a separate print with the answers', async () => {
    const w = await done(teacher.cookie, 'worksheet', lesson('Print topic', { parts }));
    const sheet = await h.ok<any>(
      h.call('GET', `/ai-tools/generations/${w.id}/print`, teacher.cookie),
    );
    expect(sheet.label).toBe('AI-generated draft, check before use');
    expect(sheet.sections.map((x: { id: string }) => x.id)).toEqual([
      'mcq',
      'true_false',
      'short_answer',
      'fill_blank',
      'matching',
      'long_answer',
    ]);
    expect(sheet.totalMarks).toBe(20);
    expect(text(sheet)).not.toMatch(/"key"/);
    expect(text(sheet)).not.toMatch(/correctId/);
    const key = await h.ok<any>(
      h.call('GET', `/ai-tools/generations/${w.id}/print?key=1`, teacher.cookie),
    );
    expect(key.sections[0].questions[0].key).toMatch(/^\(b\) Print topic two/);
    expect(key.sections[1].questions[0].key).toBe('True');
    const lp = await done(teacher.cookie, 'lesson_plan', lesson('Print plan'));
    expect(
      (await h.call('GET', `/ai-tools/generations/${lp.id}/print`, teacher.cookie)).statusCode,
    ).toBe(409);
    expect(
      (await h.call('GET', `/ai-tools/generations/${w.id}/print`, other.cookie)).statusCode,
    ).toBe(404);
  });

  it('a fixed difficulty applies to every question', async () => {
    const w = await done(
      teacher.cookie,
      'worksheet',
      lesson('Atoms', { parts: [{ type: 'mcq', count: 2, marks: 1 }], difficulty: 'hard' }),
    );
    expect(w.output.questions.map((q: { difficulty: string }) => q.difficulty)).toEqual([
      'hard',
      'hard',
    ]);
  });

  it("saving into the question bank is the teacher's action; reads-alike questions are skipped", async () => {
    // A subject comes from a course, and a course from a class.
    const y = await h.ok<{ id: string }>(
      h.call('POST', '/academics/sessions', h.adminA, {
        name: 'Bank year',
        startsOn: '2030-01-01',
        endsOn: '2030-12-31',
      }),
      201,
    );
    const sec = await h.ok<{ id: string }>(
      h.call('POST', '/academics/sections', h.adminA, { name: 'Bank', sessionId: y.id }),
      201,
    );
    const klass = await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', h.adminA, { sectionId: sec.id, name: 'Bank 5' }),
      201,
    );
    const { subjectId } = await h.course(h.adminA, klass.id, 'Bank science');
    const w = await done(
      teacher.cookie,
      'worksheet',
      lesson('Bank topic', {
        parts: [
          { type: 'mcq', count: 2, marks: 2 },
          { type: 'fill_blank', count: 1, marks: 1 },
        ],
      }),
    );
    const inBank = async () =>
      await h.ok<{ prompt: string; difficulty: string | null }[]>(
        h.call('GET', `/quizzes/bank?subjectId=${subjectId}`, teacher.cookie),
      );
    expect(await inBank()).toHaveLength(0); // nothing reaches the bank by itself
    const r = await h.ok<{ saved: number; skipped: unknown[] }>(
      h.call('POST', `/ai-tools/generations/${w.id}/save-to-bank`, teacher.cookie, { subjectId }),
    );
    expect(r).toMatchObject({ saved: 3, skipped: [] });
    const rows = await inBank();
    expect(rows).toHaveLength(3);
    expect(rows.every((x) => x.difficulty)).toBe(true);
    const again = await h.ok<{ saved: number; skipped: unknown[] }>(
      h.call('POST', `/ai-tools/generations/${w.id}/save-to-bank`, teacher.cookie, { subjectId }),
    );
    expect(again.saved).toBe(0);
    expect(again.skipped).toHaveLength(3);
    // choosing questions
    const w2 = await done(
      teacher.cookie,
      'worksheet',
      lesson('Quantum entanglement', { parts: [{ type: 'true_false', count: 2, marks: 1 }] }),
    );
    const one = await h.ok<{ saved: number }>(
      h.call('POST', `/ai-tools/generations/${w2.id}/save-to-bank`, teacher.cookie, {
        questionIds: [w2.output.questions[0].id],
        subjectId,
      }),
    );
    expect(one.saved).toBe(1);
  });
});

describe('malformed answers', () => {
  it('one bad answer is retried once, saying what was wrong', async () => {
    const before = calls.length;
    mode.fn = (p, n) =>
      n === before + 1
        ? { status: 200, text: 'Sure! Here is the plan: {"title": ' }
        : { status: 200 };
    const g = await done(teacher.cookie, 'lesson_plan', lesson('Retry topic'));
    expect(g.status).toBe('done');
    expect(calls.length - before).toBe(2);
    expect(calls[before + 1]?.user).toMatch(/previous answer could not be used/);
    expect(text(g.output)).toMatch(/Retry topic/);
  });

  it('two bad answers: a long kind is reported as failed with no content, a short kind saves nothing', async () => {
    mode.fn = () => ({ status: 200, text: '{"title": "only a title"}' });
    const before = calls.length;
    const g = await done(teacher.cookie, 'lesson_plan', lesson('Bad twice'));
    expect(calls.length - before).toBe(2);
    expect(g).toMatchObject({ status: 'failed', errorCode: 'AI_BAD_OUTPUT', output: null });
    expect(g.errorMessage).toMatch(/nothing was saved/);

    const n = await count(teacher.cookie);
    const r = await make(teacher.cookie, 'explanation', lesson('Bad twice short'));
    expect(r.statusCode).toBe(503);
    expect(r.json().code).toBe('AI_BAD_OUTPUT');
    expect(await count(teacher.cookie)).toBe(n);
  });

  it('fenced JSON with chatter around it is accepted', async () => {
    mode.fn = (p) => ({
      status: 200,
      text: `Here you go:\n\`\`\`json\n${recorded(p)}\n\`\`\`\nGood luck!`,
    });
    const g = await done(teacher.cookie, 'explanation', lesson('Fenced'));
    expect(g.status).toBe('done');
  });

  it('a failed run can be retried by its owner and then finishes', async () => {
    mode.fn = () => ({ status: 200, text: 'not json at all' });
    const f = await done(teacher.cookie, 'lesson_plan', lesson('Retry later'));
    expect(f.status).toBe('failed');
    mode.fn = () => ({ status: 200 });
    const r = await h.call('POST', `/ai-tools/generations/${f.id}/retry`, teacher.cookie);
    expect(r.statusCode).toBe(202);
    await settle(h.db);
    const g = await h.ok<any>(h.call('GET', `/ai-tools/generations/${f.id}`, teacher.cookie));
    expect(g.status).toBe('done');
    // a finished one cannot be "retried"
    expect(
      (await h.call('POST', `/ai-tools/generations/${f.id}/retry`, teacher.cookie)).statusCode,
    ).toBe(409);
  });
});

describe('provider down or over budget: a clear message and nothing half-saved', () => {
  it('provider down: a short kind says so and leaves no row and uses no quota', async () => {
    const used = (await h.ok<{ used: number }>(h.call('GET', '/ai-tools/status', teacher.cookie)))
      .used;
    const n = await count(teacher.cookie);
    mode.fn = () => ({ status: 503 });
    const r = await make(teacher.cookie, 'explanation', lesson('Down'));
    expect(r.statusCode).toBe(503);
    expect(r.json()).toMatchObject({ code: 'AI_UNAVAILABLE', canonicalCode: 'UNAVAILABLE' });
    expect(r.json().title).toMatch(/nothing was saved/);
    expect(await count(teacher.cookie)).toBe(n);
    expect(
      (await h.ok<{ used: number }>(h.call('GET', '/ai-tools/status', teacher.cookie))).used,
    ).toBe(used);
  });

  it('provider down: a long kind ends as failed, with no content, and says why', async () => {
    mode.fn = () => ({ status: 500 });
    const g = await done(teacher.cookie, 'worksheet', lesson('Down long', { parts }));
    expect(g).toMatchObject({ status: 'failed', errorCode: 'AI_UNAVAILABLE', output: null });
    const bank = await h.ok<unknown[]>(h.call('GET', '/quizzes/bank', teacher.cookie));
    expect(text(bank)).not.toMatch(/Down long/);
  });

  it('after a provider error the next calls are refused for a while without calling out', async () => {
    mode.fn = () => ({ status: 503 });
    await make(teacher.cookie, 'explanation', lesson('First failure'));
    const before = calls.length;
    mode.fn = () => ({ status: 200 });
    const r = await make(teacher.cookie, 'explanation', lesson('During the pause'));
    expect(r.statusCode).toBe(503);
    expect(calls.length).toBe(before);
  });

  it('AI switched off on the server: a clear message, no row, no call', async () => {
    const off = new AiService(
      { ...(ai as unknown as { env: object }).env, AI_PROVIDER: 'off' } as never,
      h.db,
    );
    expect(
      await off.complete({ tenant: 'x', feature: 'teacher.lesson_plan', user: 'x' }),
    ).toBeNull();
  });

  it('the monthly quota is kept in the database and refuses the next generation', async () => {
    const q = await seedTenant(h.db, 'quota');
    track(q.institutionId);
    const owner = (await h.login({ email: q.ownerEmail, password: PASSWORD })).cookie;
    await h.ok(
      h.call('PUT', '/ai-tools/settings', owner, {
        enabled: true,
        monthlyQuota: 2,
        disabledRoles: [],
      }),
      204,
    );
    const before = calls.length;
    for (const t of ['Quota one', 'Quota two'])
      expect((await make(owner, 'explanation', lesson(t))).statusCode).toBe(201);
    const r = await make(owner, 'explanation', lesson('Quota three'));
    expect(r.statusCode).toBe(429);
    expect(r.json()).toMatchObject({
      code: 'AI_QUOTA_EXCEEDED',
      canonicalCode: 'RESOURCE_EXHAUSTED',
    });
    expect(calls.length - before).toBe(2);
    const st = await h.ok<{ monthlyQuota: number; used: number; remaining: number }>(
      h.call('GET', '/ai-tools/status', owner),
    );
    expect(st).toMatchObject({ monthlyQuota: 2, used: 2, remaining: 0 });
    // a long kind is refused before it is queued: no row
    const long = await make(owner, 'lesson_plan', lesson('Quota long'));
    expect(long.statusCode).toBe(429);
    expect(
      (await h.ok<{ total: number }>(h.call('GET', '/ai-tools/generations', owner))).total,
    ).toBe(2);
    // the counters live in the database table, per institute
    const rows = await h.db.withTenant({ tenantId: q.institutionId, campus: ALL_CAMPUSES }, (tx) =>
      tx.execute<{ requests: number }>(
        sql`select sum(requests)::int as requests from ai_usage_tenant where feature like 'teacher.%'`,
      ),
    );
    expect(rows.rows[0]?.requests).toBe(2);
  });

  it('parallel generations cannot overspend the quota', async () => {
    const q = await seedTenant(h.db, 'race');
    track(q.institutionId);
    const owner = (await h.login({ email: q.ownerEmail, password: PASSWORD })).cookie;
    await h.ok(
      h.call('PUT', '/ai-tools/settings', owner, {
        enabled: true,
        monthlyQuota: 3,
        disabledRoles: [],
      }),
      204,
    );
    const before = calls.length;
    const all = await Promise.all(
      Array.from({ length: 8 }, (_, i) => make(owner, 'explanation', lesson(`Race ${i} ${i * 7}`))),
    );
    const codes = all.map((r) => r.statusCode).sort();
    expect(codes.filter((c) => c === 201)).toHaveLength(3);
    expect(codes.filter((c) => c === 429)).toHaveLength(5);
    expect(calls.length - before).toBe(3);
  });

  it('an institute may lower its quota but never raise it above the server ceiling', async () => {
    const r = await h.call('PUT', '/ai-tools/settings', h.adminA, {
      enabled: true,
      monthlyQuota: 501,
      disabledRoles: [],
    });
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe('VALIDATION_FAILED');
    const s = await h.ok<{ ceiling: number; monthlyQuota: number | null }>(
      h.call('GET', '/ai-tools/settings', h.adminA),
    );
    expect(s.ceiling).toBe(500);
  });
});

describe('privacy: no names or personal details reach the provider', () => {
  const student = async (name: string, guardian: string) => {
    const username = `kid.${newKey().slice(0, 8)}`;
    await h.ok(
      h.call('POST', '/people/students', h.adminA, {
        name,
        username,
        guardian: { name: guardian, email: `g-${username}@example.test`, phone: '0300 1234567' },
      }),
      201,
    );
  };

  it('seeded student and guardian names, phones, emails and CNICs are removed from the prompt', async () => {
    await student(NAMES[0] as string, NAMES[1] as string);
    const before = calls.length;
    const g = await make(
      teacher.cookie,
      'lesson_plan',
      lesson(`Reading with ${NAMES[0]}`, {
        objectives: [`${NAMES[1]} to practise comprehension`],
        notes: `${NAMES[0]} struggles. ayesha NOOR khan's mother is on 0300-1234567 / +92 301 7654321, mail farhan@example.com, CNIC 35202-1234567-1. Also ${NAMES[1]}.`,
      }),
    );
    expect(g.statusCode).toBe(202);
    const body = g.json() as { id: string; redactions: number };
    expect(body.redactions).toBeGreaterThanOrEqual(7);
    await settle(h.db);
    const prompt = calls
      .slice(before)
      .map((c) => `${c.system}\n${c.user}`)
      .join('\n');
    for (const bad of [
      'Ayesha',
      'Noor',
      'Khan',
      'Farhan',
      'Siddiqui',
      '1234567',
      '7654321',
      'example.com',
      '35202',
    ])
      expect(prompt, bad).not.toMatch(new RegExp(bad, 'i'));
    expect(prompt).toMatch(/\[name\]/);
    // what is stored is the scrubbed version too
    const saved = await h.ok<any>(
      h.call('GET', `/ai-tools/generations/${body.id}`, teacher.cookie),
    );
    expect(text(saved.inputs)).not.toMatch(/Ayesha|Farhan|0300|example\.com|35202/i);
  });

  it('the same holds for the short kinds, regenerate, and the exam-question prompts', async () => {
    const before = calls.length;
    const e = await h.call('POST', '/ai-tools/generations', teacher.cookie, {
      kind: 'explanation',
      idempotencyKey: newKey(),
      inputs: lesson('Gravity', { notes: `For ${NAMES[0]}` }),
    });
    expect(e.statusCode).toBe(201);
    const plan = await done(teacher.cookie, 'lesson_plan', lesson('Gravity'));
    // the teacher edits a section and types a name into it; the rewrite prompt must not carry it
    const sections = plan.output.sections.map((s: { id: string; steps: string[] }) =>
      s.id === 's2' ? { ...s, steps: [`Ask ${NAMES[1]} to demonstrate`] } : s,
    );
    await h.ok(
      h.call('PATCH', `/ai-tools/generations/${plan.id}`, teacher.cookie, {
        output: { ...plan.output, sections },
      }),
    );
    await h.ok(
      h.call('POST', `/ai-tools/generations/${plan.id}/regenerate`, teacher.cookie, { part: 's2' }),
    );
    const prompt = calls
      .slice(before)
      .map((c) => `${c.system}\n${c.user}`)
      .join('\n');
    expect(prompt).not.toMatch(/Ayesha|Farhan|Siddiqui/i);
    expect(calls.slice(before).some((c) => /regenerate one section/.test(c.user))).toBe(true);
  });

  it('every prompt of this whole file is free of the seeded names (a last sweep)', () => {
    const all = allCalls.map((c) => `${c.system}\n${c.user}`).join('\n');
    for (const n of NAMES.flatMap((x) => x.split(' '))) expect(all).not.toMatch(new RegExp(n, 'i'));
    expect(allCalls.length).toBeGreaterThan(20);
  });
});

describe('editing, regenerating one part, deleting', () => {
  it('a teacher edits the text; an invalid edit is refused and changes nothing', async () => {
    const g = await done(teacher.cookie, 'lesson_plan', lesson('Edit me'));
    const sections = g.output.sections.map((s: { id: string }) =>
      s.id === 's1' ? { ...s, heading: 'My own warm-up' } : s,
    );
    const ok = await h.ok<any>(
      h.call('PATCH', `/ai-tools/generations/${g.id}`, teacher.cookie, {
        title: 'Renamed',
        output: { ...g.output, sections },
      }),
    );
    expect(ok.title).toBe('Renamed');
    expect(ok.output.sections[0].heading).toBe('My own warm-up');
    const bad = await h.call('PATCH', `/ai-tools/generations/${g.id}`, teacher.cookie, {
      output: { ...g.output, sections: [] },
    });
    expect(bad.statusCode).toBe(400);
    const now = await h.ok<any>(h.call('GET', `/ai-tools/generations/${g.id}`, teacher.cookie));
    expect(now.output.sections[0].heading).toBe('My own warm-up');
    expect(
      (await h.call('PATCH', `/ai-tools/generations/${g.id}`, teacher.cookie, {})).statusCode,
    ).toBe(400);
  });

  it('regenerating one section leaves every other section alone and keeps the id', async () => {
    const g = await done(teacher.cookie, 'lesson_plan', lesson('Regen topic'));
    const r = await h.ok<any>(
      h.call('POST', `/ai-tools/generations/${g.id}/regenerate`, teacher.cookie, { part: 's3' }),
    );
    expect(r.output.sections[2]).toMatchObject({ id: 's3', heading: 'Rewritten Regen topic' });
    expect(r.output.sections.filter((_: unknown, i: number) => i !== 2)).toEqual(
      g.output.sections.filter((_: unknown, i: number) => i !== 2),
    );
    expect(calls.at(-1)?.temperature).toBeGreaterThan(0.5);
    expect(
      (
        await h.call('POST', `/ai-tools/generations/${g.id}/regenerate`, teacher.cookie, {
          part: 'nope',
        })
      ).statusCode,
    ).toBe(404);
  });

  it('regenerating a worksheet question keeps its type, marks and place', async () => {
    const g = await done(teacher.cookie, 'worksheet', lesson('Regen questions', { parts }));
    const old = g.output.questions[4]; // a short answer
    const r = await h.ok<any>(
      h.call('POST', `/ai-tools/generations/${g.id}/regenerate`, teacher.cookie, { part: old.id }),
    );
    const now = r.output.questions[4];
    expect(now).toMatchObject({ id: old.id, type: old.type, marks: old.marks });
    expect(now.prompt).not.toBe(old.prompt);
    expect(r.output.questions).toHaveLength(g.output.questions.length);
    for (const q of r.output.questions) expect(() => parseBody(q.type, q.body)).not.toThrow();
  });

  it('a queued or failed generation cannot be edited; an archived one disappears', async () => {
    mode.fn = () => ({ status: 200, text: 'junk' });
    const f = await done(teacher.cookie, 'lesson_plan', lesson('Failed edit'));
    expect(
      (await h.call('PATCH', `/ai-tools/generations/${f.id}`, teacher.cookie, { title: 'x' }))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await h.call('POST', `/ai-tools/generations/${f.id}/regenerate`, teacher.cookie, {
          part: 's1',
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (await h.call('DELETE', `/ai-tools/generations/${f.id}`, teacher.cookie)).statusCode,
    ).toBe(204);
    expect((await h.call('GET', `/ai-tools/generations/${f.id}`, teacher.cookie)).statusCode).toBe(
      404,
    );
  });

  it('a run lost to a restart shows as failed and can be retried', async () => {
    const g = await done(teacher.cookie, 'lesson_plan', lesson('Lost run'));
    await h.db.withTenant({ tenantId: h.A.institutionId, campus: ALL_CAMPUSES }, (tx) =>
      tx.execute(
        sql`update ai_generations set status = 'running', output = null, updated_at = now() - interval '30 minutes' where id = ${g.id}`,
      ),
    );
    const lost = await h.ok<any>(h.call('GET', `/ai-tools/generations/${g.id}`, teacher.cookie));
    expect(lost).toMatchObject({ status: 'failed', errorCode: 'AI_UNAVAILABLE' });
    expect(
      (await h.call('POST', `/ai-tools/generations/${g.id}/retry`, teacher.cookie)).statusCode,
    ).toBe(202);
    await settle(h.db);
    expect(
      (await h.ok<any>(h.call('GET', `/ai-tools/generations/${g.id}`, teacher.cookie))).status,
    ).toBe('done');
  });

  it('the list filters, searches and paginates', async () => {
    const all = await h.ok<{ rows: { kind: string; title: string }[]; total: number }>(
      h.call('GET', '/ai-tools/generations?pageSize=5', teacher.cookie),
    );
    expect(all.rows).toHaveLength(5);
    expect(all.total).toBeGreaterThan(5);
    const ex = await h.ok<{ rows: { kind: string }[] }>(
      h.call('GET', '/ai-tools/generations?kind=explanation', teacher.cookie),
    );
    expect(ex.rows.length).toBeGreaterThan(0);
    expect(ex.rows.every((r) => r.kind === 'explanation')).toBe(true);
    const q = await h.ok<{ rows: { title: string }[] }>(
      h.call('GET', '/ai-tools/generations?q=regen%20topic', teacher.cookie),
    );
    expect(q.rows.every((r) => /regen topic/i.test(r.title))).toBe(true);
    const inj = await h.call(
      'GET',
      `/ai-tools/generations?q=${encodeURIComponent("'; drop table ai_generations; --")}`,
      teacher.cookie,
    );
    expect(inj.statusCode).toBe(200);
    expect(
      (await h.call('GET', '/ai-tools/generations?pageSize=500', teacher.cookie)).statusCode,
    ).toBe(400);
  });

  it('XSS-looking text is stored as plain text and returned as JSON, not interpreted', async () => {
    const g = await done(teacher.cookie, 'explanation', lesson('<script>alert(1)</script>'));
    expect(g.title).toBe('Topic explanation: <script>alert(1)</script>');
    expect(g.output.title).toBe('Understanding <script>alert(1)</script>');
  });
});

describe('who may use it', () => {
  it('generations are private: another teacher, an administrator and another institute get 404', async () => {
    const g = await done(teacher.cookie, 'explanation', lesson('Private'));
    for (const c of [other.cookie, h.adminA, h.adminB]) {
      expect((await h.call('GET', `/ai-tools/generations/${g.id}`, c)).statusCode).toBe(404);
      expect(
        (await h.call('PATCH', `/ai-tools/generations/${g.id}`, c, { title: 'x' })).statusCode,
      ).toBe(404);
      expect((await h.call('DELETE', `/ai-tools/generations/${g.id}`, c)).statusCode).toBe(404);
      expect(
        (await h.call('POST', `/ai-tools/generations/${g.id}/regenerate`, c, { part: 's1' }))
          .statusCode,
      ).toBe(404);
    }
    const list = await h.ok<{ rows: { id: string }[] }>(
      h.call('GET', '/ai-tools/generations', other.cookie),
    );
    expect(list.rows.find((r) => r.id === g.id)).toBeUndefined();
  });

  it('needs ai:use: a member without it gets 403 on every route', async () => {
    const { addMember } = await import('./fixtures.js');
    const m = await addMember(h.db, h.A, 'noai', ['results:read']);
    const cookie = (await h.login({ email: m.email, password: PASSWORD })).cookie;
    const routes: [string, string][] = [
      ['GET', '/ai-tools/status'],
      ['GET', '/ai-tools/generations'],
      ['GET', '/ai-tools/templates'],
    ];
    for (const [method, url] of routes)
      expect((await h.call(method as 'GET', url, cookie)).statusCode, url).toBe(403);
    expect((await make(cookie, 'explanation', lesson('x'))).statusCode).toBe(403);
  });

  it('is an Enterprise feature: a Basic-plan institute is refused with PLAN_FEATURE_NOT_INCLUDED', async () => {
    const b = await seedTenant(h.db, 'basic', { plan: 'basic' });
    track(b.institutionId);
    const owner = (await h.login({ email: b.ownerEmail, password: PASSWORD })).cookie;
    const before = calls.length;
    const r = await make(owner, 'explanation', lesson('x'));
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe('PLAN_FEATURE_NOT_INCLUDED');
    expect((await h.call('GET', '/ai-tools/status', owner)).statusCode).toBe(403);
    expect(calls.length).toBe(before);
    const plans = await h.db.global((tx) =>
      tx.execute<{ key: string; f: string[] }>(
        sql`select key, features as f from plans where key in ('basic', 'standard', 'enterprise')`,
      ),
    );
    const has = Object.fromEntries(plans.rows.map((p) => [p.key, p.f.includes('ai_teacher')]));
    expect(has).toEqual({ basic: false, standard: false, enterprise: true });
  });

  it('teachers and administrators hold ai:use; settings and analytics are for settings:manage only', async () => {
    for (const c of [teacher.cookie, h.adminA])
      expect((await h.call('GET', '/ai-tools/status', c)).statusCode).toBe(200);
    expect((await h.call('GET', '/ai-tools/settings', teacher.cookie)).statusCode).toBe(403);
    expect(
      (
        await h.call('PUT', '/ai-tools/settings', teacher.cookie, {
          enabled: false,
          monthlyQuota: null,
          disabledRoles: [],
        })
      ).statusCode,
    ).toBe(403);
    expect((await h.call('GET', '/ai-tools/usage', teacher.cookie)).statusCode).toBe(403);
  });

  it('AI Settings: a role switched off, or AI switched off, gives AI_DISABLED without calling the model', async () => {
    const s = await seedTenant(h.db, 'settings');
    track(s.institutionId);
    const owner = (await h.login({ email: s.ownerEmail, password: PASSWORD })).cookie;
    const t = await h.teacher(owner);
    const before = calls.length;
    expect((await make(t.cookie, 'explanation', lesson('Roles on'))).statusCode).toBe(201);
    await h.ok(
      h.call('PUT', '/ai-tools/settings', owner, {
        enabled: true,
        monthlyQuota: null,
        disabledRoles: ['teacher'],
      }),
      204,
    );
    const off = await make(t.cookie, 'explanation', lesson('Roles off'));
    expect(off.statusCode).toBe(403);
    expect(off.json().code).toBe('AI_DISABLED');
    expect((await make(owner, 'explanation', lesson('Owner still can'))).statusCode).toBe(201);
    await h.ok(
      h.call('PUT', '/ai-tools/settings', owner, {
        enabled: false,
        monthlyQuota: null,
        disabledRoles: [],
      }),
      204,
    );
    expect((await make(owner, 'explanation', lesson('All off'))).json().code).toBe('AI_DISABLED');
    expect(calls.length - before).toBe(2);
    const bad = await h.call('PUT', '/ai-tools/settings', owner, {
      enabled: true,
      monthlyQuota: null,
      disabledRoles: ['no_such_role'],
    });
    expect(bad.statusCode).toBe(400);
    const set = await h.ok<{ roles: { key: string }[]; disabledRoles: string[]; enabled: boolean }>(
      h.call('GET', '/ai-tools/settings', owner),
    );
    expect(set.enabled).toBe(false);
    expect(set.roles.map((r) => r.key)).toEqual(expect.arrayContaining(['teacher', 'owner']));
    // audited
    const audit = await h.db.withTenant({ tenantId: s.institutionId, campus: ALL_CAMPUSES }, (tx) =>
      tx.execute<{ action: string }>(
        sql`select action from audit_log where action like 'ai.%' order by at`,
      ),
    );
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['ai.generated', 'ai.settings_changed']),
    );
  });

  it('usage analytics show counters and who made what, never content', async () => {
    const u = await h.ok<{
      days: { requests: number }[];
      kinds: { kind: string }[];
      people: { name: string; made: number }[];
      used: number;
    }>(h.call('GET', '/ai-tools/usage?days=30', h.adminA));
    expect(u.days.reduce((n, d) => n + d.requests, 0)).toBeGreaterThan(5);
    expect(u.kinds.map((k) => k.kind)).toEqual(
      expect.arrayContaining(['lesson_plan', 'explanation']),
    );
    expect(u.people.some((p) => p.made > 0)).toBe(true);
    expect(text(u)).not.toMatch(/Photosynthesis/);
    expect((await h.call('GET', '/ai-tools/usage?days=500', h.adminA)).statusCode).toBe(400);
  });

  it('usage counters are tenant data: another institute sees none of them', async () => {
    const mine = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from ai_usage_tenant`),
    );
    const theirs = await h.db.withTenant(
      { tenantId: h.B.institutionId, campus: ALL_CAMPUSES },
      (tx) => tx.execute<{ n: number }>(sql`select count(*)::int as n from ai_usage_tenant`),
    );
    expect(mine.rows[0]?.n).toBeGreaterThan(0);
    expect(theirs.rows[0]?.n).toBe(0);
    const g = await h.db.withTenant({ tenantId: h.B.institutionId, campus: ALL_CAMPUSES }, (tx) =>
      tx.execute<{ n: number }>(sql`select count(*)::int as n from ai_generations`),
    );
    expect(g.rows[0]?.n).toBe(0);
  });
});

describe('template library', () => {
  it('shared presets are seen by colleagues, private ones are not, and only an owner (or admin) removes one', async () => {
    const inputs = lesson('Template topic');
    const shared = await h.ok<{ id: string }>(
      h.call('POST', '/ai-tools/templates', teacher.cookie, {
        kind: 'lesson_plan',
        name: 'Grade 5 science',
        inputs,
        shared: true,
      }),
      201,
    );
    const priv = await h.ok<{ id: string }>(
      h.call('POST', '/ai-tools/templates', teacher.cookie, {
        kind: 'lesson_plan',
        name: 'Mine only',
        inputs,
        shared: false,
      }),
      201,
    );
    const seen = await h.ok<{ id: string; mine: boolean; owner: string }[]>(
      h.call('GET', '/ai-tools/templates?kind=lesson_plan', other.cookie),
    );
    expect(seen.find((t) => t.id === shared.id)).toMatchObject({ mine: false });
    expect(seen.find((t) => t.id === priv.id)).toBeUndefined();
    expect(
      (await h.call('DELETE', `/ai-tools/templates/${shared.id}`, other.cookie)).statusCode,
    ).toBe(404);
    expect((await h.call('DELETE', `/ai-tools/templates/${shared.id}`, h.adminA)).statusCode).toBe(
      204,
    );
    expect(
      (await h.call('DELETE', `/ai-tools/templates/${priv.id}`, teacher.cookie)).statusCode,
    ).toBe(204);
    // another institute never sees them
    expect((await h.ok<unknown[]>(h.call('GET', '/ai-tools/templates', h.adminB))).length).toBe(0);
  });

  it('a preset is checked like a real run', async () => {
    const r = await h.call('POST', '/ai-tools/templates', teacher.cookie, {
      kind: 'worksheet',
      name: 'bad',
      inputs: lesson('x', { parts: [] }),
    });
    expect(r.statusCode).toBe(400);
  });
});
