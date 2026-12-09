import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { complete, lessonIn } from './learn-world.js';
import { startMockS3 } from './mock-s3.js';
import { buildWorld, made, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;
let mock: Awaited<ReturnType<typeof startMockS3>>;
let english: string; // a second course in the pathway
let lesson1: string;
let lesson2: string;
let pathwayId: string;

const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code;
const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform(
    { actor: 'test', action: 'test.fixture', reason: 'pathway tests' },
    fn,
  ) as Promise<T>;
const png = () =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const standing = (cookie: string, id = pathwayId) =>
  made<{
    percent: number;
    eligible: boolean;
    grade: number | null;
    certificate: { serial: string } | null;
    courses: { id: string }[];
  }>(h.call('GET', `/pathways/mine/${id}`, cookie));

beforeAll(async () => {
  mock = await startMockS3('R2KEY');
  h = await harness({
    R2_ENDPOINT: mock.endpoint,
    R2_ACCESS_KEY_ID: 'R2KEY',
    R2_SECRET_ACCESS_KEY: 'R2SECRET',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  WB = await buildWorld(h, h.adminB, h.B.slug);
  english = (
    await made<{ id: string }>(
      h.call('POST', '/courses', h.adminA, {
        name: 'English',
        classId: W.klass.id,
        teacherUserId: W.teacher.userId,
      }),
    )
  ).id;
  lesson1 = (await lessonIn(h, W, { title: 'Maths 1' })).lesson;
  lesson2 = (await lessonIn(h, W, { title: 'English 1', courseId: english })).lesson;
  pathwayId = (
    await made<{ id: string }>(
      h.call('POST', '/pathways', W.teacher.cookie, {
        title: 'Foundations',
        description: 'Core skills',
      }),
    )
  ).id;
  await made(
    h.call('PUT', `/pathways/${pathwayId}/courses`, W.teacher.cookie, {
      courseIds: [W.course.id, english],
    }),
  );
}, 240_000);
afterAll(async () => {
  await h.close();
  await mock.close();
});

describe('setting up a pathway', () => {
  it('lets a teacher put only their own courses in it', async () => {
    const mine = await made<{ id: string }>(
      h.call('POST', '/pathways', W.otherTeacher.cookie, { title: 'Theirs' }),
    );
    const r = await h.call('PUT', `/pathways/${mine.id}/courses`, W.otherTeacher.cookie, {
      courseIds: [W.course.id],
    });
    expect(r.statusCode).toBe(404); // not their course
    // And cannot touch my pathway at all.
    for (const [method, path, body] of [
      ['GET', `/pathways/${pathwayId}`, undefined],
      ['PATCH', `/pathways/${pathwayId}`, { title: 'xx' }],
      ['PUT', `/pathways/${pathwayId}/courses`, { courseIds: [] }],
      ['POST', `/pathways/${pathwayId}/assign`, { studentIds: [W.s1.userId] }],
    ] as const) {
      expect(
        (await h.call(method, path, W.otherTeacher.cookie, body)).statusCode,
        `${method} ${path}`,
      ).toBe(404);
      expect(
        (await h.call(method, path, WB.teacher.cookie, body)).statusCode,
        `other org ${method} ${path}`,
      ).toBe(404);
    }
    expect((await h.call('GET', `/pathways/${pathwayId}`, h.adminA)).statusCode).toBe(200); // an administrator can
    expect((await h.call('POST', '/pathways', W.s1.cookie, { title: 'x' })).statusCode).toBe(403);
  });

  it('assigns a class and named students, enrols them in every course, and skips unpaid students', async () => {
    // s1 is in the class; s2 and a pending student are named.
    await asPlatform((tx) =>
      tx.execute(sql`
        insert into class_enrolments (institution_id, campus_id, session_id, class_id, student_user_id, status)
        select ${h.A.institutionId}, ${h.A.campusId}, (select id from academic_sessions where is_current and institution_id = ${h.A.institutionId} limit 1), ${W.klass.id}, ${W.s1.userId}, 'enrolled'`),
    );
    const username = `pend.${Date.now().toString(36)}`;
    await made(
      h.call('POST', '/people/students', h.adminA, {
        name: 'Pending Kid',
        username,
        guardian: { name: 'Parent Name', email: `${username}@example.test`, phone: '0300 1234567' },
      }),
    );
    const pending = (
      await made<{ userId: string; username: string }[]>(
        h.call('GET', '/people/students', h.adminA),
      )
    ).find((s) => s.username === username)?.userId;

    const r = await made<{ assigned: number; skipped: number }>(
      h.call('POST', `/pathways/${pathwayId}/assign`, W.teacher.cookie, {
        classId: W.klass.id,
        studentIds: [W.s2.userId, pending],
      }),
    );
    expect(r).toEqual({ assigned: 2, skipped: 1 });
    const enrolled = await asPlatform<{ rows: { n: number }[] }>((tx) =>
      tx.execute(
        sql`select count(*)::int as n from enrollments where course_id = ${english} and student_user_id in (${W.s1.userId}, ${W.s2.userId})`,
      ),
    );
    expect(enrolled.rows[0]?.n).toBe(2);
    expect(
      (await h.call('POST', `/pathways/${pathwayId}/assign`, W.teacher.cookie, {})).statusCode,
    ).toBe(400);
  });

  // Audit F5: assigning must not let a teacher enrol a student they do not already teach.
  it('skips students the teacher does not teach; an administrator can still assign anyone', async () => {
    const rows = async (student: string) =>
      (
        await asPlatform<{ rows: { n: number }[] }>((tx) =>
          tx.execute(
            sql`select count(*)::int as n from enrollments where student_user_id = ${student}`,
          ),
        )
      ).rows[0]?.n;
    const r = await made<{ assigned: number; skipped: number }>(
      h.call('POST', `/pathways/${pathwayId}/assign`, W.teacher.cookie, {
        studentIds: [W.outsider.userId],
      }),
    );
    expect(r).toEqual({ assigned: 0, skipped: 1 });
    expect(await rows(W.outsider.userId)).toBe(0);
    expect(
      (await h.call('GET', `/learning/students/${W.outsider.userId}`, W.teacher.cookie)).statusCode,
    ).toBe(404);

    const kid = await h.student(h.adminA);
    const own = await made<{ id: string }>(
      h.call('POST', '/pathways', h.adminA, { title: 'Admin pathway' }),
    );
    await made(h.call('PUT', `/pathways/${own.id}/courses`, h.adminA, { courseIds: [english] }));
    expect(
      await made(
        h.call('POST', `/pathways/${own.id}/assign`, h.adminA, { studentIds: [kid.userId] }),
      ),
    ).toEqual({ assigned: 1, skipped: 0 });
    expect(await rows(kid.userId)).toBe(1);
  });
});

describe('what students see', () => {
  it('hides a draft pathway and shows a published one only to the students it was assigned to', async () => {
    expect(
      (await made<{ id: string }[]>(h.call('GET', '/pathways/mine', W.s1.cookie))).length,
    ).toBe(0);
    expect((await h.call('GET', `/pathways/mine/${pathwayId}`, W.s1.cookie)).statusCode).toBe(404);
    await made(
      h.call('PATCH', `/pathways/${pathwayId}`, W.teacher.cookie, { status: 'published' }),
    );
    expect(
      (await made<{ id: string }[]>(h.call('GET', '/pathways/mine', W.s1.cookie))).map((p) => p.id),
    ).toEqual([pathwayId]);
    expect((await h.call('GET', `/pathways/mine/${pathwayId}`, W.outsider.cookie)).statusCode).toBe(
      404,
    ); // not assigned
    expect((await h.call('GET', `/pathways/mine/${pathwayId}`, WB.s1.cookie)).statusCode).toBe(404);
    expect((await h.call('GET', '/pathways/mine', W.teacher.cookie)).statusCode).toBe(403);
    expect((await h.call('GET', '/pathways/mine', W.s1.guardianCookie)).statusCode).toBe(403);
  });

  it('shares links and files with the assigned students only', async () => {
    const file = (
      await h.app.inject({
        method: 'POST',
        url: '/v1/files?name=guide.png',
        headers: {
          cookie: W.teacher.cookie,
          origin: 'http://localhost:3000',
          'content-type': 'application/octet-stream',
        },
        payload: png(),
      })
    ).json() as { id: string };
    await made(
      h.call('PUT', `/pathways/${pathwayId}/resources`, W.teacher.cookie, {
        resources: [
          { title: 'Reading list', url: 'https://example.org/list' },
          { title: 'Study guide', fileId: file.id },
        ],
      }),
    );
    expect(
      (
        await h.call('PUT', `/pathways/${pathwayId}/resources`, W.teacher.cookie, {
          resources: [{ title: 'Both', url: 'https://x.org', fileId: file.id }],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await h.call('PUT', `/pathways/${pathwayId}/resources`, W.teacher.cookie, {
          resources: [{ title: 'Bad', url: 'ftp://x' }],
        })
      ).statusCode,
    ).toBe(400);
    const mine = await made<{ resources: { title: string }[] }>(
      h.call('GET', `/pathways/mine/${pathwayId}`, W.s1.cookie),
    );
    expect(mine.resources.map((r) => r.title)).toEqual(['Reading list', 'Study guide']);
    const read = (cookie: string) =>
      h.app.inject({
        method: 'GET',
        url: `/v1/files/${file.id}`,
        headers: { cookie, origin: 'http://localhost:3000' },
      });
    expect((await read(W.s1.cookie)).statusCode).toBe(200);
    expect((await read(W.outsider.cookie)).statusCode).toBe(404);
  });
});

describe('progress, grade and certificate', () => {
  it('measures progress across all the pathway’s courses', async () => {
    expect((await standing(W.s1.cookie)).percent).toBe(0);
    await complete(h, W.s1.cookie, lesson1);
    const half = await standing(W.s1.cookie);
    expect(half.percent).toBe(50);
    expect(half.eligible).toBe(false);
    expect(half.courses).toHaveLength(2);
    expect((await standing(W.s2.cookie)).percent).toBe(0); // someone else's progress is not mine
  });

  it('refuses a certificate until every lesson is done, then issues one, once', async () => {
    const early = await h.call('POST', `/pathways/mine/${pathwayId}/certificate`, W.s1.cookie);
    expect(early.statusCode).toBe(409);
    expect(code(early)).toBe('PATHWAY_NOT_ELIGIBLE');
    await complete(h, W.s1.cookie, lesson2);
    const done = await standing(W.s1.cookie);
    expect(done).toMatchObject({ percent: 100, eligible: true });
    const first = await made<{ id: string; serial: string }>(
      h.call('POST', `/pathways/mine/${pathwayId}/certificate`, W.s1.cookie),
    );
    expect(first.serial).toMatch(/^EDU-\d{4}-[0-9A-F]{8}$/);
    const again = await made<{ id: string }>(
      h.call('POST', `/pathways/mine/${pathwayId}/certificate`, W.s1.cookie),
    );
    expect(again.id).toBe(first.id);
    expect((await standing(W.s1.cookie)).certificate?.serial).toBe(first.serial);
    // Someone who has not finished cannot get one by asking.
    expect(
      (await h.call('POST', `/pathways/mine/${pathwayId}/certificate`, W.s2.cookie)).statusCode,
    ).toBe(409);
    expect(
      (await h.call('POST', `/pathways/mine/${pathwayId}/certificate`, W.outsider.cookie))
        .statusCode,
    ).toBe(404);
  });

  it('shows the printed certificate to the student, their guardian and staff, and nobody else', async () => {
    const { id } = await made<{ id: string }>(
      h.call('POST', `/pathways/mine/${pathwayId}/certificate`, W.s1.cookie),
    );
    const view = await made<{
      student: string;
      pathway: string;
      serial: string;
      organization: string;
    }>(h.call('GET', `/pathways/certificates/${id}`, W.s1.cookie));
    expect(view).toMatchObject({ pathway: 'Foundations' });
    expect(view.student).toContain('Kid');
    expect(view.organization).toBeTruthy();
    for (const cookie of [W.s1.guardianCookie, W.teacher.cookie, h.adminA])
      expect((await h.call('GET', `/pathways/certificates/${id}`, cookie)).statusCode).toBe(200);
    const pdf = await h.call('GET', `/pathways/certificates/${id}/pdf`, W.s1.guardianCookie);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await h.call('GET', `/pathways/certificates/${id}/pdf`, W.s2.cookie)).statusCode).toBe(
      404,
    );
    for (const [who, cookie] of [
      ['another student', W.s2.cookie],
      ['another guardian', W.s2.guardianCookie],
      ['another organization', WB.s1.cookie],
      ['another organization’s staff', WB.teacher.cookie],
    ] as const) {
      expect((await h.call('GET', `/pathways/certificates/${id}`, cookie)).statusCode, who).toBe(
        404,
      );
    }
  });

  it('also needs a passing grade where results are published', async () => {
    const west = await made<{ id: string }>(
      h.call('POST', '/pathways', W.teacher.cookie, { title: 'Graded path' }),
    );
    await made(
      h.call('PUT', `/pathways/${west.id}/courses`, W.teacher.cookie, { courseIds: [W.course.id] }),
    );
    await made(h.call('PATCH', `/pathways/${west.id}`, W.teacher.cookie, { status: 'published' }));
    await made(
      h.call('POST', `/pathways/${west.id}/assign`, W.teacher.cookie, {
        studentIds: [W.s1.userId],
      }),
    );
    // s1 finished every lesson in the Maths course; now a published test result of 30% (pass mark 40%).
    const test = await W.newAssessment('Class test', 'test');
    await made(
      h.call('PUT', `/assessments/${test}/results`, W.teacher.cookie, {
        results: [{ studentUserId: W.s1.userId, marks: 3 }],
      }),
    );
    await made(h.call('POST', `/assessments/${test}/publish`, W.teacher.cookie));
    const failing = await standing(W.s1.cookie, west.id);
    expect(failing.percent).toBe(100);
    expect(failing.grade).toBe(30);
    expect(failing.eligible).toBe(false); // lessons done, but below the pass mark
    expect(
      (await h.call('POST', `/pathways/mine/${west.id}/certificate`, W.s1.cookie)).statusCode,
    ).toBe(409);
    // A second published result lifts the average to 55%.
    const test2 = await W.newAssessment('Second test', 'test');
    await made(
      h.call('PUT', `/assessments/${test2}/results`, W.teacher.cookie, {
        results: [{ studentUserId: W.s1.userId, marks: 8 }],
      }),
    );
    await made(h.call('POST', `/assessments/${test2}/publish`, W.teacher.cookie));
    const passing = await standing(W.s1.cookie, west.id);
    expect(passing.grade).toBe(55);
    expect(passing.eligible).toBe(true);
    expect(
      (await h.call('POST', `/pathways/mine/${west.id}/certificate`, W.s1.cookie)).statusCode,
    ).toBe(200);
  });

  it('gives the teacher each student’s progress, grade and certificate', async () => {
    const d = await made<{
      students: { name: string; percent: number; certificate: string | null }[];
      courses: unknown[];
      resources: unknown[];
    }>(h.call('GET', `/pathways/${pathwayId}`, W.teacher.cookie));
    expect(d.courses).toHaveLength(2);
    expect(d.resources).toHaveLength(2);
    const s1 = d.students.find((s) => s.percent === 100);
    expect(s1?.certificate).toMatch(/^EDU-/);
    expect(d.students.some((s) => s.percent === 0 && s.certificate === null)).toBe(true);
    const listed = await made<{ id: string; students: number; certificates: number }[]>(
      h.call('GET', '/pathways', W.teacher.cookie),
    );
    expect(listed.find((p) => p.id === pathwayId)).toMatchObject({ students: 2, certificates: 1 });
    expect(
      (await made<{ id: string }[]>(h.call('GET', '/pathways', W.otherTeacher.cookie))).some(
        (p) => p.id === pathwayId,
      ),
    ).toBe(false);
  });

  it('unassigning removes the pathway from the student without touching their lessons', async () => {
    expect(
      (await h.call('DELETE', `/pathways/${pathwayId}/students/${W.s2.userId}`, W.teacher.cookie))
        .statusCode,
    ).toBe(204);
    expect((await h.call('GET', `/pathways/mine/${pathwayId}`, W.s2.cookie)).statusCode).toBe(404);
    expect((await h.call('GET', `/content/mine/courses/${english}`, W.s2.cookie)).statusCode).toBe(
      200,
    ); // still enrolled
  });
});
