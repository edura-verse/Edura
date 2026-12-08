import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

type Log = {
  rows: { id: string; text: string; area: string; at: string; entityId: string | null }[];
  next: string | null;
  areas: { key: string; label: string }[];
  actors: { id: string; name: string }[];
};

describe('audit log API', () => {
  it('returns sentences, filters by area and pages with a cursor', async () => {
    for (let i = 0; i < 3; i++) await h.student(h.adminA);
    const p1 = await h.ok<Log>(h.call('GET', '/audit/log?area=people&limit=2', h.adminA));
    expect(p1.rows).toHaveLength(2);
    expect(p1.rows.every((r) => r.area === 'people')).toBe(true);
    expect(p1.rows[0]?.text).toMatch(/added student|updated/);
    expect(p1.next).toBeTruthy();
    const p2 = await h.ok<Log>(
      h.call(
        'GET',
        `/audit/log?area=people&limit=2&before=${encodeURIComponent(p1.next as string)}`,
        h.adminA,
      ),
    );
    expect(p2.rows[0]?.id).not.toBe(p1.rows[0]?.id);
    expect(p2.rows.some((r) => p1.rows.some((x) => x.id === r.id))).toBe(false);
    expect(new Date(p2.rows[0]?.at as string) <= new Date(p1.rows[1]?.at as string)).toBe(true);
    expect(p1.areas.map((a) => a.key)).toContain('other');
    expect(p1.actors.length).toBeGreaterThan(0);
  }, 60_000);

  it('names the person a row is about, even when the entry did not store the name', async () => {
    const k = await h.student(h.adminA);
    const log = await h.ok<Log>(h.call('GET', '/audit/log?area=people&limit=20', h.adminA));
    expect(log.rows.map((r) => r.text)).toContain(`alpha owner added student Kid ${k.username}`);
  }, 60_000);

  it('filters by person and by Pakistan-time day, and the old list route still returns an array of sentences', async () => {
    const log = await h.ok<Log>(h.call('GET', '/audit/log?limit=5', h.adminA));
    const actor = log.actors[0] as { id: string };
    const mine = await h.ok<Log>(h.call('GET', `/audit/log?actor=${actor.id}&limit=50`, h.adminA));
    expect(mine.rows.length).toBeGreaterThan(0);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
    const day = await h.ok<Log>(
      h.call('GET', `/audit/log?from=${today}&to=${today}&limit=5`, h.adminA),
    );
    expect(day.rows.length).toBeGreaterThan(0);
    const none = await h.ok<Log>(
      h.call('GET', '/audit/log?from=2001-01-01&to=2001-01-02', h.adminA),
    );
    expect(none.rows).toEqual([]);
    const old = await h.ok<{ text: string; area: string; action: string }[]>(
      h.call('GET', '/audit?action=people.&limit=3', h.adminA),
    );
    expect(Array.isArray(old)).toBe(true);
    expect(old[0]?.text).toBeTruthy();
    expect(old.every((r) => r.action.startsWith('people.'))).toBe(true);
  }, 60_000);

  it('shows one record history and keeps tenants apart', async () => {
    const k = await h.student(h.adminA);
    await h.ok(
      h.call('PATCH', `/people/students/${k.userId}/profile`, h.adminA, { admissionNo: 'Z1' }),
      204,
    );
    const mine = await h.ok<{ text: string }[]>(
      h.call('GET', `/audit/record/user/${k.userId}`, h.adminA),
    );
    expect(mine.some((r) => r.text.includes('profile'))).toBe(true);
    // The entry written when the student was added points at their membership, not at them.
    expect(mine.some((r) => r.text.includes('added student'))).toBe(true);
    const other = await h.ok<unknown[]>(h.call('GET', `/audit/record/user/${k.userId}`, h.adminB));
    expect(other).toEqual([]);
  }, 60_000);

  it('refuses bad filters and people without audit access', async () => {
    expect((await h.call('GET', '/audit/log?area=nope', h.adminA)).statusCode).toBe(400);
    expect((await h.call('GET', '/audit/log?from=2026-13-01', h.adminA)).statusCode).toBe(400);
    expect((await h.call('GET', '/audit/log?before=junk', h.adminA)).statusCode).toBe(400);
    expect((await h.call('GET', '/audit/record/widget/abc', h.adminA)).statusCode).toBe(400);
    const t = await h.teacher(h.adminA);
    expect((await h.call('GET', '/audit/log', t.cookie)).statusCode).toBe(403);
    expect((await h.call('GET', `/audit/record/user/${t.userId}`, t.cookie)).statusCode).toBe(403);
  }, 60_000);
});
