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

describe('recording a staff day by hand', () => {
  it('takes an earlier day and refuses one that has not happened', async () => {
    const t = await h.teacher(h.adminA);
    const record = (date: string) =>
      h.call('PUT', '/staff-attendance', h.adminA, { userId: t.userId, date, status: 'present' });
    expect((await record('2026-01-15')).statusCode).toBe(204);
    const later = await record('2999-01-15');
    expect(later.statusCode).toBe(400);
    expect(later.json()).toMatchObject({ code: 'ATTENDANCE_DATE_IN_FUTURE' });
  });
});
