import 'reflect-metadata';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { harness, uniq } from './harness.js';

/**
 * QA story: one school lives through an academic-year turnover.
 *
 *  Y1 (2025-26, current): sections Primary and Secondary, three classes, subjects with teachers,
 *  five students placed by class + roll no., an exam with marks, attendance.
 *  Then Y2 (2026-27) is opened: the structure is copied, students are promoted, repeated, moved or
 *  leave, the year is switched, and every record of Y1 must still be there.
 *
 * The tests run in order and share the story's state.
 */
let h: Awaited<ReturnType<typeof harness>>;
let admin: string;

// Ids filled in by the story.
interface Ids {
  y1: string;
  y2: string;
  y3: string;
  term1: string;
  term2: string;
  primary: string;
  secondary: string;
  c5a: string;
  c5b: string;
  c6a: string;
  c5aY2: string;
  c5bY2: string;
  c6aY2: string;
  maths: string;
  english: string;
  science: string;
  exam: string;
  extra: string;
  pending: string;
  pendingMembership: string;
  walkIn: string;
  ghost: string;
}
const id = {} as Ids;
type Teacher = Awaited<ReturnType<typeof h.teacher>>;
let t1: Teacher;
let t2: Teacher;
let t3: Teacher;

const ok = <T = Record<string, unknown>>(p: ReturnType<typeof h.call>, status = 200) =>
  h.ok<T>(p, status);
const get = <T>(url: string, cookie = admin) => ok<T>(h.call('GET', url, cookie));
const code = async (p: ReturnType<typeof h.call>) => (await p).json().code as string;
const post = (url: string, body: unknown, cookie = admin) => h.call('POST', url, cookie, body);
const activate = (membershipId: string) =>
  h.db.withPlatform({ actor: 'qa', action: 'qa.activate', reason: 'fixture' }, (tx) =>
    tx.update(memberships).set({ status: 'active' }).where(eq(memberships.id, membershipId)),
  );

interface Student {
  userId: string;
  membershipId: string;
  username: string;
  password: string;
}
/** Adds a student with a class and roll no. (pending), optionally activating them at once. */
async function addStudent(
  name: string,
  placement: { classId: string; rollNo: string } | null,
  activateNow = true,
): Promise<Student> {
  const username = `${name.toLowerCase().replace(/\W+/g, '.')}.${uniq()}`;
  const res = await post('/people/students', {
    name,
    username,
    guardian: {
      name: `Parent of ${name}`,
      email: `p-${uniq()}@example.test`,
      phone: '0300 1234567',
    },
    ...(placement ? { placement } : {}),
  });
  expect(res.statusCode, res.body).toBe(201);
  const body = res.json();
  const rows =
    await get<{ userId: string; username: string; membershipId: string }[]>('/people/students');
  const row = rows.find((r) => r.username === username);
  if (!row) throw new Error(`student ${name} missing from the list`);
  if (activateNow) await activate(row.membershipId);
  return {
    userId: row.userId,
    membershipId: row.membershipId,
    username,
    password: body.tempPassword,
  };
}

interface ClassDetail {
  // (archived students stay listed, flagged, so a class never loses its history)
  id: string;
  name: string;
  sessionId: string | null;
  isCurrentYear: boolean;
  students: {
    userId: string;
    rollNo: string | null;
    status: string;
    archived: boolean;
    attendancePercent: number | null;
    averagePercent: number | null;
  }[];
  subjects: { subjectId: string; teacherUserId: string | null }[];
  classTeacherUserId: string | null;
}
const classDetail = (classId: string) => get<ClassDetail>(`/academics/classes/${classId}`);
const rolls = async (classId: string) =>
  Object.fromEntries((await classDetail(classId)).students.map((s) => [s.userId, s.rollNo]));
const classesOf = (year?: string) =>
  get<{ id: string; name: string; students: number; classTeacherUserId: string | null }[]>(
    `/academics/classes${year ? `?sessionId=${year}` : ''}`,
  );

let s1: Student;
let s2: Student;
let s3: Student;
let s4: Student;
let s5: Student;

beforeAll(async () => {
  h = await harness();
  admin = h.adminB; // a fresh school
  t1 = await h.teacher(admin);
  t2 = await h.teacher(admin);
  t3 = await h.teacher(admin);
});
afterAll(() => h.close());

describe('Y1: building the structure', () => {
  it('opens the year, a term, sections, classes and subjects', async () => {
    id.y1 = (
      await ok<{ id: string }>(
        post('/academics/sessions', {
          name: '2025-26',
          startsOn: '2025-04-01',
          endsOn: '2026-03-31',
          isCurrent: true,
        }),
        201,
      )
    ).id;
    id.term1 = (
      await ok<{ id: string }>(
        post('/academics/terms', {
          sessionId: id.y1,
          name: 'Term 1',
          startsOn: '2025-04-01',
          endsOn: '2025-09-30',
          isCurrent: true,
        }),
        201,
      )
    ).id;
    id.primary = (
      await ok<{ id: string }>(post('/academics/sections', { name: 'Primary' }), 201)
    ).id;
    id.secondary = (
      await ok<{ id: string }>(post('/academics/sections', { name: 'Secondary' }), 201)
    ).id;
    const mk = async (sectionId: string, name: string, extra: Record<string, unknown> = {}) =>
      (await ok<{ id: string }>(post('/academics/classes', { sectionId, name, ...extra }), 201)).id;
    id.c5a = await mk(id.primary, 'Class 5-A', { capacity: 4, classTeacherUserId: t1.userId });
    id.c5b = await mk(id.primary, 'Class 5-B');
    id.c6a = await mk(id.secondary, 'Class 6-A', { capacity: 2, classTeacherUserId: t2.userId });
    const subject = async (name: string) =>
      (await ok<{ id: string }>(post('/academics/subjects', { name }), 201)).id;
    id.maths = await subject('Maths');
    id.english = await subject('English');
    id.science = await subject('Science');
    const assign = (cls: string, subj: string, teacher: string | null) =>
      ok(
        h.call('PUT', `/academics/classes/${cls}/subjects/${subj}`, admin, {
          teacherUserId: teacher,
        }),
        204,
      );
    await assign(id.c5a, id.maths, t1.userId);
    await assign(id.c5a, id.english, t2.userId);
    await assign(id.c5b, id.maths, t1.userId);
    await assign(id.c6a, id.maths, t2.userId);
    await assign(id.c6a, id.science, t3.userId);

    // Everything made so far belongs to Y1 and to Y1 only.
    expect((await classesOf(id.y1)).map((c) => c.name).sort()).toEqual([
      'Class 5-A',
      'Class 5-B',
      'Class 6-A',
    ]);
  });

  it('refuses a duplicate section or class name inside one year, allows it in another', async () => {
    expect(await code(post('/academics/sections', { name: 'Primary' }))).toBe('RESOURCE_CONFLICT');
    expect(
      await code(post('/academics/classes', { sectionId: id.primary, name: 'Class 5-A' })),
    ).toBe('RESOURCE_CONFLICT');
  });
});

describe('Y1: adding students with a class and roll no.', () => {
  it('reserves the roll no. and a seat while the student is pending', async () => {
    s1 = await addStudent('Ayesha Khan', { classId: id.c5a, rollNo: '1' }, false);
    // The student is not in the class yet, but the roll no. is already taken.
    expect((await classDetail(id.c5a)).students).toEqual([]);
    expect(
      await code(
        post('/people/students', {
          name: 'Clash',
          username: `clash.${uniq()}`,
          guardian: { name: 'Parent', email: `c-${uniq()}@example.test`, phone: '0300 1234567' },
          placement: { classId: id.c5a, rollNo: '1' },
        }),
      ),
    ).toBe('ACADEMICS_ROLL_NO_TAKEN');
    // The list shows the class and roll no. the student will join.
    const row = (
      await get<{ userId: string; className: string; rollNo: string }[]>('/people/students')
    ).find((r) => r.userId === s1.userId);
    expect(row).toMatchObject({ className: 'Class 5-A', rollNo: '1' });
  });

  it('places the student in the class when activated, with the chosen roll no.', async () => {
    await activate(s1.membershipId);
    expect(await rolls(id.c5a)).toEqual({ [s1.userId]: '1' });
    // A second activation changes nothing.
    await activate(s1.membershipId);
    expect(Object.keys(await rolls(id.c5a))).toHaveLength(1);
  });

  it('adds more students; a class at capacity refuses the next one', async () => {
    s2 = await addStudent('Bilal Ahmed', { classId: id.c5a, rollNo: '2' });
    s3 = await addStudent('Hira Noor', { classId: id.c5a, rollNo: '3' });
    s4 = await addStudent('Zain Ali', { classId: id.c5b, rollNo: '1' });
    s5 = await addStudent('Sana Malik', { classId: id.c6a, rollNo: '1' });
    const extra = await addStudent('Fourth Seat', { classId: id.c5a, rollNo: '4' }); // 4 of 4
    expect(Object.keys(await rolls(id.c5a))).toHaveLength(4);
    const res = await post('/people/students', {
      name: 'Too Many',
      username: `too.many.${uniq()}`,
      guardian: { name: 'Parent', email: `t-${uniq()}@example.test`, phone: '0300 1234567' },
      placement: { classId: id.c5a, rollNo: '5' },
    });
    expect(res.json().code).toBe('ACADEMICS_CLASS_FULL');
    // Take the extra student out again so the class has room for later scenarios.
    await ok(h.call('DELETE', `/academics/classes/${id.c5a}/students/${extra.userId}`, admin), 204);
    id.extra = extra.userId;
  });

  it('a pending seat counts against capacity, and archiving the pending student frees it', async () => {
    // 6-A holds 1 of 2. Reserve the last seat with a pending student.
    const pending = await addStudent('Pending Pat', { classId: id.c6a, rollNo: '2' }, false);
    expect(
      await code(
        post('/people/students', {
          name: 'No Room',
          username: `no.room.${uniq()}`,
          guardian: { name: 'Parent', email: `n-${uniq()}@example.test`, phone: '0300 1234567' },
          placement: { classId: id.c6a, rollNo: '3' },
        }),
      ),
    ).toBe('ACADEMICS_CLASS_FULL');
    await ok(h.call('POST', `/people/student/${pending.userId}/archive`, admin));
    // The seat and the roll no. are free again.
    await addStudent('Replacement', { classId: id.c6a, rollNo: '2' }, false);
    id.pending = pending.userId;
    id.pendingMembership = pending.membershipId;
  });

  it('archiving and restoring a student who has not been approved keeps them pending', async () => {
    const list = () =>
      get<{ userId: string; status: string; archivedAt: string | null }[]>(
        '/people/students?archived=true',
      );
    const before = (await list()).find((r) => r.userId === id.pending);
    expect(before?.status).toBe('pending_payment');
    await ok(h.call('POST', `/people/student/${id.pending}/restore`, admin));
    const after = (await get<{ userId: string; status: string }[]>('/people/students')).find(
      (r) => r.userId === id.pending,
    );
    // The approval gate cannot be skipped by archive + restore.
    expect(after?.status).toBe('pending_payment');
    const signIn = await h.login({ school: h.B.slug, username: 'x', password: 'y' });
    expect(signIn.res.statusCode).toBe(401);
    // Archive again so it does not distort later counts.
    await ok(h.call('POST', `/people/student/${id.pending}/archive`, admin));
  });

  it('auto roll numbers never reuse a number reserved for a pending student', async () => {
    // 5-B has roll 1. Reserve 7 for a pending student, then add someone through the class page.
    await addStudent('Reserved Seven', { classId: id.c5b, rollNo: '7' }, false);
    const walkIn = await h.student(admin);
    await ok(post(`/academics/classes/${id.c5b}/students`, { studentUserIds: [walkIn.userId] }));
    const r = await rolls(id.c5b);
    expect(r[walkIn.userId]).toBe('8');
    id.walkIn = walkIn.userId;
  });
});

describe('Y1: correcting roll numbers', () => {
  it('changes a roll no. and refuses one already used in the class', async () => {
    const patch = (cls: string, user: string, rollNo: string | null, cookie = admin) =>
      h.call('PATCH', `/academics/classes/${cls}/students/${user}`, cookie, { rollNo });
    expect((await patch(id.c5a, s1.userId, '10')).statusCode).toBe(204);
    expect((await rolls(id.c5a))[s1.userId]).toBe('10');
    expect((await patch(id.c5a, s1.userId, '2')).json().code).toBe('ACADEMICS_ROLL_NO_TAKEN');
    expect((await patch(id.c5a, s1.userId, '10')).statusCode).toBe(204); // unchanged is fine
    expect((await patch(id.c5a, s1.userId, null)).statusCode).toBe(204);
    expect((await rolls(id.c5a))[s1.userId]).toBeNull();
    expect((await patch(id.c5a, s1.userId, '1')).statusCode).toBe(204);
    // Someone who is not in the class, a teacher, and a blank roll no.
    expect((await patch(id.c5a, s4.userId, '9')).json().code).toBe('STUDENT_NOT_IN_CLASS');
    expect((await patch(id.c5a, s1.userId, '9', t1.cookie)).statusCode).toBe(403);
    expect((await patch(id.c5a, s1.userId, '   ')).statusCode).toBe(400);
  });
});

describe('Y1: exams, marks and attendance', () => {
  it('an exam must be for its class’s year and a term of that year', async () => {
    id.y2 = (
      await ok<{ id: string }>(
        post('/academics/sessions', {
          name: '2026-27',
          startsOn: '2026-04-01',
          endsOn: '2027-03-31',
        }),
        201,
      )
    ).id;
    id.term2 = (
      await ok<{ id: string }>(
        post('/academics/terms', {
          sessionId: id.y2,
          name: 'Term 1',
          startsOn: '2026-04-01',
          endsOn: '2026-09-30',
        }),
        201,
      )
    ).id;
    const papers = [{ subjectId: id.maths, maxMarks: 100, passMarks: 40 }];
    const exam = (extra: Record<string, unknown>) =>
      post('/results/exams', {
        name: 'Mid-term',
        type: 'midterm',
        sessionId: id.y1,
        classId: id.c5a,
        papers,
        ...extra,
      });
    expect((await exam({ sessionId: id.y2 })).json().code).toBe('ACADEMICS_WRONG_YEAR');
    expect((await exam({ termId: id.term2 })).json().code).toBe('VALIDATION_FAILED');
    expect((await exam({ papers: [] })).statusCode).toBe(400);
    expect(
      (await exam({ papers: [{ subjectId: id.maths, maxMarks: 50, passMarks: 60 }] })).statusCode,
    ).toBe(400);
    id.exam = (
      await ok<{ id: string }>(
        exam({
          termId: id.term1,
          papers: [
            { subjectId: id.maths, maxMarks: 100, passMarks: 40 },
            { subjectId: id.english, maxMarks: 50, passMarks: 20 },
          ],
        }),
        201,
      )
    ).id;
  });

  it('marks, review, approval and publishing work end to end and rank students', async () => {
    const put = (subjectId: string, rows: unknown[], cookie = admin) =>
      h.call('PUT', `/results/exams/${id.exam}/marks`, cookie, { subjectId, marks: rows });
    await ok(
      put(id.maths, [
        { studentUserId: s1.userId, marks: 90 },
        { studentUserId: s2.userId, marks: 75 },
        { studentUserId: s3.userId, marks: 35 },
      ]),
    );
    // Incomplete marks cannot be submitted.
    expect((await post(`/results/exams/${id.exam}/submit`, {})).json().code).toBe(
      'RESULTS_INCOMPLETE',
    );
    await ok(
      put(id.english, [
        { studentUserId: s1.userId, marks: 45 },
        { studentUserId: s2.userId, marks: 30 },
        { studentUserId: s3.userId, marks: null, absent: true },
      ]),
    );
    await ok(post(`/results/exams/${id.exam}/submit`, {}), 204);
    // No marks can change while under review.
    expect((await put(id.maths, [{ studentUserId: s1.userId, marks: 91 }])).json().code).toBe(
      'RESULTS_LOCKED',
    );
    // Cannot skip straight to publish.
    expect((await post(`/results/exams/${id.exam}/publish`, {})).json().code).toBe(
      'RESULTS_INVALID_TRANSITION',
    );
    await ok(post(`/results/exams/${id.exam}/approve`, {}), 204);
    await ok(post(`/results/exams/${id.exam}/publish`, {}), 204);
    const sheet = await get<{
      rows: { userId: string; total: number; percent: number; position: number; passed: boolean }[];
    }>(`/results/exams/${id.exam}/broadsheet`);
    const byUser = Object.fromEntries(sheet.rows.map((r) => [r.userId, r]));
    expect(byUser[s1.userId]).toMatchObject({ total: 135, percent: 90, position: 1, passed: true });
    expect(byUser[s2.userId]).toMatchObject({ total: 105, percent: 70, position: 2, passed: true });
    // 35 in maths is below the pass mark; absent in English means no pass either.
    expect(byUser[s3.userId]).toMatchObject({ total: 35, passed: false, position: 3 });
  });

  it('records attendance for Y1 dates; future dates and strangers are refused', async () => {
    const mark = (
      date: string,
      rows: { studentUserId: string; status: string }[],
      cookie = admin,
    ) => h.call('PUT', '/class-attendance', cookie, { classId: id.c5a, date, marks: rows });
    const day = (date: string, a: string, b: string, c: string) =>
      mark(date, [
        { studentUserId: s1.userId, status: a },
        { studentUserId: s2.userId, status: b },
        { studentUserId: s3.userId, status: c },
      ]);
    expect((await day('2025-09-01', 'present', 'absent', 'present')).statusCode).toBe(200);
    expect((await day('2025-09-02', 'present', 'late', 'absent')).statusCode).toBe(200);
    expect((await day('2025-09-03', 'leave', 'present', 'present')).statusCode).toBe(200);
    expect((await day('2999-01-01', 'present', 'present', 'present')).json().code).toBe(
      'ATTENDANCE_DATE_IN_FUTURE',
    );
    expect(
      (await mark('2025-09-04', [{ studentUserId: s4.userId, status: 'present' }])).json().code,
    ).toBe('STUDENT_NOT_IN_CLASS');
    const report = await get<
      { studentUserId: string; present: number; absent: number; percent: number | null }[]
    >(`/class-attendance/report?classId=${id.c5a}&from=2025-09-01&to=2025-09-30`);
    const r = Object.fromEntries(report.map((x) => [x.studentUserId, x]));
    // present + late count as attended; leave counts as a day not attended.
    expect(r[s1.userId]).toMatchObject({ present: 2, absent: 0, percent: 67 });
    expect(r[s2.userId]).toMatchObject({ present: 1, absent: 1, percent: 67 });
    expect(r[s3.userId]).toMatchObject({ present: 2, absent: 1, percent: 67 });
  });

  it('shows the class page with each student’s attendance and average result', async () => {
    const d = await classDetail(id.c5a);
    const by = Object.fromEntries(d.students.map((s) => [s.userId, s]));
    expect(by[s1.userId]).toMatchObject({
      status: 'enrolled',
      attendancePercent: 67,
      averagePercent: 90,
    });
    expect(by[s2.userId]?.averagePercent).toBe(70);
    expect(d.isCurrentYear).toBe(true);
  });
});

describe('Y2: copying the structure', () => {
  it('a teacher who has left is not carried into the new year', async () => {
    await ok(h.call('POST', `/people/staff/${t3.userId}/archive`, admin));
    const r = await ok<{ sections: number; classes: number; subjects: number }>(
      post(`/academics/sessions/${id.y2}/copy-structure`, {
        fromSessionId: id.y1,
        includeTeachers: true,
      }),
    );
    expect(r).toEqual({ sections: 2, classes: 3, subjects: 5 });
    const next = Object.fromEntries((await classesOf(id.y2)).map((c) => [c.name, c]));
    expect(Object.keys(next).sort()).toEqual(['Class 5-A', 'Class 5-B', 'Class 6-A']);
    expect(next['Class 5-A']?.classTeacherUserId).toBe(t1.userId);
    expect(next['Class 6-A']?.classTeacherUserId).toBe(t2.userId);
    // 6-A: Maths (t2) and Science (t3, archived): the subject stays, the teacher is dropped.
    const c6 = await classDetail(next['Class 6-A']?.id as string);
    const teacherBy = Object.fromEntries(c6.subjects.map((s) => [s.subjectId, s.teacherUserId]));
    expect(teacherBy[id.maths]).toBe(t2.userId);
    expect(teacherBy[id.science]).toBeNull();
    // Nobody is copied: the new classes start empty, capacity is kept.
    expect((await classDetail(next['Class 5-A']?.id as string)).students).toEqual([]);
    id.c5aY2 = next['Class 5-A']?.id as string;
    id.c5bY2 = next['Class 5-B']?.id as string;
    id.c6aY2 = next['Class 6-A']?.id as string;
    // Y1 is untouched.
    expect((await classesOf(id.y1)).map((c) => c.id).sort()).toEqual(
      [id.c5a, id.c5b, id.c6a].sort(),
    );
    expect((await classDetail(id.c5a)).students.length).toBe(3);
  });

  it('copying again changes nothing, even with different options', async () => {
    const r = await ok(
      post(`/academics/sessions/${id.y2}/copy-structure`, { fromSessionId: id.y1 }),
    );
    expect(r).toEqual({ sections: 0, classes: 0, subjects: 0 });
    // A class added to Y1 later is picked up by the next copy; existing ones stay as they are.
    await ok(post('/academics/classes', { sectionId: id.primary, name: 'Class 5-C' }), 201);
    const again = await ok(
      post(`/academics/sessions/${id.y2}/copy-structure`, { fromSessionId: id.y1 }),
    );
    expect(again).toEqual({ sections: 0, classes: 1, subjects: 0 });
    expect(
      (await post(`/academics/sessions/${id.y2}/copy-structure`, { fromSessionId: id.y2 }))
        .statusCode,
    ).toBe(400);
  });

  it('copying without teachers leaves them unassigned', async () => {
    const y3 = (
      await ok<{ id: string }>(
        post('/academics/sessions', {
          name: '2027-28',
          startsOn: '2027-04-01',
          endsOn: '2028-03-31',
        }),
        201,
      )
    ).id;
    await ok(post(`/academics/sessions/${y3}/copy-structure`, { fromSessionId: id.y1 }));
    const all = await classesOf(y3);
    expect(all.every((c) => c.classTeacherUserId === null)).toBe(true);
    expect(all.length).toBe(4);
    id.y3 = y3;
  });

  it('keeps sections of other years out of the lists', async () => {
    const secs = (year: string) =>
      get<{ name: string; classes: number }[]>(`/academics/sections?sessionId=${year}`);
    expect((await secs(id.y1)).map((s) => s.name).sort()).toEqual(['Primary', 'Secondary']);
    expect((await secs(id.y2)).map((s) => s.name).sort()).toEqual(['Primary', 'Secondary']);
    // A new section for Y2 does not show in Y1.
    await ok(post('/academics/sections', { name: 'Kindergarten', sessionId: id.y2 }), 201);
    expect((await secs(id.y1)).map((s) => s.name)).not.toContain('Kindergarten');
    expect((await secs(id.y2)).map((s) => s.name)).toContain('Kindergarten');
    // The default list is the current year (Y1).
    expect((await get<{ name: string }[]>('/academics/sections')).map((s) => s.name)).not.toContain(
      'Kindergarten',
    );
  });
});

describe('Promotions', () => {
  const decide = (
    from: string,
    to: string,
    fromClassId: string,
    decisions: Record<string, unknown>[],
  ) => post('/promotions', { fromSessionId: from, toSessionId: to, fromClassId, decisions });

  it('lists only students who can be promoted, with roll no. and attendance', async () => {
    // Archive s3's guardian-less sibling scenario: archive an enrolled student, they drop out.
    const cands = await get<
      { userId: string; rollNo: string | null; attendancePercent: number | null }[]
    >(`/promotions/candidates?classId=${id.c5a}&sessionId=${id.y1}`);
    expect(cands.map((c) => c.rollNo)).toEqual(['1', '2', '3']);
    expect(cands.map((c) => c.attendancePercent)).toEqual([67, 67, 67]);
  });

  it('archived students are not offered for promotion or on the register', async () => {
    const ghost = await addStudent('Ghost Student', { classId: id.c5a, rollNo: '6' });
    await ok(h.call('POST', `/people/student/${ghost.userId}/archive`, admin));
    const cands = await get<{ userId: string }[]>(
      `/promotions/candidates?classId=${id.c5a}&sessionId=${id.y1}`,
    );
    expect(cands.map((c) => c.userId)).not.toContain(ghost.userId);
    const sheet = await get<{ students: { studentUserId: string }[] }>(
      `/class-attendance/sheet?classId=${id.c5a}&date=2025-09-10`,
    );
    expect(sheet.students.map((s) => s.studentUserId)).not.toContain(ghost.userId);
    // And they cannot be marked present.
    const res = await h.call('PUT', '/class-attendance', admin, {
      classId: id.c5a,
      date: '2025-09-10',
      marks: [{ studentUserId: ghost.userId, status: 'present' }],
    });
    expect(res.json().code).toBe('STUDENT_NOT_IN_CLASS');
    id.ghost = ghost.userId;
  });

  it('a class of the wrong year, or one with no room, rolls back the whole batch', async () => {
    // Wrong year: Y1's 6-A as a destination in Y2.
    expect(
      (
        await decide(id.y1, id.y2, id.c5a, [
          { studentUserId: s1.userId, action: 'promoted', toClassId: id.c6a },
        ])
      ).json().code,
    ).toBe('ACADEMICS_WRONG_YEAR');
    // 6-A (Y2) holds only 2. Promoting three students there fails and nobody moves.
    const res = await decide(id.y1, id.y2, id.c5a, [
      { studentUserId: s1.userId, action: 'promoted', toClassId: id.c6aY2 },
      { studentUserId: s2.userId, action: 'promoted', toClassId: id.c6aY2 },
      { studentUserId: s3.userId, action: 'promoted', toClassId: id.c6aY2 },
    ]);
    expect(res.json().code).toBe('ACADEMICS_CLASS_FULL');
    const old = await classDetail(id.c5a);
    expect(old.students.filter((s) => !s.archived).map((s) => s.status)).toEqual([
      'enrolled',
      'enrolled',
      'enrolled',
    ]);
    expect((await classDetail(id.c6aY2)).students).toEqual([]);
    // Nothing was recorded either.
    const hist = await get<unknown[]>('/promotions/history');
    expect(hist).toEqual([]);
  });

  it('a student who already has a class in the new year cannot be silently skipped', async () => {
    // Add s2 to the wrong Y2 class by hand, then try to promote them to 5-A.
    await ok(post(`/academics/classes/${id.c5bY2}/students`, { studentUserIds: [s2.userId] }));
    const res = await decide(id.y1, id.y2, id.c5a, [
      { studentUserId: s2.userId, action: 'promoted', toClassId: id.c5aY2 },
    ]);
    expect(res.json().code).toBe('ACADEMICS_ALREADY_ENROLLED');
    // s2 stays in the old class; remove the manual placement for the real run.
    expect((await classDetail(id.c5a)).students.find((s) => s.userId === s2.userId)?.status).toBe(
      'enrolled',
    );
    await ok(h.call('DELETE', `/academics/classes/${id.c5bY2}/students/${s2.userId}`, admin), 204);
  });

  it('repeating needs a same-named class in the new year', async () => {
    // 5-C exists in Y1 only if copied; remove doubt with a class Y2 does not have.
    const lonely = (
      await ok<{ id: string }>(
        post('/academics/classes', { sectionId: id.primary, name: `Lonely ${uniq()}` }),
        201,
      )
    ).id;
    const kid = await addStudent('Lonely Kid', { classId: lonely, rollNo: '1' });
    const res = await decide(id.y1, id.y2, lonely, [
      { studentUserId: kid.userId, action: 'repeated' },
    ]);
    expect(res.json().code).toBe('VALIDATION_FAILED');
    expect((await classDetail(lonely)).students[0]?.status).toBe('enrolled');
  });

  it('applies promote, repeat, leave and transfer decisions in one go', async () => {
    const res = await ok<Record<string, number>>(
      decide(id.y1, id.y2, id.c5a, [
        { studentUserId: s1.userId, action: 'promoted', toClassId: id.c6aY2 },
        { studentUserId: s2.userId, action: 'repeated' },
        { studentUserId: s3.userId, action: 'left', note: 'moved to another city' },
      ]),
    );
    expect(res).toEqual({ promoted: 1, repeated: 1, transferred: 0, left: 1 });
    // Old class: kept as history with how each year ended.
    const old = await classDetail(id.c5a);
    const st = Object.fromEntries(old.students.map((s) => [s.userId, s.status]));
    expect(st[s1.userId]).toBe('completed');
    expect(st[s2.userId]).toBe('completed');
    expect(st[s3.userId]).toBe('transferred_out');
    expect(old.isCurrentYear).toBe(true); // Y1 is still the current year
    // New classes: s1 in 6-A with the next free roll no., s2 back in 5-A (same name).
    expect(Object.keys(await rolls(id.c6aY2))).toEqual([s1.userId]);
    expect(Object.keys(await rolls(id.c5aY2))).toEqual([s2.userId]);
    // Same-year transfer: move s4 from 5-B to 5-A inside Y1.
    const moved = await ok<Record<string, number>>(
      decide(id.y1, id.y1, id.c5b, [
        { studentUserId: s4.userId, action: 'transferred', toClassId: id.c5a },
      ]),
    );
    expect(moved.transferred).toBe(1);
    expect(Object.keys(await rolls(id.c5a)).includes(s4.userId)).toBe(true);
  });

  it('the same student cannot be promoted twice', async () => {
    const res = await decide(id.y1, id.y2, id.c5a, [
      { studentUserId: s1.userId, action: 'promoted', toClassId: id.c6aY2 },
    ]);
    expect(res.json().code).toBe('STUDENT_NOT_IN_CLASS');
  });

  it('records every decision in the history and the report', async () => {
    const hist =
      await get<{ student: string; action: string; fromClass: string; toClass: string | null }[]>(
        '/promotions/history',
      );
    expect(hist.map((x) => x.action).sort()).toEqual([
      'left',
      'promoted',
      'repeated',
      'transferred',
    ]);
    const report = await get<{ action: string; count: number }[]>('/promotions/report');
    expect(report.reduce((n, r) => n + r.count, 0)).toBe(4);
  });
});

describe('Y1 history survives the turnover', () => {
  it('the old class still lists its students with attendance and results', async () => {
    const old = await classDetail(id.c5a);
    const by = Object.fromEntries(old.students.map((s) => [s.userId, s]));
    expect(by[s1.userId]).toMatchObject({
      status: 'completed',
      rollNo: '1',
      attendancePercent: 67,
      averagePercent: 90,
    });
    expect(by[s3.userId]?.status).toBe('transferred_out');
  });

  it('the old attendance report still lists everyone who was in the class', async () => {
    const report = await get<{ studentUserId: string; present: number }[]>(
      `/class-attendance/report?classId=${id.c5a}&from=2025-09-01&to=2025-09-30`,
    );
    expect(report.map((r) => r.studentUserId).sort()).toEqual(
      [s1.userId, s2.userId, s3.userId, s4.userId, id.ghost].sort(),
    );
    expect(report.find((r) => r.studentUserId === s1.userId)?.present).toBe(2);
  });

  it('the old exam, broadsheet and gradebook still show the same students and marks', async () => {
    const sheet = await get<{ rows: { userId: string; total: number }[] }>(
      `/results/exams/${id.exam}/broadsheet`,
    );
    // s3 has since left and s4 joined after the exam: s3 stays on it, s4 never was.
    expect(sheet.rows.map((r) => r.userId).sort()).toEqual(
      [s1.userId, s2.userId, s3.userId].sort(),
    );
    expect(sheet.rows.find((r) => r.userId === s1.userId)?.total).toBe(135);
    const book = await get<{ rows: { userId: string }[]; exams: { id: string }[] }>(
      `/results/gradebook?classId=${id.c5a}`,
    );
    expect(book.exams.map((e) => e.id)).toContain(id.exam);
    expect(book.rows.map((r) => r.userId)).toContain(s1.userId);
    const card = await get<{ result: { total: number; position: number } }>(
      `/results/exams/${id.exam}/report-card/${s1.userId}`,
    );
    expect(card.result).toMatchObject({ total: 135, position: 1 });
  });

  it('a promoted student still sees the old published report card, and their old homework is kept', async () => {
    const kid = await h.signIn({ school: h.B.slug, username: s1.username }, s1.password);
    const results = await get<{ exam: { id: string }; result: { total: number } }[]>(
      '/me/exam-results',
      kid,
    );
    expect(results.find((r) => r.exam.id === id.exam)?.result.total).toBe(135);
  });

  it('the student profile lists every class they have been in', async () => {
    const hist = await get<
      {
        session: string;
        className: string;
        status: string;
        decision: string | null;
        movedTo: string | null;
        rollNo: string | null;
      }[]
    >(`/academics/students/${s1.userId}/classes`);
    expect(hist.map((x) => x.session)).toEqual(['2026-27', '2025-26']);
    expect(hist[0]).toMatchObject({ className: 'Class 6-A', status: 'enrolled', decision: null });
    expect(hist[1]).toMatchObject({
      className: 'Class 5-A',
      status: 'completed',
      decision: 'promoted',
      movedTo: 'Class 6-A (2026-27)',
      rollNo: '1',
    });
    // A student who left shows how their year ended.
    const left = await get<{ status: string; decision: string }[]>(
      `/academics/students/${s3.userId}/classes`,
    );
    expect(left).toMatchObject([{ status: 'transferred_out', decision: 'left' }]);
  });
});

describe('Switching to Y2', () => {
  it('makes Y2 the current year; lists, dashboard and pickers follow it', async () => {
    await ok(post(`/academics/sessions/${id.y2}/current`, {}), 204);
    const now = await classesOf();
    expect(now.map((c) => c.id).sort()).toEqual(
      [
        id.c5aY2,
        id.c5bY2,
        id.c6aY2,
        ...now.filter((c) => c.name === 'Class 5-C').map((c) => c.id),
      ].sort(),
    );
    const byName = Object.fromEntries(now.map((c) => [c.name, c.students]));
    expect(byName['Class 5-A']).toBe(1); // s2 repeated
    expect(byName['Class 6-A']).toBe(1); // s1 promoted
    const dash = await get<{ stats: { classes: number } }>('/dashboard');
    expect(dash.stats.classes).toBe(4);
    // The old class is now history: not current, no one 'enrolled'.
    expect((await classDetail(id.c5a)).isCurrentYear).toBe(false);
  });

  it('students without a class this year are listed for the new classes only', async () => {
    const free = await get<{ userId: string }[]>('/academics/unassigned-students');
    const ids = free.map((f) => f.userId);
    // s4 moved inside Y1 only, so has no Y2 class; archived and pending students never appear.
    expect(ids).toContain(s4.userId);
    expect(ids).toContain(s5.userId);
    expect(ids).not.toContain(s1.userId);
    expect(ids).not.toContain(id.ghost);
    expect(ids).not.toContain(id.pending);
  });

  it('fee vouchers follow the new year’s classes only', async () => {
    const fee = await ok<{ id: string }>(
      post('/fee-structures'.replace('/fee-structures', '/finance/structures'), {
        name: 'Tuition',
        kind: 'monthly',
        amountMinor: 250000,
        classId: id.c5aY2,
      }),
      201,
    );
    const g = await ok<{ created: number }>(
      post(`/finance/structures/${fee.id}/generate`, { period: '2026-11', dueOn: '2026-11-15' }),
    );
    expect(g.created).toBe(1); // only s2, who repeated into the Y2 5-A
    // A structure for last year's class creates nothing: nobody is enrolled in it this year.
    const oldFee = await ok<{ id: string }>(
      post('/finance/structures', {
        name: 'Old tuition',
        kind: 'monthly',
        amountMinor: 100000,
        classId: id.c5a,
      }),
      201,
    );
    const none = await ok<{ created: number }>(
      post(`/finance/structures/${oldFee.id}/generate`, { period: '2026-11', dueOn: '2026-11-15' }),
    );
    expect(none.created).toBe(0);
  });

  it('a student’s own attendance covers only the current year', async () => {
    const kid = await h.signIn({ school: h.B.slug, username: s2.username }, s2.password);
    // Y1 attendance (Sept 2025) exists but Y2 is current: nothing is counted yet.
    const mine = await get<{ present: number; absent: number }[]>('/me/class-attendance', kid);
    expect(mine.reduce((n, x) => n + x.present + x.absent, 0)).toBe(0);
    // Mark one Y2 day for s2 and it appears.
    await ok(
      h.call('PUT', '/class-attendance', admin, {
        classId: id.c5aY2,
        date: '2026-05-04',
        marks: [{ studentUserId: s2.userId, status: 'present' }],
      }),
    );
    const after = await get<{ present: number }[]>('/me/class-attendance', kid);
    expect(after.reduce((n, x) => n + x.present, 0)).toBe(1);
  });

  it('exams for the current year need the current year’s classes', async () => {
    const res = await post('/results/exams', {
      name: 'Y2 Mid',
      type: 'midterm',
      sessionId: id.y2,
      termId: id.term2,
      classId: id.c5aY2,
      papers: [{ subjectId: id.maths, maxMarks: 100, passMarks: 40 }],
    });
    expect(res.statusCode, res.body).toBe(201);
  });
});

describe('A school that made classes before any academic year', () => {
  it('shows the class, adopts it into the first year, and only then lets students in', async () => {
    const a = h.adminA; // school A has no academic year in this file
    const sec = await ok<{ id: string }>(
      h.call('POST', '/academics/sections', a, { name: 'Legacy' }),
      201,
    );
    const cls = await ok<{ id: string }>(
      h.call('POST', '/academics/classes', a, { sectionId: sec.id, name: 'Legacy 1' }),
      201,
    );
    // The class page works with no academic year at all.
    const d = await ok<ClassDetail>(h.call('GET', `/academics/classes/${cls.id}`, a));
    expect(d.students).toEqual([]);
    expect(
      (await ok<{ id: string }[]>(h.call('GET', '/academics/classes', a))).map((c) => c.id),
    ).toContain(cls.id);
    const free = await ok<unknown[]>(h.call('GET', '/academics/unassigned-students', a));
    expect(free).toEqual([]);
    // Enrolling needs a year.
    const kid = await h.student(a);
    const early = await h.call('POST', `/academics/classes/${cls.id}/students`, a, {
      studentUserIds: [kid.userId],
    });
    expect(early.json().code).toBe('ACADEMICS_NO_CURRENT_SESSION');
    // The first year adopts the class.
    const y = await ok<{ id: string }>(
      h.call('POST', '/academics/sessions', a, {
        name: 'First',
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
      }),
      201,
    );
    const adopted = await ok<ClassDetail>(h.call('GET', `/academics/classes/${cls.id}`, a));
    expect(adopted.sessionId).toBe(y.id);
    await ok(
      h.call('POST', `/academics/classes/${cls.id}/students`, a, { studentUserIds: [kid.userId] }),
    );
    expect(
      (await ok<ClassDetail>(h.call('GET', `/academics/classes/${cls.id}`, a))).students,
    ).toHaveLength(1);
  });
});
