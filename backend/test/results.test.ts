import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rank } from '../src/modules/results/application/results.service.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { harness, uniq } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
let admin: string;
let sessionId: string;
let termId: string;
beforeAll(async () => {
  h = await harness();
  admin = h.adminA;
  sessionId = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/sessions', admin, {
        name: `S ${uniq()}`,
        startsOn: '2026-04-01',
        endsOn: '2027-03-31',
        isCurrent: true,
      }),
      201,
    )
  ).id;
  termId = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/terms', admin, {
        sessionId,
        name: 'Term 1',
        startsOn: '2026-04-01',
        endsOn: '2026-09-30',
        isCurrent: true,
      }),
      201,
    )
  ).id;
});
afterAll(() => h.close());

describe('ranking', () => {
  it('gives equal totals the same position', () => {
    expect(rank([90, 80, 80, 70])).toEqual([1, 2, 2, 4]);
    expect(rank([])).toEqual([]);
  });
});

/** A class with a maths teacher, three students and an exam with two papers. */
async function setup() {
  const sec = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/sections', admin, { name: `Sec ${uniq()}` }),
      201,
    )
  ).id;
  const t = await h.teacher(admin);
  const cls = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', admin, {
        sectionId: sec,
        name: `Cls ${uniq()}`,
        classTeacherUserId: t.userId,
      }),
      201,
    )
  ).id;
  const maths = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/subjects', admin, { name: `Maths ${uniq()}` }),
      201,
    )
  ).id;
  const urdu = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/subjects', admin, { name: `Urdu ${uniq()}` }),
      201,
    )
  ).id;
  await h.ok(
    h.call('PUT', `/academics/classes/${cls}/subjects/${maths}`, admin, {
      teacherUserId: t.userId,
    }),
    204,
  );
  const kids = [await h.student(admin), await h.student(admin), await h.student(admin)];
  await h.ok(
    h.call('POST', `/academics/classes/${cls}/students`, admin, {
      studentUserIds: kids.map((k) => k.userId),
    }),
  );
  const exam = (
    await h.ok<{ id: string }>(
      h.call('POST', '/results/exams', admin, {
        name: `Mid ${uniq()}`,
        type: 'midterm',
        sessionId,
        termId,
        classId: cls,
        papers: [
          { subjectId: maths, maxMarks: 100, passMarks: 40 },
          { subjectId: urdu, maxMarks: 50, passMarks: 20 },
        ],
      }),
      201,
    )
  ).id;
  return { cls, t, maths, urdu, kids, exam };
}

describe('marks entry rules', () => {
  it('a teacher enters only their own subject, within the maximum, only while draft', async () => {
    const { t, maths, urdu, kids, exam } = await setup();
    const [a, b, c] = kids as [(typeof kids)[0], (typeof kids)[0], (typeof kids)[0]];
    const put = (cookie: string, subjectId: string, rows: unknown[]) =>
      h.call('PUT', `/results/exams/${exam}/marks`, cookie, { subjectId, marks: rows });
    expect((await put(t.cookie, urdu, [{ studentUserId: a.userId, marks: 10 }])).json().code).toBe(
      'RESULTS_NOT_YOUR_SUBJECT',
    );
    expect(
      (await put(t.cookie, maths, [{ studentUserId: a.userId, marks: 101 }])).json().code,
    ).toBe('RESULT_MARKS_EXCEED_TOTAL');
    const stranger = await h.student(admin);
    expect(
      (await put(t.cookie, maths, [{ studentUserId: stranger.userId, marks: 5 }])).json().code,
    ).toBe('STUDENT_NOT_IN_CLASS');
    await h.ok(
      put(t.cookie, maths, [
        { studentUserId: a.userId, marks: 90 },
        { studentUserId: b.userId, marks: 35 },
        { studentUserId: c.userId, marks: null, absent: true },
      ]),
    );
    const sheet = await h.ok<{ students: { marks: number | null; absent: boolean }[] }>(
      h.call('GET', `/results/exams/${exam}/sheet?subjectId=${maths}`, t.cookie),
    );
    expect(sheet.students.map((s) => [s.marks, s.absent]).sort()).toEqual(
      [
        [35, false],
        [90, false],
        [null, true],
      ].sort(),
    );
    // another teacher cannot even see this exam
    const other = await h.teacher(admin);
    expect(
      (await h.call('GET', `/results/exams/${exam}/broadsheet`, other.cookie)).statusCode,
    ).toBe(404);
    expect((await put(other.cookie, maths, [])).statusCode).toBe(404);
  });
});

describe('review, approval and publishing', () => {
  it('moves draft -> under review -> approved -> published, calculates results, and shows only published ones to families', async () => {
    const { t, maths, urdu, kids, exam } = await setup();
    const [a, b, c] = kids as [(typeof kids)[0], (typeof kids)[0], (typeof kids)[0]];
    const marks = (subjectId: string, vals: (number | null)[]) =>
      h.ok(
        h.call('PUT', `/results/exams/${exam}/marks`, admin, {
          subjectId,
          marks: kids.map((k, i) => ({
            studentUserId: k.userId,
            marks: vals[i],
            absent: vals[i] === null,
          })),
        }),
      );
    await marks(maths, [90, 50, 30]);
    // incomplete: Urdu has no marks yet
    expect((await h.call('POST', `/results/exams/${exam}/submit`, t.cookie)).json().code).toBe(
      'RESULTS_INCOMPLETE',
    );
    await marks(urdu, [45, 20, null]);
    // a teacher cannot approve or publish
    expect((await h.call('POST', `/results/exams/${exam}/approve`, t.cookie)).statusCode).toBe(403);
    expect((await h.call('POST', `/results/exams/${exam}/publish`, t.cookie)).statusCode).toBe(403);
    // publishing straight from draft is refused
    expect((await h.call('POST', `/results/exams/${exam}/publish`, admin)).json().code).toBe(
      'RESULTS_INVALID_TRANSITION',
    );
    await h.ok(h.call('POST', `/results/exams/${exam}/submit`, t.cookie), 204);
    // marks are locked once submitted
    expect(
      (
        await h.call('PUT', `/results/exams/${exam}/marks`, t.cookie, {
          subjectId: maths,
          marks: [],
        })
      ).json().code,
    ).toBe('RESULTS_LOCKED');

    // before publishing, the guardian sees nothing
    const g = await h.signIn({ email: a.guardianEmail }, a.guardianTemp as string);
    expect(await h.ok<unknown[]>(h.call('GET', '/me/exam-results', g))).toEqual([]);

    const sheet = await h.ok<{
      rows: {
        userId: string;
        total: number;
        max: number;
        percent: number;
        grade: string;
        position: number;
        passed: boolean;
      }[];
      subjects: unknown[];
    }>(h.call('GET', `/results/exams/${exam}/broadsheet`, admin));
    const by = (u: string) => sheet.rows.find((r) => r.userId === u);
    expect(by(a.userId)).toMatchObject({
      total: 135,
      max: 150,
      percent: 90,
      grade: 'A+',
      position: 1,
      passed: true,
    });
    expect(by(b.userId)).toMatchObject({
      total: 70,
      max: 150,
      percent: 46.67,
      grade: 'E',
      position: 2,
      passed: true,
    });
    expect(by(c.userId)).toMatchObject({
      total: 30,
      max: 150,
      percent: 20,
      grade: 'F',
      position: 3,
      passed: false,
    }); // absent in Urdu and below pass in Maths
    expect(sheet.rows.map((r) => r.position)).toEqual([1, 2, 3]);

    await h.ok(h.call('POST', `/results/exams/${exam}/return`, admin), 204); // sent back for corrections
    await marks(maths, [90, 50, 30]);
    await h.ok(h.call('POST', `/results/exams/${exam}/submit`, admin), 204);
    await h.ok(h.call('POST', `/results/exams/${exam}/approve`, admin), 204);
    await h.ok(h.call('POST', `/results/exams/${exam}/publish`, admin), 204);
    expect((await h.call('POST', `/results/exams/${exam}/publish`, admin)).json().code).toBe(
      'RESULTS_INVALID_TRANSITION',
    );
    expect(
      (
        await h.call('PUT', `/results/exams/${exam}/marks`, admin, { subjectId: maths, marks: [] })
      ).json().code,
    ).toBe('RESULTS_LOCKED');

    // each guardian sees only their own child's published card
    const cards = await h.ok<
      {
        studentUserId: string;
        result: { total: number; grade: string };
        exam: { status: string };
      }[]
    >(h.call('GET', '/me/exam-results', g));
    expect(cards.map((x) => x.studentUserId)).toEqual([a.userId]);
    expect(cards[0]).toMatchObject({
      result: { total: 135, grade: 'A+' },
      exam: { status: 'published' },
    });
    const kidSession = await h.signIn({ school: h.A.slug, username: b.username }, b.tempPassword);
    const own = await h.ok<{ studentUserId: string }[]>(
      h.call('GET', '/me/exam-results', kidSession),
    );
    expect(own.map((x) => x.studentUserId)).toEqual([b.userId]);
    // the audit trail records every step
    const rows = await h.db.withTenant(
      { tenantId: h.A.institutionId, campus: ALL_CAMPUSES },
      (tx) =>
        tx.execute<{ action: string }>(
          `select action from audit_log where entity_id = '${exam}' order by at` as never,
        ),
    );
    expect(rows.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining([
        'results.exam_under_review',
        'results.exam_approved',
        'results.exam_published',
      ]),
    );
  });

  it('a custom grading scale changes the grades, and must reach 0%', async () => {
    const bad = await h.call('PUT', '/results/grading-scale', admin, {
      bands: [
        { minPercent: 50, grade: 'P' },
        { minPercent: 80, grade: 'D' },
      ],
    });
    expect(bad.statusCode).toBe(400);
    await h.ok(
      h.call('PUT', '/results/grading-scale', admin, {
        bands: [
          { minPercent: 0, grade: 'Fail' },
          { minPercent: 40, grade: 'Pass' },
          { minPercent: 75, grade: 'Distinction' },
        ],
      }),
      204,
    );
    const { kids, maths, urdu, exam } = await setup();
    for (const subjectId of [maths, urdu])
      await h.ok(
        h.call('PUT', `/results/exams/${exam}/marks`, admin, {
          subjectId,
          marks: kids.map((k, i) => ({ studentUserId: k.userId, marks: [40, 25, 5][i] })),
        }),
      );
    const sheet = await h.ok<{ rows: { grade: string }[] }>(
      h.call('GET', `/results/exams/${exam}/broadsheet`, admin),
    );
    expect(sheet.rows.map((r) => r.grade)).toEqual(['Pass', 'Fail', 'Fail']);
    await h.ok(
      h.call('PUT', '/results/grading-scale', admin, {
        bands: [
          { minPercent: 0, grade: 'F' },
          { minPercent: 50, grade: 'P' },
        ],
      }),
      204,
    );
  });
});

describe('remarks, comment bank, aptitude and gradebook', () => {
  it('teachers write about their own students only', async () => {
    const { t, kids, cls, exam, maths } = await setup();
    const [a] = kids as [(typeof kids)[0]];
    const outsider = await h.student(admin);
    const body = {
      studentUserId: a.userId,
      sessionId,
      termId,
      category: 'behavior',
      remark: 'Polite and helpful.',
    };
    await h.ok(h.call('POST', '/results/remarks', t.cookie, body), 201);
    expect(
      (
        await h.call('POST', '/results/remarks', t.cookie, {
          ...body,
          studentUserId: outsider.userId,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await h.ok<{ remark: string }[]>(
          h.call('GET', `/results/remarks?studentUserId=${a.userId}`, t.cookie),
        )
      )[0]?.remark,
    ).toBe('Polite and helpful.');

    const c = await h.ok<{ id: string }>(
      h.call('POST', '/results/comments', t.cookie, {
        category: 'positive',
        text: 'Keep up the good work!',
      }),
      201,
    );
    expect(
      (await h.ok<{ id: string }[]>(h.call('GET', '/results/comments', t.cookie))).some(
        (x) => x.id === c.id,
      ),
    ).toBe(true);
    const other = await h.teacher(admin);
    expect((await h.call('DELETE', `/results/comments/${c.id}`, other.cookie)).statusCode).toBe(
      404,
    ); // not their comment
    await h.ok(h.call('DELETE', `/results/comments/${c.id}`, t.cookie), 204);

    const skill = await h.ok<{ id: string }>(
      h.call('POST', '/results/skills', admin, { name: `Teamwork ${uniq()}`, maxRating: 5 }),
      201,
    );
    expect(
      (await h.call('POST', '/results/skills', t.cookie, { name: 'x y', maxRating: 5 })).statusCode,
    ).toBe(403);
    expect(
      (
        await h.call('PUT', '/results/ratings', t.cookie, {
          skillId: skill.id,
          studentUserId: a.userId,
          termId,
          rating: 6,
        })
      ).statusCode,
    ).toBe(400);
    await h.ok(
      h.call('PUT', '/results/ratings', t.cookie, {
        skillId: skill.id,
        studentUserId: a.userId,
        termId,
        rating: 4,
        comment: 'Great',
      }),
      204,
    );
    const card = await h.ok<{
      remarks: { remark: string }[];
      skills: { rating: number }[];
      attendance: { total: number };
    }>(h.call('GET', `/results/exams/${exam}/report-card/${a.userId}`, t.cookie));
    expect(card.remarks[0]?.remark).toBe('Polite and helpful.');
    expect(card.skills[0]?.rating).toBe(4);

    await h.ok(
      h.call('PUT', `/results/exams/${exam}/marks`, admin, {
        subjectId: maths,
        marks: kids.map((k) => ({ studentUserId: k.userId, marks: 60 })),
      }),
    );
    const gb = await h.ok<{ exams: unknown[]; rows: { cells: ({ percent: number } | null)[] }[] }>(
      h.call('GET', `/results/gradebook?classId=${cls}`, t.cookie),
    );
    expect(gb.exams).toHaveLength(1);
    expect(gb.rows).toHaveLength(3);
  });

  it('keeps schools apart', async () => {
    const { exam, kids } = await setup();
    expect((await h.call('GET', `/results/exams/${exam}/broadsheet`, h.adminB)).statusCode).toBe(
      404,
    );
    expect((await h.call('POST', `/results/exams/${exam}/approve`, h.adminB)).statusCode).toBe(404);
    expect(
      (await h.call('GET', `/results/exams/${exam}/report-card/${kids[0]?.userId}`, h.adminB))
        .statusCode,
    ).toBe(404);
    expect(await h.ok<unknown[]>(h.call('GET', '/results/exams', h.adminB))).toEqual([]);
  });
});
