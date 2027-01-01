import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  INSTITUTE_ADMIN,
  ROLE_TEMPLATES,
  TEACHER_PERMISSIONS,
} from '../src/platform/authz/permissions.js';
import { addMember, PASSWORD, seedTenant } from './fixtures.js';
import { harness, uniq } from './harness.js';
import {
  asPlatform,
  attend,
  buildInstitute,
  type Inst,
  ownerIn,
  voucher,
} from './head-office-world.js';

// Stage 10 (head office): organization aggregates, comparison, shared library, defaults and franchise
// billing. The fixture is worked by hand (see the comments); every number below is arithmetic on it.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let I1: Inst;
let I2: Inst;
let orgA: string;
const code = (r: { json: () => unknown }) => (r.json() as { code?: string }).code;

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  orgA = (
    await asPlatform(h, (tx) =>
      tx.execute<{ o: string }>(
        sql`select organization_id as o from institutions where id = ${h.A.institutionId}`,
      ),
    )
  ).rows[0]?.o as string;
  I1 = await buildInstitute(h, h.A.institutionId, h.adminA, 3);
  const second = (
    await h.ok<{ institutionId: string }>(
      h.call('POST', '/org/institutes', h.adminA, {
        name: 'Second College',
        code: `sc-${uniq()}`,
        type: 'college',
      }),
      201,
    )
  ).institutionId;
  await asPlatform(h, (tx) =>
    tx.execute(sql`update roles set requires_mfa = false where institution_id = ${second}`),
  );
  I2 = await buildInstitute(h, second, await ownerIn(h, second), 2);

  // Attendance, I1 (3 students, 3 days): present 5, late 1, absent 2, leave 1 -> (5+1)/(5+1+2) = 75.00%.
  await attend(h, I1, [
    [0, '2026-12-01', 'present'],
    [1, '2026-12-01', 'present'],
    [2, '2026-12-01', 'late'],
    [0, '2026-12-02', 'present'],
    [1, '2026-12-02', 'absent'],
    [2, '2026-12-02', 'present'],
    [0, '2026-12-03', 'present'],
    [1, '2026-12-03', 'leave'],
    [2, '2026-12-03', 'absent'],
  ]);
  // I2 (2 students, 1 day): present 1, absent 1 -> 50.00%.
  await attend(h, I2, [
    [0, '2026-12-01', 'present'],
    [1, '2026-12-01', 'absent'],
  ]);
  // Fees, I1: v1 10000 paid 4000; v2 5000 with -500 discount paid 4500; v3 8000 due in November, unpaid.
  await voucher(h, I1, 0, 10000, '2026-12-10', [[4000, '2026-12-05']]);
  await voucher(h, I1, 1, 5000, '2026-12-12', [[4500, '2026-12-10']], -500);
  await voucher(h, I1, 2, 8000, '2026-11-15');
  // I2: one voucher 20000 paid in full.
  await voucher(h, I2, 0, 20000, '2026-12-20', [[20000, '2026-12-21']]);
  // Results, I1: one published exam, two entries (80 and 30 of 100, pass 40) and one absent.
  await asPlatform(h, async (tx) => {
    const subj = (
      await tx.execute<{ id: string }>(
        sql`insert into subjects (institution_id, campus_id, name) values (${I1.id}, ${I1.campusId}, 'Maths') returning id`,
      )
    ).rows[0]?.id;
    const exam = (
      await tx.execute<{
        id: string;
      }>(sql`insert into exams (institution_id, campus_id, name, type, session_id, class_id, status, created_by, published_at)
        values (${I1.id}, ${I1.campusId}, 'Midterm', 'midterm', ${I1.sessionId}, ${I1.classId}, 'published', ${I1.students[0]}, '2026-12-05T10:00:00Z') returning id`)
    ).rows[0]?.id;
    await tx.execute(
      sql`insert into exam_papers (institution_id, campus_id, exam_id, subject_id, max_marks, pass_marks) values (${I1.id}, ${I1.campusId}, ${exam}, ${subj}, 100, 40)`,
    );
    for (const [s, marks, absent] of [
      [0, 80, false],
      [1, 30, false],
      [2, null, true],
    ] as const)
      await tx.execute(sql`insert into exam_marks (institution_id, campus_id, exam_id, subject_id, student_user_id, marks, absent, entered_by)
        values (${I1.id}, ${I1.campusId}, ${exam}, ${subj}, ${I1.students[s]}, ${marks}, ${absent}, ${I1.students[0]})`);
  });
}, 300_000);
afterAll(async () => {
  await h.close();
});

const dash = (cookie: string) => h.call('GET', '/org/dashboard', cookie);
const q = '?from=2026-12-01&to=2026-12-31';

describe('organization reports: aggregates only, per institute and campus', () => {
  it('enrolment, attendance, fees, staff and results match the hand-worked fixture', async () => {
    const rep = async (k: string) =>
      (
        await h.ok<{ rows: (string | number | null)[][]; totals: (string | number | null)[] }>(
          h.call('GET', `/reports/${k}${q}`, h.adminA),
        )
      ).rows;
    const enrol = await rep('org-enrollment');
    expect(enrol.map((r) => r.slice(0, 3))).toEqual(
      expect.arrayContaining([
        [expect.any(String), 'Main campus', 3],
        [expect.any(String), 'Main campus', 2],
      ]),
    );
    const att = await rep('org-attendance');
    const row = (rows: typeof att, n: number) => rows.find((r) => r[2] === n);
    // I1: 3 days marked; 5 present 1 late 2 absent 1 leave; 7500 bps.
    expect(att.find((r) => r[3] === 5)).toEqual([
      expect.any(String),
      'Main campus',
      3,
      5,
      1,
      2,
      1,
      7500,
    ]);
    expect(att.find((r) => r[3] === 1)).toEqual([
      expect.any(String),
      'Main campus',
      1,
      1,
      0,
      1,
      0,
      5000,
    ]);
    void row;
    const fees = await rep('org-fees');
    // I1: 2 vouchers due in December, billed 10000 + 4500; collected 4000 + 4500; outstanding 6000 + 8000 (the November one too); 2 owing.
    expect(fees.find((r) => r[2] === 2)).toEqual([
      expect.any(String),
      'Main campus',
      2,
      14500,
      8500,
      14000,
      14000,
      2,
      3778,
    ]);
    expect(fees.find((r) => r[2] === 1)).toEqual([
      expect.any(String),
      'Main campus',
      1,
      20000,
      20000,
      0,
      0,
      0,
      10000,
    ]);
    const res = await rep('org-results');
    // 2 entries (absent left out): 110 of 200 = 55.00%, 1 of 2 passed = 50.00%.
    expect(res.find((r) => r[2] === 1)).toEqual([
      expect.any(String),
      'Main campus',
      1,
      2,
      5500,
      5000,
    ]);
  });

  it('the dashboard totals the whole organization; the comparison picks metrics per campus', async () => {
    const d = await h.ok<{
      total: { students: number; collectedMinor: number; billedMinor: number };
      institutes: { students: number }[];
      campuses: number;
    }>(dash(h.adminA));
    expect(d.total.students).toBe(5);
    expect(d.institutes.map((i) => i.students).sort()).toEqual([2, 3]);
    expect(d.campuses).toBe(2);
    const c = await h.ok<{
      metrics: { key: string }[];
      campuses: { institution: string; values: Record<string, number | null> }[];
    }>(
      h.call(
        'GET',
        `/org/comparison${q}&metrics=student_attendance,fees_collected,average_result`,
        h.adminA,
      ),
    );
    expect(c.metrics.map((m) => m.key)).toEqual([
      'student_attendance',
      'fees_collected',
      'average_result',
    ]);
    const by = c.campuses.map((x) => x.values);
    expect(by).toEqual(
      expect.arrayContaining([
        { student_attendance: 7500, fees_collected: 8500, average_result: 5500 },
        { student_attendance: 5000, fees_collected: 20000, average_result: null },
      ]),
    );
    expect((await h.call('GET', `/org/comparison${q}&metrics=nonsense`, h.adminA)).statusCode).toBe(
      400,
    );
    expect(
      (await h.call('GET', '/org/comparison?from=2026-12-31&to=2026-12-01', h.adminA)).statusCode,
    ).toBe(400);
  });

  it('staff are counted without the Super Admin', async () => {
    const t = await h.teacher(h.adminA);
    await asPlatform(h, (tx) =>
      tx.execute(sql`insert into staff_attendance (institution_id, campus_id, user_id, on_date, status, minutes_late, recorded_by) values
      (${I1.id}, ${I1.campusId}, ${t.userId}, '2026-12-01', 'present', 0, ${t.userId}), (${I1.id}, ${I1.campusId}, ${t.userId}, '2026-12-02', 'late', 10, ${t.userId}), (${I1.id}, ${I1.campusId}, ${t.userId}, '2026-12-03', 'absent', 0, ${t.userId})`),
    );
    const rows = (
      await h.ok<{ rows: (string | number | null)[][] }>(
        h.call('GET', `/reports/org-staff${q}`, h.adminA),
      )
    ).rows;
    const mine = rows.filter((r) => r[0] !== 'Second College' && r[0] !== 'Organization');
    expect(mine.reduce((s, r) => s + (r[2] as number), 0)).toBe(1); // the teacher; the owner is a Super Admin
    expect(mine.reduce((s, r) => s + (r[6] as number), 0)).toBe(1); // present
    expect(rows.at(-1)?.[0] ?? '').not.toBe('');
  });

  it('another organization sees only its own numbers, and cannot ask for ours', async () => {
    const b = await h.ok<{ total: { students: number }; institutes: unknown[] }>(dash(h.adminB));
    expect(b.total.students).toBe(0);
    expect(b.institutes).toHaveLength(1);
    // The database function itself refuses another organization's id, whatever the API does.
    const ask = (userId: string, tenant: string, org: string) =>
      h.db.withTenant({ tenantId: tenant, actorUserId: userId, campus: { orgLevel: true } }, (tx) =>
        tx.execute(
          sql`select * from org_fee_summary(${org}, '2026-12-01'::date, '2026-12-31'::date)`,
        ),
      );
    await expect(ask(h.B.ownerUserId, h.B.institutionId, orgA)).rejects.toMatchObject({
      cause: { code: 'EDU03' },
    });
    await expect(ask(h.A.ownerUserId, h.B.institutionId, orgA)).rejects.toMatchObject({
      cause: { code: 'EDU03' },
    });
    await expect(ask(h.A.ownerUserId, h.A.institutionId, orgA)).resolves.toBeTruthy();
    // No user at all: refused.
    await expect(
      h.db.withTenant({ tenantId: h.A.institutionId, campus: { orgLevel: true } }, (tx) =>
        tx.execute(sql`select * from org_enrollment_summary(${orgA})`),
      ),
    ).rejects.toMatchObject({ cause: { code: 'EDU03' } });
  });

  it('holding org:reports is not enough: it must be a Super Admin, on the Enterprise plan', async () => {
    const m = await addMember(h.db, h.A, 'faux', ['org:reports']);
    const cookie = (await h.login({ email: m.email, password: PASSWORD })).cookie;
    const r = await dash(cookie);
    expect(r.statusCode).toBe(403);
    expect(code(r)).toBe('ORG_SUPER_ADMIN_ONLY');
    const t = await h.teacher(h.adminA);
    expect((await dash(t.cookie)).statusCode).toBe(403);
    const basic = await seedTenant(h.db, 'basic', { plan: 'basic' });
    const owner = (await h.login({ email: basic.ownerEmail, password: PASSWORD })).cookie;
    const p = await dash(owner);
    expect(p.statusCode).toBe(403);
    expect(code(p)).toBe('PLAN_FEATURE_NOT_INCLUDED');
  });

  it('the permission is only on Owners, never on administrator roles', async () => {
    for (const t of ROLE_TEMPLATES) expect(t.permissions, t.key).not.toContain('org:reports');
    expect(INSTITUTE_ADMIN.permissions).not.toContain('org:reports');
    expect(TEACHER_PERMISSIONS).not.toContain('org:reports');
    const owners = await asPlatform(h, (tx) =>
      tx.execute<{ n: number }>(
        sql`select count(*)::int as n from role_permissions rp join roles r on r.id = rp.role_id where rp.permission_key = 'org:reports' and r.key = 'owner'`,
      ),
    );
    expect(owners.rows[0]?.n).toBeGreaterThanOrEqual(2);
  });
});

describe('shared library: copies, so tenancy stays strict', () => {
  let policy: string;
  let letter: string;
  let course: string;
  it('shares a policy and copies it into an institute once', async () => {
    policy = (
      await h.ok<{ id: string }>(
        h.call('POST', '/org/library', h.adminA, {
          kind: 'policy',
          title: 'Code of conduct',
          body: 'Be kind.',
        }),
        201,
      )
    ).id;
    const c = await h.ok<{ copied: boolean }>(
      h.call('POST', `/org/library/${policy}/copy`, h.adminA, { institutionId: I2.id }),
      200,
    );
    expect(c.copied).toBe(true);
    const again = await h.ok<{ copied: boolean; alreadyCopied: boolean }>(
      h.call('POST', `/org/library/${policy}/copy`, h.adminA, { institutionId: I2.id }),
      200,
    );
    expect(again).toMatchObject({ copied: false, alreadyCopied: true });
    const { policies: seen } = await h.ok<{ policies: { title: string }[] }>(
      h.call('GET', '/policies', I2.cookie),
    );
    expect(seen.map((p) => p.title)).toEqual(['Code of conduct']);
    expect(
      (await h.ok<{ policies: unknown[] }>(h.call('GET', '/policies', I1.cookie))).policies,
    ).toHaveLength(0);
    const rows = await asPlatform(h, (tx) =>
      tx.execute<{ n: number }>(sql`select count(*)::int as n from institute_policies`),
    );
    expect(rows.rows[0]?.n).toBe(1);
  });

  it('a letter template is checked against the institute it lands in', async () => {
    letter = (
      await h.ok<{ id: string }>(
        h.call('POST', '/org/library', h.adminA, {
          kind: 'letter_template',
          title: 'Welcome note',
          audience: 'student',
          body: 'Dear {{name}}, welcome to {{school}}. {{custom.house}}',
        }),
        201,
      )
    ).id;
    const bad = await h.call('POST', `/org/library/${letter}/copy`, h.adminA, {
      institutionId: I2.id,
    });
    expect(bad.statusCode).toBe(400);
    expect(code(bad)).toBe('LETTER_TEMPLATE_INVALID');
    const ok = (
      await h.ok<{ id: string }>(
        h.call('POST', '/org/library', h.adminA, {
          kind: 'letter_template',
          title: 'Plain note',
          audience: 'staff',
          body: 'Dear {{name}}.',
        }),
        201,
      )
    ).id;
    expect(
      (await h.call('POST', `/org/library/${ok}/copy`, h.adminA, { institutionId: I2.id }))
        .statusCode,
    ).toBe(200);
    const list = await h.ok<{ key: string; title: string }[]>(
      h.call('GET', '/letters/templates', I2.cookie),
    );
    expect(list.some((t) => t.title === 'Plain note')).toBe(true);
    expect(
      (
        await h.ok<{ key: string; title: string }[]>(h.call('GET', '/letters/templates', I1.cookie))
      ).some((t) => t.title === 'Plain note'),
    ).toBe(false);
  });

  it('a course is shared as text and links; pictures and quizzes stay behind', async () => {
    const ids = await asPlatform(h, async (tx) => {
      const c = (
        await tx.execute<{ id: string }>(
          sql`insert into courses (institution_id, campus_id, name) values (${I1.id}, ${I1.campusId}, 'Science') returning id`,
        )
      ).rows[0]?.id;
      const ch = (
        await tx.execute<{ id: string }>(
          sql`insert into content_nodes (institution_id, campus_id, course_id, kind, title, position, status) values (${I1.id}, ${I1.campusId}, ${c}, 'chapter', 'Plants', 0, 'published') returning id`,
        )
      ).rows[0]?.id;
      const l = (
        await tx.execute<{ id: string }>(
          sql`insert into content_nodes (institution_id, campus_id, course_id, parent_id, kind, title, position, status) values (${I1.id}, ${I1.campusId}, ${c}, ${ch}, 'lesson', 'Roots', 0, 'published') returning id`,
        )
      ).rows[0]?.id;
      await tx.execute(
        sql`insert into lesson_blocks (institution_id, campus_id, node_id, position, kind, body) values (${I1.id}, ${I1.campusId}, ${l}, 0, 'text', 'Roots drink water.'), (${I1.id}, ${I1.campusId}, ${l}, 1, 'link', 'https://example.test/roots')`,
      );
      return c as string;
    });
    course = (
      await h.ok<{ id: string }>(
        h.call('POST', '/org/library', h.adminA, {
          kind: 'course',
          institutionId: I1.id,
          courseId: ids,
        }),
        201,
      )
    ).id;
    const item = await h.ok<{ payload: { nodes: unknown[]; skipped: number } }>(
      h.call('GET', `/org/library/${course}`, h.adminA),
    );
    expect(item.payload.nodes).toHaveLength(2);
    expect(item.payload.skipped).toBe(0);
    const r = await h.ok<{ localRef: string }>(
      h.call('POST', `/org/library/${course}/copy`, h.adminA, { institutionId: I2.id }),
    );
    const copied = await asPlatform(h, (tx) =>
      tx.execute<{ institution_id: string; n: number; b: number }>(
        sql`select c.institution_id, (select count(*)::int from content_nodes where course_id = c.id) as n, (select count(*)::int from lesson_blocks b join content_nodes n on n.id = b.node_id where n.course_id = c.id) as b from courses c where c.id = ${r.localRef}`,
      ),
    );
    expect(copied.rows[0]).toMatchObject({ institution_id: I2.id, n: 2, b: 2 });
    // Another organization's course id is not found, whatever institute is named.
    const foreign = await h.call('POST', '/org/library', h.adminA, {
      kind: 'course',
      institutionId: h.B.institutionId,
      courseId: ids,
    });
    expect(foreign.statusCode).toBe(404);
  });

  it('message templates wait for the communication hub; copying into a foreign institute is not found', async () => {
    const m = (
      await h.ok<{ id: string }>(
        h.call('POST', '/org/library', h.adminA, {
          kind: 'message_template',
          title: 'Fee reminder',
          channel: 'in_app',
          body: 'Dear {name}',
        }),
        201,
      )
    ).id;
    const r = await h.call('POST', `/org/library/${m}/copy`, h.adminA, { institutionId: I2.id });
    expect(code(r)).toBe('ORG_SHARED_KIND_UNAVAILABLE');
    expect(
      (
        await h.call('POST', `/org/library/${policy}/copy`, h.adminA, {
          institutionId: h.B.institutionId,
        })
      ).statusCode,
    ).toBe(404);
  });

  it('another organization cannot read or archive our items; a teacher cannot add any', async () => {
    expect((await h.call('GET', `/org/library/${policy}`, h.adminB)).statusCode).toBe(404);
    expect((await h.call('DELETE', `/org/library/${policy}`, h.adminB)).statusCode).toBe(404);
    expect(await h.ok<{ items: unknown[] }>(h.call('GET', '/org/library', h.adminB))).toMatchObject(
      { items: [] },
    );
    const t = await h.teacher(h.adminA);
    expect(
      (await h.call('POST', '/org/library', t.cookie, { kind: 'policy', title: 'x y', body: 'z' }))
        .statusCode,
    ).toBe(403);
    // The row-level policy says the same without the API: a non-Super-Admin cannot even see the rows.
    const seen = await h.db.withTenant(
      { tenantId: h.A.institutionId, actorUserId: t.userId, campus: { orgLevel: true } },
      (tx) => tx.execute(sql`select * from org_shared_items`),
    );
    expect(seen.rows).toHaveLength(0);
  });

  it('archiving hides an item', async () => {
    await h.ok(h.call('DELETE', `/org/library/${letter}`, h.adminA), 204);
    const l = await h.ok<{ items: { id: string }[] }>(h.call('GET', '/org/library', h.adminA));
    expect(l.items.some((i) => i.id === letter)).toBe(false);
  });
});

describe('defaults pushed to institutes', () => {
  it('saves, validates and pushes only the chosen keys', async () => {
    expect((await h.call('PUT', '/org/settings', h.adminA, { passingPercent: 0 })).statusCode).toBe(
      400,
    );
    expect(
      (await h.call('PUT', '/org/settings', h.adminA, { workingDays: [1, 1] })).statusCode,
    ).toBe(400);
    expect((await h.call('PUT', '/org/settings', h.adminA, { brandColor: 'red' })).statusCode).toBe(
      400,
    );
    expect((await h.call('PUT', '/org/settings', h.adminA, { surprise: 1 })).statusCode).toBe(400);
    await h.ok(
      h.call('PUT', '/org/settings', h.adminA, {
        passingPercent: 45,
        workingDays: [1, 2, 3, 4, 5],
        brandColor: '#112233',
      }),
      204,
    );
    const before = await asPlatform(h, (tx) =>
      tx.execute<{ passing_percent: number }>(
        sql`select passing_percent from institution_settings where institution_id = ${I2.id}`,
      ),
    );
    expect(before.rows[0]?.passing_percent ?? 40).toBe(40);
    expect(
      (
        await h.call('POST', '/org/settings/push', h.adminA, {
          institutionIds: [I2.id],
          keys: ['libraryFinePerDayMinor'],
        })
      ).statusCode,
    ).toBe(400);
    const pushed = await h.ok<{ pushed: number }>(
      h.call('POST', '/org/settings/push', h.adminA, {
        institutionIds: [I2.id],
        keys: ['passingPercent', 'workingDays'],
      }),
    );
    expect(pushed.pushed).toBe(1);
    const after = await asPlatform(h, (tx) =>
      tx.execute<{ passing_percent: number; working_days: number[]; brand_color: string | null }>(
        sql`select passing_percent, working_days, brand_color from institution_settings where institution_id = ${I2.id}`,
      ),
    );
    expect(after.rows[0]).toMatchObject({
      passing_percent: 45,
      working_days: [1, 2, 3, 4, 5],
      brand_color: null,
    });
    const other = await asPlatform(h, (tx) =>
      tx.execute<{ passing_percent: number }>(
        sql`select passing_percent from institution_settings where institution_id = ${h.B.institutionId}`,
      ),
    );
    expect(other.rows[0]?.passing_percent ?? 40).toBe(40);
    expect(
      (
        await h.call('POST', '/org/settings/push', h.adminA, {
          institutionIds: [h.B.institutionId],
          keys: ['passingPercent'],
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await h.call('PUT', '/org/settings', h.adminB, { passingPercent: 99 })).statusCode,
    ).toBe(204);
    const still = await h.ok<{ defaults: { passingPercent: number } }>(
      h.call('GET', '/org/settings', h.adminA),
    );
    expect(still.defaults.passingPercent).toBe(45);
  });
});
