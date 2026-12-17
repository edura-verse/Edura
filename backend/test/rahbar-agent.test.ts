import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIONS } from '../src/modules/assistant/actions.js';
import { harness } from './harness.js';

// Rahbar with Gemini (agent.ts): reads through the MCP tools with people as codes, proposes changes
// as cards, and changes nothing until the person confirms. Google is a stand-in.
const ON = {
  AI_PROVIDER: 'gemini',
  GEMINI_API_KEY: 'AIza-FAKE-0123456789abcdefghij',
  AI_MODELS: 'm-b',
};

let prompts: string[] = [];
let reply: (prompt: string) => string;
const says = (text: string) =>
  new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 },
    }),
  );

beforeEach(() => {
  prompts = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    const prompt = body.contents[0].parts[0].text as string;
    prompts.push(`${body.systemInstruction?.parts?.[0]?.text ?? ''}\n${prompt}`);
    return says(reply(prompt));
  });
});
afterEach(() => vi.unstubAllGlobals());

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let kid: Awaited<ReturnType<H['student']>>;
let kidName: string;

beforeAll(async () => {
  h = await harness(ON);
  kid = await h.student(h.adminA);
  kidName = `Kid ${kid.username}`;
  // Fee vouchers are a "coded" tool: one row per person, each person a code.
  await h.ok(
    h.call('POST', '/fees/vouchers', h.adminA, {
      title: 'Tuition',
      amountPkr: 1000,
      dueOn: '2026-12-31',
      studentUserIds: [kid.userId],
    }),
    201,
  );
}, 120_000);
afterAll(async () => {
  await h.close();
});

interface Card {
  name: string;
  fields: { key: string; value: string; options?: { value: string; label: string }[] }[];
}
const ask = (text: string, cookie = h.adminA) => h.call('POST', '/assistant/ask', cookie, { text });

describe('Rahbar agent', () => {
  it('reads with a tool, sees people only as codes, and answers with their real names', async () => {
    reply = (p) => {
      if (!p.includes('\nEdura: ')) return '{"tool":"fee_vouchers","args":{}}';
      const code = /P-[0-9A-F]{10}/.exec(p)?.[0];
      return JSON.stringify({ answer: `Your students:\n- ${code}` });
    };
    const r = await ask('who has fees due');
    expect(r.statusCode, r.body).toBe(200);
    const a = r.json() as { kind: string; title: string; lines: string[] };
    expect(a.kind).toBe('answer');
    expect(a.lines.join(' ')).toContain(kidName);
    // The model never saw the name.
    expect(prompts.length).toBe(2);
    for (const p of prompts) expect(p).not.toContain(kidName);
  });

  it('proposes a change as a card and makes it only when the person confirms', async () => {
    const username = `ali.${Date.now().toString(36)}`;
    reply = () =>
      JSON.stringify({
        action: 'add_student',
        values: {
          name: 'Ali Khan',
          username,
          // Nested, as real models often send it.
          guardian: {
            name: 'Sana Khan',
            email: `${username}@example.test`,
            phone: '0300 1234567',
          },
        },
      });
    const r = await ask('add a student Ali Khan');
    expect(r.statusCode, r.body).toBe(200);
    const a = r.json() as { kind: string; card: Card };
    expect(a.kind).toBe('action');
    expect(a.card.name).toBe('add_student');
    const values = Object.fromEntries(a.card.fields.map((f) => [f.key, f.value]));
    expect(values).toMatchObject({ name: 'Ali Khan', username, 'guardian.name': 'Sana Khan' });
    // Proposed, not done.
    const before = await h.ok<{ name: string }[]>(h.call('GET', '/people/students', h.adminA));
    expect(before.some((s) => s.name === 'Ali Khan')).toBe(false);

    const done = await h.call('POST', '/assistant/act', h.adminA, {
      action: 'add_student',
      values,
    });
    expect(done.statusCode, done.body).toBe(200);
    const d = done.json() as { title: string; lines: string[]; link: string };
    expect(d.title).toBe('Student added.');
    expect(d.lines.some((l) => l.startsWith('Temporary password: '))).toBe(true);
    expect(d.link).toBe('/students');
    const after = await h.ok<{ name: string }[]>(h.call('GET', '/people/students', h.adminA));
    expect(after.some((s) => s.name === 'Ali Khan')).toBe(true);
  });

  it("turns a person's code back into the person on the card", async () => {
    reply = (p) => {
      if (!p.includes('\nEdura: ')) return '{"tool":"fee_vouchers","args":{}}';
      const code = /P-[0-9A-F]{10}/.exec(p)?.[0];
      return JSON.stringify({
        action: 'edit_student_profile',
        values: { userId: code, gender: 'female' },
      });
    };
    const a = (await ask('make the student female')).json() as { card: Card };
    const f = Object.fromEntries(a.card.fields.map((x) => [x.key, x]));
    expect(f.userId?.value).toMatch(/^[0-9a-f-]{36}$/);
    expect(f.userId?.options?.some((o) => o.value === f.userId?.value)).toBe(true);
    expect(f.gender?.value).toBe('female');
  });

  it('the route still decides: a bad value is refused with its own error', async () => {
    const r = await h.call('POST', '/assistant/act', h.adminA, {
      action: 'add_student',
      values: { name: 'X' },
    });
    expect(r.statusCode).toBe(400);
  });

  it('a student is offered no staff actions and cannot run one', async () => {
    const cookie = await h.signIn({ school: h.A.slug, username: kid.username }, kid.tempPassword);
    reply = () => '{"answer":"ok"}';
    await ask('add a student', cookie);
    expect(prompts[0]).not.toContain('add_student');
    const r = await h.call('POST', '/assistant/act', cookie, {
      action: 'add_student',
      values: { name: 'Ali Khan' },
    });
    expect(r.statusCode).toBe(403);
  });

  it('a reply that is not the agreed JSON falls back to the engine', async () => {
    reply = () => 'sure! here you go';
    const r = await ask('how do I change my password');
    expect(r.statusCode, r.body).toBe(200);
    expect((r.json() as { kind: string }).kind).not.toBe('action');
  });

  it('every action and every choice list is a real route', () => {
    const f = h.app.getHttpAdapter().getInstance();
    for (const a of ACTIONS) {
      expect(f.hasRoute({ method: a.method, url: `/v1${a.path}` }), a.name).toBe(true);
      for (const x of a.fields)
        if (x.from)
          expect(
            f.hasRoute({ method: 'GET', url: `/v1${x.from.path.split('?')[0]}` }),
            `${a.name}.${x.key}`,
          ).toBe(true);
    }
    expect(new Set(ACTIONS.map((a) => a.name)).size).toBe(ACTIONS.length);
  });
});
