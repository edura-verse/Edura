import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, uniq } from './harness.js';

// QA round 2, issues 23 and 24: a due date follows one rule, and homework can be changed, removed
// and marked from its own page, including work handed in on paper.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const day = (offset: number) => {
  const d = new Date(Date.now() + 5 * 3600_000); // Pakistan
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};
interface Detail {
  title: string;
  dueOn: string;
  maxMarks: number | null;
  overdue: boolean;
  students: {
    userId: string;
    status: string;
    online: boolean;
    marks: number | null;
    isLate: boolean;
  }[];
}

describe('managing homework', () => {
  it('refuses a past or out-of-year due date, and lets an old one be edited', async () => {
    const session = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sessions', h.adminA, {
          name: `Year ${uniq()}`,
          startsOn: day(-200),
          endsOn: day(60),
        }),
        201,
      )
    ).id;
    const section = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/sections', h.adminA, { name: 'A', sessionId: session }),
        201,
      )
    ).id;
    const classId = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, { sectionId: section, name: 'Grade 1' }),
        201,
      )
    ).id;
    const kid = await h.student(h.adminA);
    await h.ok(
      h.call('POST', `/academics/classes/${classId}/students`, h.adminA, {
        studentUserIds: [kid.userId],
      }),
    );

    const set = (dueOn: string) =>
      h.call('POST', '/homework', h.adminA, {
        classId,
        title: 'Read chapter one',
        dueOn,
        maxMarks: 5,
      });
    const why = (r: { json: () => unknown }) =>
      (r.json() as { detail?: { path: string; message: string }[] }).detail;
    const past = await set(day(-13));
    expect(past.statusCode).toBe(400);
    expect(why(past)).toEqual([{ path: 'dueOn', message: 'the due date cannot be in the past' }]);
    expect((await set(day(90))).statusCode).toBe(400);
    const id = (await h.ok<{ id: string }>(set(day(2)), 201)).id;

    const dates = await h.ok<{ today: string; max: string; suggested: string }>(
      h.call('GET', `/homework/dates?classId=${classId}`, h.adminA),
    );
    expect(dates.today).toBe(day(0));
    expect(dates.max).toBe(day(60));
    expect(dates.suggested > day(0)).toBe(true);

    const detail = () => h.ok<Detail>(h.call('GET', `/homework/${id}`, h.adminA));
    expect((await detail()).students).toMatchObject([{ status: 'pending', online: false }]);

    // Handed in on paper, then marked, then taken back.
    const grade = (body: object) =>
      h.call('PUT', `/homework/${id}/grade/${kid.userId}`, h.adminA, body);
    await h.ok(grade({ handedIn: true }), 204);
    expect((await detail()).students).toMatchObject([{ status: 'handed_in' }]);
    await h.ok(grade({ marks: 4 }), 204);
    expect((await detail()).students).toMatchObject([{ status: 'graded', marks: 4 }]);
    expect((await grade({ marks: 9 })).statusCode).not.toBe(204);
    await h.ok(grade({ handedIn: false }), 204);
    expect((await detail()).students).toMatchObject([{ status: 'pending', marks: null }]);
    await h.ok(grade({ marks: 3 }), 204);

    const change = (body: object) => h.call('PATCH', `/homework/${id}`, h.adminA, body);
    // Total marks cannot drop below what a student already has.
    expect((await change({ maxMarks: 2 })).statusCode).toBe(400);
    expect((await change({ dueOn: day(-1) })).statusCode).toBe(400);
    await h.ok(change({ title: 'Read chapter two', dueOn: day(5), instructions: null }), 204);
    expect(await detail()).toMatchObject({ title: 'Read chapter two', dueOn: day(5), maxMarks: 5 });

    // One set long ago: still editable without touching its date.
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(sql`update homework set due_on = ${day(-20)}::date where id = ${id}`),
    );
    await h.ok(change({ title: 'Old work', dueOn: day(-20) }), 204);
    expect(await detail()).toMatchObject({ overdue: true, title: 'Old work' });

    await h.ok(h.call('DELETE', `/homework/${id}`, h.adminA), 204);
    expect((await h.call('GET', `/homework/${id}`, h.adminA)).statusCode).toBe(404);
  }, 120_000);
});
