import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiService } from '../src/platform/ai/ai.service.js';
import {
  AI_ON,
  calls,
  installAdapter,
  newKey,
  resetAdapter,
  settle,
  track,
} from './ai-tools-world.js';
import { makePdf, type PdfLine } from './games/make-pdf.js';
import { harness } from './harness.js';

// The Quiz & Test Creator: a PDF, a request or both in; a question set out; and that set taken into
// an online quiz through the quiz routes. The model is the recorded adapter, not a real one.

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let ai: AiService;
let teacher: { userId: string; cookie: string };
const NAME = 'Ayesha Noor Khan';

beforeAll(async () => {
  installAdapter();
  h = await harness(AI_ON);
  track(h.A.institutionId);
  ai = h.app.get(AiService);
  teacher = await h.teacher(h.adminA);
  await h.ok(
    h.call('POST', '/people/teachers', h.adminA, {
      name: NAME,
      email: 'named@example.test',
      details: { salaryMinor: 100000 },
    }),
    201,
  );
}, 180_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await h?.close();
});
beforeEach(() => {
  resetAdapter();
  (ai as unknown as { pausedUntil: number }).pausedUntil = 0;
});
afterEach(async () => {
  await settle(h.db);
});

const page = (...lines: string[]): PdfLine[] => lines.map((l) => [l, 11]);
const upload = (bytes: Uint8Array, query = 'name=leaves.pdf', cookie = teacher.cookie) =>
  h.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: 'POST',
      url: `/v1/ai-tools/source?${query}`,
      headers: { cookie, 'content-type': 'application/octet-stream' },
      payload: Buffer.from(bytes),
    });

const parts = [
  { type: 'mcq', count: 2, marks: 1 },
  { type: 'fill_blank', count: 1, marks: 2 },
  { type: 'matching', count: 1, marks: 3 },
];
const inputs = (extra: Record<string, unknown>) => ({
  gradeLevel: 'Grade 7',
  subject: 'Science',
  parts,
  ...extra,
});
const make = (i: Record<string, unknown>) =>
  h.call('POST', '/ai-tools/generations', teacher.cookie, {
    kind: 'quiz',
    inputs: i,
    idempotencyKey: newKey(),
  });
async function done(i: Record<string, unknown>) {
  const r = await make(i);
  expect(r.statusCode, r.body).toBe(202);
  const { id } = r.json() as { id: string };
  await settle(h.db);
  return h.ok<any>(h.call('GET', `/ai-tools/generations/${id}`, teacher.cookie));
}

describe('reading a PDF', () => {
  it('answers with the text and the pages it came from', async () => {
    const r = await upload(
      makePdf([page('Leaves make food'), page('Roots drink water'), page('Stems carry it')]),
      'name=plants.pdf&from=2&to=3',
    );
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ name: 'plants.pdf', pages: 3, fromPage: 2, toPage: 3 });
    expect(r.json().text).toBe('Roots drink water\n\nStems carry it');
    expect(r.json().truncated).toBe(false);
    expect(calls).toHaveLength(0); // reading asks no model
  });

  it('a long file is cut at a whole page and says so', async () => {
    const long = page(...Array.from({ length: 40 }, (_, i) => `${i} ${'leaf '.repeat(18)}`));
    const r = await upload(makePdf(Array.from({ length: 14 }, () => long)));
    expect(r.statusCode, r.body).toBe(200);
    const s = r.json();
    expect(s.truncated).toBe(true);
    expect(s.toPage).toBeLessThan(14);
    expect(s.text.endsWith('leaf')).toBe(true); // a whole page, not half of one
    expect(s.text.length).toBeLessThanOrEqual(40_000);
  });

  it('refuses a PDF without text, a file that is not one, a bad range and a student', async () => {
    const blank = await upload(makePdf([[]]));
    expect(blank.json().code).toBe('AI_PDF_NO_TEXT');
    expect((await upload(new TextEncoder().encode('not a pdf'))).statusCode).toBe(415);
    expect((await upload(makePdf([page('One page')]), 'from=5')).statusCode).toBe(400);
    const signedOut = await upload(makePdf([page('One page')]), 'name=a.pdf', '');
    expect(signedOut.statusCode).toBe(401);
  });
});

describe('writing a test', () => {
  const source = (text: string) => ({
    name: 'leaves.pdf',
    pages: 1,
    fromPage: 1,
    toPage: 1,
    text,
  });

  it('needs a PDF or a request', async () => {
    const r = await make(inputs({}));
    expect(r.statusCode).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it('refuses half marks', async () => {
    const r = await make(
      inputs({ prompt: 'Leaves', parts: [{ type: 'mcq', count: 2, marks: 0.5 }] }),
    );
    expect(r.statusCode).toBe(400);
  });

  it('from a request alone', async () => {
    const g = await done(inputs({ prompt: 'A short test on how leaves make food' }));
    expect(g.status).toBe('done');
    expect(g.output.questions).toHaveLength(4);
    expect(g.title).toBe('Quiz or test: A short test on how leaves make food');
    expect(calls[0]?.user).toContain(
      'What the teacher wants: A short test on how leaves make food',
    );
    expect(calls[0]?.user).not.toContain('<<<SOURCE');
  });

  it('from a PDF alone: its text is sent without names, and does not come back to the page', async () => {
    const g = await done(
      inputs({ source: source(`${NAME} showed that chlorophyll traps light. Call 0300 1234567.`) }),
    );
    expect(g.status).toBe('done');
    expect(g.inputs.topic).toBe('leaves');
    expect(g.inputs.source).toEqual({ name: 'leaves.pdf', pages: 1, fromPage: 1, toPage: 1 });
    const sent = calls[0]?.user ?? '';
    expect(sent).toContain('<<<SOURCE');
    expect(sent).toContain('chlorophyll traps light');
    expect(sent).not.toMatch(/Ayesha|Khan|1234567/);
  });

  it('the largest PDF text still fits, and a rewritten question still reads it', async () => {
    const big = `photosynthesis ${'leaf '.repeat(7990)}`.slice(0, 40_000);
    const g = await done(inputs({ prompt: 'Keep it simple', source: source(big) }));
    expect(g.status).toBe('done');
    calls.length = 0;
    await h.ok(
      h.call('POST', `/ai-tools/generations/${g.id}/regenerate`, teacher.cookie, {
        part: g.output.questions[0].id,
      }),
    );
    expect(calls[0]?.user).toContain('<<<SOURCE');
    expect(calls[0]?.user).toContain('What the teacher wants: Keep it simple');
  });

  it('prints with an answer key', async () => {
    const g = await done(inputs({ prompt: 'Roots' }));
    const sheet = await h.ok<any>(
      h.call('GET', `/ai-tools/generations/${g.id}/print?key=1`, teacher.cookie),
    );
    expect(sheet.maxMarks).toBe(7);
  });

  it('a template keeps what was typed and never the PDF', async () => {
    const t = await h.call('POST', '/ai-tools/templates', teacher.cookie, {
      kind: 'quiz',
      name: 'Weekly test',
      inputs: inputs({ source: source('secret chapter text') }),
    });
    expect(t.statusCode, t.body).toBe(201);
    const list = await h.ok<any[]>(h.call('GET', '/ai-tools/templates?kind=quiz', teacher.cookie));
    expect(JSON.stringify(list)).not.toContain('secret chapter text');
    expect(list[0].inputs).toMatchObject({ prompt: '', topic: '' });
  });
});
