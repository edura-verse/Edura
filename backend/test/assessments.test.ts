import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { buildWorld, made, openQuiz, startAttempt, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;

const BIG = '1000000';
beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: BIG,
    RATE_LIMIT_USER_PER_MINUTE: BIG,
    RATE_LIMIT_TENANT_PER_MINUTE: BIG,
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  WB = await buildWorld(h, h.adminB, h.B.slug);
}, 240_000);
afterAll(async () => {
  await h.close();
});

interface Detail {
  title: string;
  totalMarks: number;
  dueOn: string | null;
  class: { name: string; sectionName: string | null } | null;
  classStudentsNotInCourse: string[];
  students: { studentUserId: string; marks: number | null }[];
}
const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code;
const get = (id: string) => made<Detail>(h.call('GET', `/assessments/${id}`, W.teacher.cookie));
const patch = (id: string, body: unknown, cookie = W.teacher.cookie) =>
  h.call('PATCH', `/assessments/${id}`, cookie, body);
const remove = (id: string, cookie = W.teacher.cookie) =>
  h.call('DELETE', `/assessments/${id}`, cookie);
const mark = (id: string, studentUserId: string, marks: number) =>
  made(
    h.call('PUT', `/assessments/${id}/results`, W.teacher.cookie, {
      results: [{ studentUserId, marks }],
    }),
  );

describe('which class, and who of it is missing', () => {
  it('names the class and lists class students who are not on the course', async () => {
    const late = await h.student(h.adminA);
    await made(
      h.call('POST', `/academics/classes/${W.klass.id}/students`, h.adminA, {
        studentUserIds: [late.userId],
      }),
    );
    const id = await W.newAssessment('Roster');
    const d = await get(id);
    expect(d.class?.name).toBe('Class 5');
    expect(d.class?.sectionName).toBe('Primary');
    expect(d.classStudentsNotInCourse).toEqual([late.userId]);
    const list = await made<{ id: string; className: string; sectionName: string }[]>(
      h.call('GET', '/assessments', W.teacher.cookie),
    );
    expect(list.find((a) => a.id === id)).toMatchObject({
      className: 'Class 5',
      sectionName: 'Primary',
    });
    await made(
      h.call('POST', `/courses/${W.course.id}/students`, h.adminA, {
        studentUserIds: d.classStudentsNotInCourse,
      }),
    );
    const after = await get(id);
    expect(after.classStudentsNotInCourse).toEqual([]);
    expect(after.students.map((s) => s.studentUserId)).toContain(late.userId);
  });
});

describe('edit and delete', () => {
  it('edits title, total and date, but never below a mark already given', async () => {
    const id = await W.newAssessment('Edit me');
    await mark(id, W.s1.userId, 8);
    expect((await patch(id, { totalMarks: 7 })).statusCode).toBe(400);
    expect(
      (await patch(id, { totalMarks: 8, title: 'Edited', dueOn: '2027-01-05' })).statusCode,
    ).toBe(204);
    expect(await get(id)).toMatchObject({ title: 'Edited', totalMarks: 8, dueOn: '2027-01-05' });
    expect((await patch(id, { dueOn: null })).statusCode).toBe(204);
    expect((await get(id)).dueOn).toBeNull();
    expect((await patch(id, { kind: 'exam' })).statusCode).toBe(400);
  });

  it('deletes a draft with its marks and unused quiz', async () => {
    const id = await W.newAssessment('Delete me');
    await openQuiz(h, W, id);
    // The quiz's questions set the total, so it cannot be typed over.
    expect((await patch(id, { totalMarks: 50 })).statusCode).toBe(400);
    expect((await remove(id)).statusCode).toBe(204);
    expect((await h.call('GET', `/assessments/${id}`, W.teacher.cookie)).statusCode).toBe(404);
    const plain = await W.newAssessment('Delete me too');
    await mark(plain, W.s1.userId, 3);
    expect((await remove(plain)).statusCode).toBe(204);
  });

  it('refuses once students have attempted or can see the results', async () => {
    const tried = await W.newAssessment('Attempted');
    const { quizId } = await openQuiz(h, W, tried);
    await startAttempt(h, W.s1.cookie, quizId);
    const r = await remove(tried);
    expect(r.statusCode).toBe(409);
    expect(code(r)).toBe('ASSESSMENT_HAS_ATTEMPTS');

    const out = await W.newAssessment('Published');
    await mark(out, W.s1.userId, 5);
    await made(h.call('POST', `/assessments/${out}/publish`, W.teacher.cookie));
    for (const res of [await remove(out), await patch(out, { title: 'No' })]) {
      expect(res.statusCode).toBe(409);
      expect(code(res)).toBe('ASSESSMENT_PUBLISHED');
    }
  });

  it('is only for the course teacher or an administrator of that organization', async () => {
    const id = await W.newAssessment('Mine');
    for (const cookie of [W.otherTeacher.cookie, W.s1.cookie]) {
      expect((await patch(id, { title: 'Theirs' }, cookie)).statusCode).toBeGreaterThanOrEqual(403);
      expect((await remove(id, cookie)).statusCode).toBeGreaterThanOrEqual(403);
    }
    expect((await remove(id, WB.teacher.cookie)).statusCode).toBe(404);
    expect((await remove(id, h.adminA)).statusCode).toBe(204);
  });
});
