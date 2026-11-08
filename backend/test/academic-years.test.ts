import 'reflect-metadata';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { harness, uniq } from './harness.js';

/**
 * Each academic year has its own sections and classes. A new year copies last year's structure
 * (never its students), new students are placed by class + roll no. once activated, and promotion
 * moves chosen students into the new year's classes while the old class keeps its history.
 */
let h: Awaited<ReturnType<typeof harness>>;
let admin: string;
let y1: string;
let y2: string;
let class1: string;
let teacherId: string;

type Cls = { id: string; name: string; classTeacherUserId: string | null; subjects: number };
const classesOf = (sessionId?: string) =>
  h.ok<Cls[]>(
    h.call('GET', `/academics/classes${sessionId ? `?sessionId=${sessionId}` : ''}`, admin),
  );
const activate = (membershipId: string) =>
  h.db.withPlatform({ actor: 'test', action: 'test.activate', reason: 'fixture' }, (tx) =>
    tx.update(memberships).set({ status: 'active' }).where(eq(memberships.id, membershipId)),
  );
const addPlaced = async (rollNo: string, classId = class1) => {
  const username = `kid.${uniq()}`;
  const res = await h.call('POST', '/people/students', admin, {
    name: `Kid ${username}`,
    username,
    guardian: { name: 'Parent Name', email: `g-${uniq()}@example.test`, phone: '0300 1234567' },
    placement: { classId, rollNo },
  });
  return { res, username };
};

beforeAll(async () => {
  h = await harness();
  admin = h.adminB; // a fresh school: no years, sections or classes yet
  y1 = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/sessions', admin, {
        name: `Y1 ${uniq()}`,
        startsOn: '2025-04-01',
        endsOn: '2026-03-31',
        isCurrent: true,
      }),
      201,
    )
  ).id;
  y2 = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/sessions', admin, {
        name: `Y2 ${uniq()}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
      }),
      201,
    )
  ).id;
  const sec = await h.ok<{ id: string }>(
    h.call('POST', '/academics/sections', admin, { name: 'Primary' }),
    201,
  );
  teacherId = (await h.teacher(admin)).userId;
  class1 = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', admin, {
        sectionId: sec.id,
        name: 'Class 5',
        capacity: 3,
        classTeacherUserId: teacherId,
      }),
      201,
    )
  ).id;
  const subj = await h.ok<{ id: string }>(
    h.call('POST', '/academics/subjects', admin, { name: `Maths ${uniq()}` }),
    201,
  );
  await h.ok(
    h.call('PUT', `/academics/classes/${class1}/subjects/${subj.id}`, admin, {
      teacherUserId: teacherId,
    }),
    204,
  );
});
afterAll(() => h.close());

describe('academic years', () => {
  it('lists classes per year; the current year is the default', async () => {
    expect((await classesOf()).map((c) => c.id)).toEqual([class1]);
    expect((await classesOf(y1)).map((c) => c.id)).toEqual([class1]);
    expect(await classesOf(y2)).toEqual([]);
  });

  it('copies sections, classes and subjects into a new year, without teachers unless asked', async () => {
    const r = await h.ok<{ sections: number; classes: number; subjects: number }>(
      h.call('POST', `/academics/sessions/${y2}/copy-structure`, admin, { fromSessionId: y1 }),
    );
    expect(r).toEqual({ sections: 1, classes: 1, subjects: 1 });
    const [c] = await classesOf(y2);
    expect(c).toMatchObject({ name: 'Class 5', classTeacherUserId: null, subjects: 1 });
    // Running it again changes nothing.
    const again = await h.ok(
      h.call('POST', `/academics/sessions/${y2}/copy-structure`, admin, {
        fromSessionId: y1,
        includeTeachers: true,
      }),
    );
    expect(again).toEqual({ sections: 0, classes: 0, subjects: 0 });
    expect(
      (
        await h.call('POST', `/academics/sessions/${y1}/copy-structure`, admin, {
          fromSessionId: y1,
        })
      ).statusCode,
    ).toBe(400);
  });

  it('places a new student in the chosen class with their roll no. once activated', async () => {
    const a = await addPlaced('7');
    expect(a.res.statusCode, a.res.body).toBe(201);
    const clash = await addPlaced('7');
    expect(clash.res.json().code).toBe('ACADEMICS_ROLL_NO_TAKEN');

    // Pending: shown with the class it will join, not yet in the class list.
    const list = (await h.call('GET', '/people/students', admin)).json() as {
      username: string;
      membershipId: string;
      className: string;
      rollNo: string;
      status: string;
    }[];
    const row = list.find((s) => s.username === a.username);
    expect(row).toMatchObject({ className: 'Class 5', rollNo: '7', status: 'pending_payment' });
    let detail = await h.ok<{ students: { rollNo: string }[] }>(
      h.call('GET', `/academics/classes/${class1}`, admin),
    );
    expect(detail.students).toEqual([]);

    await activate(row?.membershipId as string);
    detail = await h.ok(h.call('GET', `/academics/classes/${class1}`, admin));
    expect(detail.students).toMatchObject([{ rollNo: '7', status: 'enrolled' }]);
  });

  it('refuses a placement in a full class', async () => {
    expect((await addPlaced('8')).res.statusCode).toBe(201);
    expect((await addPlaced('9')).res.statusCode).toBe(201);
    expect((await addPlaced('10')).res.json().code).toBe('ACADEMICS_CLASS_FULL');
  });

  it('promotes chosen students into the new year; the old class keeps them as history', async () => {
    const [kid] = (
      await h.ok<{ students: { userId: string }[] }>(
        h.call('GET', `/academics/classes/${class1}`, admin),
      )
    ).students;
    const [next] = await classesOf(y2);
    // Last year's class is not a class of the new year.
    const wrong = await h.call('POST', '/promotions', admin, {
      fromSessionId: y1,
      toSessionId: y2,
      fromClassId: class1,
      decisions: [{ studentUserId: kid?.userId, action: 'promoted', toClassId: class1 }],
    });
    expect(wrong.json().code).toBe('ACADEMICS_WRONG_YEAR');
    await h.ok(
      h.call('POST', '/promotions', admin, {
        fromSessionId: y1,
        toSessionId: y2,
        fromClassId: class1,
        decisions: [{ studentUserId: kid?.userId, action: 'promoted', toClassId: next?.id }],
      }),
    );
    const old = await h.ok<{
      sessionId: string;
      students: { userId: string; status: string; rollNo: string }[];
    }>(h.call('GET', `/academics/classes/${class1}`, admin));
    expect(old.sessionId).toBe(y1);
    expect(old.students).toMatchObject([{ userId: kid?.userId, status: 'completed', rollNo: '7' }]);
    const fresh = await h.ok<{ students: { userId: string; status: string }[] }>(
      h.call('GET', `/academics/classes/${next?.id}`, admin),
    );
    expect(fresh.students).toMatchObject([{ userId: kid?.userId, status: 'enrolled' }]);
  });
});
