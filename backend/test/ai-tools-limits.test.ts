import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiService } from '../src/platform/ai/ai.service.js';
import { AI_ON, calls, installAdapter, newKey, resetAdapter } from './ai-tools-world.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let t1: { userId: string; cookie: string };
let t2: { userId: string; cookie: string };
let t3: { userId: string; cookie: string };

// A person may start 2 generations a minute; the institute gets a quarter of 8 model calls a minute (2).
beforeAll(async () => {
  installAdapter();
  h = await harness({ ...AI_ON, AI_USER_PER_MINUTE: '2', AI_MAX_REQUESTS_PER_MINUTE: '8' });
  t1 = await h.teacher(h.adminA);
  t2 = await h.teacher(h.adminA);
  t3 = await h.teacher(h.adminA);
}, 180_000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await h?.close();
});
beforeEach(() => resetAdapter());

const inputs = (topic: string) => ({ gradeLevel: 'Grade 5', subject: 'Science', topic });
const make = (cookie: string, topic: string, key = newKey()) =>
  h.call('POST', '/ai-tools/generations', cookie, {
    kind: 'explanation',
    inputs: inputs(topic),
    idempotencyKey: key,
  });

describe('rate limits hold', () => {
  it('a person gets 2 generations a minute; the third is 429 with Retry-After, and a repeat of an earlier one is free', async () => {
    const k = newKey();
    expect((await make(t1.cookie, 'Limit one', k)).statusCode).toBe(201);
    expect((await make(t1.cookie, 'Limit two')).statusCode).toBe(201);
    const before = calls.length;
    const third = await make(t1.cookie, 'Limit three');
    expect(third.statusCode).toBe(429);
    expect(third.json()).toMatchObject({ code: 'RATE_LIMITED' });
    expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
    expect(calls.length).toBe(before);
    // the same click again is the first generation, not a new one
    const again = await make(t1.cookie, 'Limit one', k);
    expect(again.statusCode).toBe(201);
    expect(calls.length).toBe(before);
  });

  it('an institute gets a quarter of the minute: further calls are refused, call nothing and use no quota', async () => {
    // t1 already used the institute's 2 calls this minute
    const before = calls.length;
    const used = (await h.ok<{ used: number }>(h.call('GET', '/ai-tools/status', t2.cookie))).used;
    const r = await make(t2.cookie, 'Share exhausted');
    expect(r.statusCode).toBe(429);
    expect(r.json().code).toBe('RATE_LIMITED');
    expect(calls.length).toBe(before);
    // the place reserved in the monthly quota was given back
    expect((await h.ok<{ used: number }>(h.call('GET', '/ai-tools/status', t3.cookie))).used).toBe(
      used,
    );
    const n = (await h.ok<{ total: number }>(h.call('GET', '/ai-tools/generations', t2.cookie)))
      .total;
    expect(n).toBe(0);
  });

  it("another institute is not affected by this one's use", async () => {
    const before = calls.length;
    expect((await make(h.adminB, 'Other institute')).statusCode).toBe(201);
    expect(calls.length - before).toBe(1);
    (h.app.get(AiService) as unknown as { pausedUntil: number }).pausedUntil = 0;
  });
});
