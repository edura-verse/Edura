import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { harness, uniq } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const get = (url: string, key: string) =>
  h.app.inject({
    method: 'GET',
    url: `/v1/public${url}`,
    headers: { authorization: `Bearer ${key}` },
  });

/** A class with two students and two subjects, all marked, then submitted, approved and published. */
async function exam(c: string, label: string, publish: boolean) {
  const year = await h.ok<{ id: string }>(
    h.call('POST', '/academics/sessions', c, {
      name: `${label} year ${uniq()}`,
      startsOn: '2026-04-01',
      endsOn: '2027-03-31',
      isCurrent: true,
    }),
    201,
  );
  const sec = await h.ok<{ id: string }>(
    h.call('POST', '/academics/sections', c, { name: `${label} ${uniq()}`, sessionId: year.id }),
    201,
  );
  const klass = await h.ok<{ id: string }>(
    h.call('POST', '/academics/classes', c, { sectionId: sec.id, name: `${label} class` }),
    201,
  );
  const subjects = [];
  for (const n of ['Maths', 'English'])
    subjects.push(
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/subjects', c, { name: `${label} ${n} ${uniq()}` }),
        201,
      ),
    );
  const kids = [await h.student(c), await h.student(c)];
  await h.ok(
    h.call('POST', `/academics/classes/${klass.id}/students`, c, {
      studentUserIds: kids.map((k) => k.userId),
    }),
  );
  const ex = await h.ok<{ id: string }>(
    h.call('POST', '/results/exams', c, {
      name: `${label} midterm`,
      type: 'midterm',
      sessionId: year.id,
      classId: klass.id,
      papers: subjects.map((x) => ({ subjectId: x.id, maxMarks: 100, passMarks: 33 })),
    }),
    201,
  );
  if (publish) {
    for (const x of subjects)
      await h.ok(
        h.call('PUT', `/results/exams/${ex.id}/marks`, c, {
          subjectId: x.id,
          marks: [
            { studentUserId: kids[0]?.userId, marks: 70 },
            { studentUserId: kids[1]?.userId, marks: null, absent: true },
          ],
        }),
      );
    for (const step of ['submit', 'approve', 'publish'])
      await h.ok(h.call('POST', `/results/exams/${ex.id}/${step}`, c, {}), 204);
  }
  return { examId: ex.id, studentIds: kids.map((k) => k.userId) };
}

describe('api key scopes', () => {
  it('a key made before scopes keeps the six old lists and not exams', async () => {
    const { key, id } = await h.ok<{ key: string; id: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'Old ERP', scopes: ['students'] }),
      201,
    );
    // Simulate a pre-migration key: what 0054 gives existing rows.
    // api_keys forces row-level security: write it inside the school's tenant.
    await h.db.withTenant({ tenantId: h.A.institutionId, campus: ALL_CAMPUSES }, (tx) =>
      tx.execute(
        sql`update api_keys set scopes = '{students,staff,classes,attendance,fee_vouchers,payments}' where id = ${id}`,
      ),
    );
    for (const p of [
      '/students',
      '/staff',
      '/classes',
      '/attendance?date=2026-12-01',
      '/fee-vouchers',
      '/payments',
    ])
      expect((await get(p, key)).statusCode, p).toBe(200);
    expect((await get('/exams', key)).statusCode).toBe(403);
  }, 60_000);
  it('reads only the lists a key was given', async () => {
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/integrations/keys', h.adminA, {
        label: 'Fees only',
        scopes: ['fee_vouchers', 'payments'],
      }),
      201,
    );
    expect((await get('/fee-vouchers', key)).statusCode).toBe(200);
    expect((await get('/payments', key)).statusCode).toBe(200);
    const no = await get('/students', key);
    expect(no.statusCode).toBe(403);
    expect(no.json()).toMatchObject({ code: 'AUTHZ_PERMISSION_DENIED' });
    const list = await h.ok<{ label: string; scopes: string[] }[]>(
      h.call('GET', '/integrations/keys', h.adminA),
    );
    expect(list.find((k) => k.label === 'Fees only')?.scopes).toEqual(['fee_vouchers', 'payments']);
  }, 60_000);

  it('refuses empty, unknown and repeated scopes', async () => {
    for (const scopes of [[], ['grades'], ['students', 'students'], undefined])
      expect(
        (await h.call('POST', '/integrations/keys', h.adminA, { label: 'x', scopes })).statusCode,
        JSON.stringify(scopes),
      ).toBe(400);
  }, 60_000);

  it('counts calls per endpoint and day, exactly, and never refused ones', async () => {
    const { key, id } = await h.ok<{ key: string; id: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'Counter', scopes: ['classes'] }),
      201,
    );
    await Promise.all(Array.from({ length: 12 }, () => get('/classes', key)));
    expect((await get('/students', key)).statusCode).toBe(403); // no scope: not counted
    const usage = await h.ok<{ endpoint: string; calls: number }[]>(
      h.call('GET', `/integrations/keys/${id}/usage`, h.adminA),
    );
    expect(usage).toEqual([expect.objectContaining({ endpoint: 'classes', calls: 12 })]);
    // another school's admin cannot read it
    expect((await h.call('GET', `/integrations/keys/${id}/usage`, h.adminB)).statusCode).toBe(404);
  }, 60_000);
  it('reads published exams and their marks only', async () => {
    const { examId, studentIds } = await exam(h.adminA, 'Pub', true);
    const { examId: draftId } = await exam(h.adminA, 'Draft', false);
    const { examId: otherSchoolExamId } = await exam(h.adminB, 'Other', true);
    const { key } = await h.ok<{ key: string }>(
      h.call('POST', '/integrations/keys', h.adminA, { label: 'Results', scopes: ['exams'] }),
      201,
    );
    const exams = (await get('/exams?limit=200', key)).json() as { data: { id: string }[] };
    expect(exams.data.map((e) => e.id)).toContain(examId);
    expect(exams.data.map((e) => e.id)).not.toContain(draftId);
    expect(exams.data.map((e) => e.id)).not.toContain(otherSchoolExamId);

    const p1 = (await get(`/exam-results?examId=${examId}&limit=1`, key)).json() as {
      data: {
        studentId: string;
        total: number;
        subjects: { marks: number | null; absent: boolean }[];
      }[];
      next: string | null;
    };
    expect(p1.data).toHaveLength(1);
    expect(p1.data[0]?.subjects).toHaveLength(2);
    const p2 = (
      await get(`/exam-results?examId=${examId}&limit=200&after=${p1.next}`, key)
    ).json() as {
      data: { studentId: string }[];
    };
    const seen = [p1.data[0]?.studentId, ...p2.data.map((r) => r.studentId)];
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.sort()).toEqual([...studentIds].sort());
    expect(JSON.stringify(p1)).not.toMatch(/remark|comment/i);

    for (const bad of [draftId, otherSchoolExamId])
      expect((await get(`/exam-results?examId=${bad}`, key)).statusCode).toBe(404);
    expect((await get('/exam-results?examId=nope', key)).statusCode).toBe(400);
    expect((await get('/exam-results', key)).statusCode).toBe(400);
  }, 120_000);
});
