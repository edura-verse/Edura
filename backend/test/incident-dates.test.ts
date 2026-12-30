import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
});
afterAll(async () => {
  await h?.close();
});

describe('when an incident happened', () => {
  const report = (occurredAt: string) =>
    h.call('POST', '/incidents', h.adminA, {
      category: 'behavior',
      severity: 'low',
      occurredAt,
      description: 'Pushed another pupil',
    });

  it('takes a time that has passed and refuses one that has not', async () => {
    expect((await report(new Date().toISOString())).statusCode).toBe(201);
    const later = await report(new Date(Date.now() + 86_400_000).toISOString());
    expect(later.statusCode).toBe(400);
    expect(later.json()).toMatchObject({ detail: [{ path: 'occurredAt' }] });
  });
});
