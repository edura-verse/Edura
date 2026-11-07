import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApp, createApp } from '../src/app.js';
import { users } from '../src/modules/identity/infrastructure/schema.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { ALL_CAMPUSES, Db } from '../src/platform/db/db.js';
import { newDb, PASSWORD, seedTenant, type Tenant, testEnv } from './fixtures.js';

let app: NestFastifyApplication;
let db: Db;
let A: Tenant;
let B: Tenant;
let admin: string;
let adminB: string;
const ORIGIN = { origin: 'http://localhost:3000' };
const json = { ...ORIGIN, 'content-type': 'application/json' };
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
let n = 0;
const uniq = () => `${Date.now().toString(36)}${n++}`;

const call = (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  cookie: string,
  payload?: unknown,
) =>
  app.inject({
    method,
    url,
    headers: { cookie, ...(payload === undefined ? ORIGIN : json) },
    payload: payload as object,
  });
const login = async (payload: Record<string, unknown>) => {
  const res = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: json, payload });
  const c = res.cookies.find((x) => x.name === 'edura_session');
  return { res, cookie: c ? `edura_session=${c.value}` : '' };
};
/** Sign in with a temporary password and set a real one, as every new account must. */
async function signIn(payload: Record<string, unknown>, temp: string): Promise<string> {
  const first = await login({ ...payload, password: temp });
  expect(first.res.statusCode, 'temporary sign-in').toBe(200);
  const changed = await app.inject({
    method: 'POST',
    url: '/v1/auth/change-password',
    headers: { cookie: first.cookie, ...json },
    payload: { currentPassword: temp, newPassword: 'a brand new password' },
  });
  const c = changed.cookies.find((x) => x.name === 'edura_session');
  return `edura_session=${c?.value}`;
}
const setStatus = (membershipId: string, status: 'active' | 'pending_payment') =>
  db.withPlatform({ actor: 'test', action: 'test.status', reason: 'fixture' }, (tx) =>
    tx.update(memberships).set({ status }).where(eq(memberships.id, membershipId)),
  );

interface Kid {
  userId: string;
  username: string;
  tempPassword: string;
  guardianEmail: string;
  guardianTemp: string | null;
}
/** Adds a student (+ guardian) and, unless `pending`, activates both like an approved quote would. */
async function student(
  cookie: string,
  tenant: Tenant,
  opts: { pending?: boolean; guardianEmail?: string } = {},
) {
  const username = `kid.${uniq()}`;
  const guardianEmail = opts.guardianEmail ?? `g-${uniq()}@example.test`;
  const res = await call('POST', '/v1/people/students', cookie, {
    name: `Kid ${username}`,
    username,
    guardian: { name: 'Parent Name', email: guardianEmail, phone: '0300 1234567' },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json();
  const rows = (await call('GET', '/v1/people/students', cookie)).json() as {
    userId: string;
    username: string;
    membershipId: string;
  }[];
  const row = rows.find((r) => r.username === username);
  if (!row) throw new Error('student row');
  if (!opts.pending) {
    await setStatus(row.membershipId, 'active');
    const [g] = await db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx
        .select({ id: memberships.id })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(users.email, guardianEmail)),
    );
    if (g) await setStatus(g.id, 'active');
  }
  void tenant;
  return {
    userId: row.userId,
    username,
    tempPassword: body.tempPassword,
    guardianEmail,
    guardianTemp: body.guardian.tempPassword,
  } as Kid;
}
async function teacher(cookie: string) {
  const email = `t-${uniq()}@example.test`;
  const res = (
    await call('POST', '/v1/people/teachers', cookie, { name: 'Teach Er', email })
  ).json();
  const staff = (await call('GET', '/v1/people/staff', cookie)).json() as {
    email: string;
    userId: string;
  }[];
  const userId = staff.find((s) => s.email === email)?.userId as string;
  return { userId, cookie: await signIn({ email }, res.tempPassword) };
}
const course = async (cookie: string, body: Record<string, unknown>) =>
  (await call('POST', '/v1/courses', cookie, { name: `Course ${uniq()}`, ...body })).json()
    .id as string;

beforeAll(async () => {
  app = await createApp(testEnv());
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  db = newDb();
  A = await seedTenant(db, 'alpha');
  B = await seedTenant(db, 'beta');
  admin = (await login({ email: A.ownerEmail, password: PASSWORD })).cookie;
  adminB = (await login({ email: B.ownerEmail, password: PASSWORD })).cookie;
});
afterAll(async () => {
  await db.close();
  await closeApp(app);
});

describe('courses', () => {
  it('admin manages; a teacher sees only their own course; others get not found', async () => {
    const t1 = await teacher(admin);
    const t2 = await teacher(admin);
    const mine = await course(admin, { teacherUserId: t1.userId });
    const theirs = await course(admin, { teacherUserId: t2.userId });

    const list = (await call('GET', '/v1/courses', t1.cookie)).json() as { id: string }[];
    expect(list.map((c) => c.id)).toEqual([mine]);
    expect((await call('GET', `/v1/courses/${mine}`, t1.cookie)).statusCode).toBe(200);
    expect((await call('GET', `/v1/courses/${theirs}`, t1.cookie)).statusCode).toBe(404);
    // Teachers cannot create or change courses.
    expect((await call('POST', '/v1/courses', t1.cookie, { name: 'Nope' })).json().code).toBe(
      'AUTHZ_PERMISSION_DENIED',
    );
    expect(
      (await call('POST', `/v1/courses/${mine}/students`, t1.cookie, { studentUserIds: [] }))
        .statusCode,
    ).toBe(403);
    // Admin sees all.
    const all = (await call('GET', '/v1/courses', admin)).json() as { id: string }[];
    expect(all.map((c) => c.id)).toEqual(expect.arrayContaining([mine, theirs]));
  });

  it('only active students can join, and only real teachers can teach', async () => {
    const kid = await student(admin, A);
    const pending = await student(admin, A, { pending: true });
    const c = await course(admin, {});
    const bad = await call('POST', `/v1/courses/${c}/students`, admin, {
      studentUserIds: [pending.userId],
    });
    expect(bad.statusCode).toBe(409);
    expect(bad.json().code).toBe('STUDENT_NOT_ACTIVE');
    const ok = await call('POST', `/v1/courses/${c}/students`, admin, {
      studentUserIds: [kid.userId, kid.userId],
    });
    expect(ok.json().added).toBe(1);

    const avail = (await call('GET', `/v1/courses/${c}/available-students`, admin)).json() as {
      userId: string;
    }[];
    expect(avail.some((s) => s.userId === kid.userId)).toBe(false); // already in
    expect(avail.some((s) => s.userId === pending.userId)).toBe(false); // not active

    const notTeacher = await call('POST', '/v1/courses', admin, {
      name: 'X Y',
      teacherUserId: kid.userId,
    });
    expect(notTeacher.json().code).toBe('COURSE_TEACHER_INVALID');
  });

  it('keeps institutions apart', async () => {
    const c = await course(admin, {});
    expect((await call('GET', `/v1/courses/${c}`, adminB)).statusCode).toBe(404);
    expect(
      ((await call('GET', '/v1/courses', adminB)).json() as { id: string }[]).some(
        (x) => x.id === c,
      ),
    ).toBe(false);
  });
});

describe('attendance', () => {
  it('teachers mark their own classes; marks can be corrected; summaries add up', async () => {
    const t = await teacher(admin);
    const other = await teacher(admin);
    const k1 = await student(admin, A);
    const k2 = await student(admin, A);
    const c = await course(admin, { teacherUserId: t.userId });
    await call('POST', `/v1/courses/${c}/students`, admin, {
      studentUserIds: [k1.userId, k2.userId],
    });

    const sheet = (
      await call('GET', `/v1/attendance/sheet?courseId=${c}&date=${today}`, t.cookie)
    ).json();
    expect(sheet.students).toHaveLength(2);
    expect(sheet.students.every((s: { status: unknown }) => s.status === null)).toBe(true);

    const mark = (cookie: string, date: string, marks: unknown) =>
      call('PUT', '/v1/attendance', cookie, { courseId: c, date, marks });
    expect(
      (
        await mark(t.cookie, '2026-01-05', [
          { studentUserId: k1.userId, status: 'absent' },
          { studentUserId: k2.userId, status: 'present' },
        ])
      ).statusCode,
    ).toBe(200);
    // Correcting a mark replaces it (no duplicate row).
    await mark(t.cookie, '2026-01-05', [{ studentUserId: k1.userId, status: 'late' }]);
    await mark(t.cookie, '2026-01-06', [
      { studentUserId: k1.userId, status: 'present' },
      { studentUserId: k2.userId, status: 'leave' },
    ]);

    const sum = (await call('GET', `/v1/attendance/summary?courseId=${c}`, t.cookie)).json();
    const s1 = sum.students.find((s: { studentUserId: string }) => s.studentUserId === k1.userId);
    expect(s1).toMatchObject({ present: 1, late: 1, absent: 0, total: 2, percent: 100 });
    const s2 = sum.students.find((s: { studentUserId: string }) => s.studentUserId === k2.userId);
    expect(s2).toMatchObject({ present: 1, leave: 1, total: 2, percent: 50 });

    // Rules: no future dates, no students from outside the course, no other teacher's class.
    expect((await mark(t.cookie, '2999-01-01', [])).json().code).toBe('ATTENDANCE_DATE_IN_FUTURE');
    const outsider = await student(admin, A);
    expect(
      (
        await mark(t.cookie, '2026-01-07', [{ studentUserId: outsider.userId, status: 'present' }])
      ).json().code,
    ).toBe('VALIDATION_FAILED');
    expect((await mark(other.cookie, '2026-01-07', [])).statusCode).toBe(404);
    expect(
      (await call('GET', `/v1/attendance/sheet?courseId=${c}&date=${today}`, other.cookie))
        .statusCode,
    ).toBe(404);
    expect(
      (await call('GET', `/v1/attendance/sheet?courseId=${c}&date=nonsense`, t.cookie)).json().code,
    ).toBe('VALIDATION_FAILED');
  });

  it('students see only themselves; a guardian sees their children; strangers see nothing', async () => {
    const guardianEmail = `g-${uniq()}@example.test`;
    const k1 = await student(admin, A, { guardianEmail });
    const k2 = await student(admin, A, { guardianEmail }); // sibling, same guardian
    const stranger = await student(admin, A);
    const c = await course(admin, {});
    await call('POST', `/v1/courses/${c}/students`, admin, {
      studentUserIds: [k1.userId, k2.userId, stranger.userId],
    });
    await call('PUT', '/v1/attendance', admin, {
      courseId: c,
      date: '2026-01-05',
      marks: [k1.userId, k2.userId, stranger.userId].map((studentUserId) => ({
        studentUserId,
        status: 'present',
      })),
    });

    const kid = await signIn({ school: A.slug, username: k1.username }, k1.tempPassword);
    const own = (await call('GET', '/v1/me/attendance', kid)).json() as { studentUserId: string }[];
    expect(own.map((r) => r.studentUserId)).toEqual([k1.userId]);

    const parent = await signIn({ email: guardianEmail }, k1.guardianTemp as string);
    const kids = (await call('GET', '/v1/me/attendance', parent)).json() as {
      studentUserId: string;
    }[];
    expect(kids.map((r) => r.studentUserId).sort()).toEqual([k1.userId, k2.userId].sort());
    expect(kids.some((r) => r.studentUserId === stranger.userId)).toBe(false);

    // Neither can use the staff-side attendance or course-management endpoints.
    for (const cookie of [kid, parent]) {
      expect((await call('GET', `/v1/attendance/summary?courseId=${c}`, cookie)).statusCode).toBe(
        403,
      );
      expect((await call('GET', '/v1/courses', cookie)).statusCode).toBe(403);
    }
  });
});

describe('assessments', () => {
  it('results stay hidden until the teacher publishes, then lock', async () => {
    const t = await teacher(admin);
    const other = await teacher(admin);
    const k = await student(admin, A);
    const c = await course(admin, { teacherUserId: t.userId });
    await call('POST', `/v1/courses/${c}/students`, admin, { studentUserIds: [k.userId] });

    const created = await call('POST', '/v1/assessments', t.cookie, {
      courseId: c,
      title: 'Unit test 1',
      kind: 'test',
      totalMarks: 20,
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    expect(
      (
        await call('POST', '/v1/assessments', other.cookie, {
          courseId: c,
          title: 'Sneaky',
          kind: 'quiz',
          totalMarks: 5,
        })
      ).statusCode,
    ).toBe(404);
    expect((await call('GET', `/v1/assessments/${id}`, other.cookie)).statusCode).toBe(404);

    const tooMany = await call('PUT', `/v1/assessments/${id}/results`, t.cookie, {
      results: [{ studentUserId: k.userId, marks: 21 }],
    });
    expect(tooMany.json().code).toBe('RESULT_MARKS_EXCEED_TOTAL');
    const saved = await call('PUT', `/v1/assessments/${id}/results`, t.cookie, {
      results: [{ studentUserId: k.userId, marks: 15.5, remarks: 'Good' }],
    });
    expect(saved.statusCode).toBe(200);
    const detail = (await call('GET', `/v1/assessments/${id}`, t.cookie)).json();
    expect(detail.students[0]).toMatchObject({ marks: 15.5, remarks: 'Good' });

    const kid = await signIn({ school: A.slug, username: k.username }, k.tempPassword);
    expect(((await call('GET', '/v1/me/results', kid)).json() as unknown[]).length).toBe(0); // not published

    expect((await call('POST', `/v1/assessments/${id}/publish`, t.cookie)).statusCode).toBe(204);
    const visible = (await call('GET', '/v1/me/results', kid)).json();
    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({
      title: 'Unit test 1',
      marks: 15.5,
      totalMarks: 20,
      percent: 78,
    });

    const locked = await call('PUT', `/v1/assessments/${id}/results`, t.cookie, {
      results: [{ studentUserId: k.userId, marks: 20 }],
    });
    expect(locked.statusCode).toBe(409);
    expect(locked.json().code).toBe('ASSESSMENT_PUBLISHED');
  });

  it('keeps institutions apart and refuses students from outside the course', async () => {
    const k = await student(admin, A);
    const outsider = await student(admin, A);
    const c = await course(admin, {});
    await call('POST', `/v1/courses/${c}/students`, admin, { studentUserIds: [k.userId] });
    const id = (
      await call('POST', '/v1/assessments', admin, {
        courseId: c,
        title: 'Quiz one',
        kind: 'quiz',
        totalMarks: 10,
      })
    ).json().id;
    expect((await call('GET', `/v1/assessments/${id}`, adminB)).statusCode).toBe(404);
    const bad = await call('PUT', `/v1/assessments/${id}/results`, admin, {
      results: [{ studentUserId: outsider.userId, marks: 5 }],
    });
    expect(bad.json().code).toBe('VALIDATION_FAILED');
  });
});

describe('fees', () => {
  it('bills only active students, tracks payments, and refuses overpayment', async () => {
    const k = await student(admin, A);
    const pending = await student(admin, A, { pending: true });
    const created = await call('POST', '/v1/fees/vouchers', admin, {
      title: 'Term 1 fee',
      amountPkr: 1500,
      dueOn: '2999-01-01',
      studentUserIds: [k.userId],
    });
    expect(created.statusCode).toBe(201);
    expect(
      (
        await call('POST', '/v1/fees/vouchers', admin, {
          title: 'Nope fee',
          amountPkr: 10,
          dueOn: '2999-01-01',
          studentUserIds: [pending.userId],
        })
      ).json().code,
    ).toBe('STUDENT_NOT_ACTIVE');
    expect(
      (
        await call('POST', '/v1/fees/vouchers', admin, {
          title: 'Both fee',
          amountPkr: 10,
          dueOn: '2999-01-01',
          allActive: true,
          studentUserIds: [k.userId],
        })
      ).json().code,
    ).toBe('VALIDATION_FAILED');

    const list = (await call('GET', '/v1/fees/vouchers', admin)).json() as {
      id: string;
      studentUserId: string;
      status: string;
      amountMinor: number;
    }[];
    const v = list.find((x) => x.studentUserId === k.userId && x.amountMinor === 150000);
    expect(v?.status).toBe('unpaid');
    expect(list.some((x) => x.studentUserId === pending.userId)).toBe(false);

    const pay = (amountPkr: number) =>
      call('POST', `/v1/fees/vouchers/${v?.id}/payments`, admin, {
        amountPkr,
        receivedOn: today,
        method: 'cash',
      });
    expect((await pay(500)).statusCode).toBe(201);
    expect((await call('GET', `/v1/fees/vouchers/${v?.id}`, admin)).json()).toMatchObject({
      status: 'partial',
      paidMinor: 50000,
      balanceMinor: 100000,
    });
    const over = await pay(1001);
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe('FEE_OVERPAYMENT');
    expect((await pay(1000)).statusCode).toBe(201);
    const done = (await call('GET', `/v1/fees/vouchers/${v?.id}`, admin)).json();
    expect(done).toMatchObject({ status: 'paid', balanceMinor: 0 });
    expect(done.payments).toHaveLength(2);
    expect((await pay(1)).json().code).toBe('FEE_OVERPAYMENT'); // fully paid
  });

  it('marks unpaid vouchers past their due date as overdue', async () => {
    const k = await student(admin, A);
    await call('POST', '/v1/fees/vouchers', admin, {
      title: 'Late fee',
      amountPkr: 100,
      dueOn: '2020-01-01',
      studentUserIds: [k.userId],
    });
    const list = (await call('GET', '/v1/fees/vouchers', admin)).json() as {
      studentUserId: string;
      title: string;
      status: string;
    }[];
    expect(list.find((x) => x.studentUserId === k.userId && x.title === 'Late fee')?.status).toBe(
      'overdue',
    );
  });

  it('shows students and guardians only their own vouchers, and nobody else the money', async () => {
    const k = await student(admin, A);
    const other = await student(admin, A);
    await call('POST', '/v1/fees/vouchers', admin, {
      title: 'Everyone fee',
      amountPkr: 200,
      dueOn: '2999-01-01',
      allActive: true,
    });
    const kid = await signIn({ school: A.slug, username: k.username }, k.tempPassword);
    const mine = (await call('GET', '/v1/me/fees', kid)).json() as { studentUserId: string }[];
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((v) => v.studentUserId === k.userId)).toBe(true);
    expect(mine.some((v) => v.studentUserId === other.userId)).toBe(false);
    // Students cannot read or write school-wide fee data; neither can teachers.
    expect((await call('GET', '/v1/fees/vouchers', kid)).statusCode).toBe(403);
    const t = await teacher(admin);
    expect((await call('GET', '/v1/fees/vouchers', t.cookie)).statusCode).toBe(403);
    expect(
      (
        await call('POST', '/v1/fees/vouchers', t.cookie, {
          title: 'Free money',
          amountPkr: 1,
          dueOn: '2999-01-01',
          allActive: true,
        })
      ).statusCode,
    ).toBe(403);
    // Another institution sees none of it.
    expect((await call('GET', '/v1/fees/vouchers', adminB)).json()).not.toContainEqual(
      expect.objectContaining({ title: 'Everyone fee' }),
    );
  });

  it('payment records are append-only in the database', async () => {
    const k = await student(admin, A);
    await call('POST', '/v1/fees/vouchers', admin, {
      title: 'Ledger fee',
      amountPkr: 300,
      dueOn: '2999-01-01',
      studentUserIds: [k.userId],
    });
    const v = (
      (await call('GET', '/v1/fees/vouchers', admin)).json() as { id: string; title: string }[]
    ).find((x) => x.title === 'Ledger fee');
    await call('POST', `/v1/fees/vouchers/${v?.id}/payments`, admin, {
      amountPkr: 100,
      receivedOn: today,
      method: 'cash',
    });
    const err = await db
      .withTenant(
        { tenantId: A.institutionId, actorUserId: A.ownerUserId, campus: ALL_CAMPUSES },
        async (tx) => {
          const { sql } = await import('drizzle-orm');
          await tx.execute(sql`update fee_payments set amount_minor = 1`);
        },
      )
      .then(
        () => null,
        (e) => String((e as { cause?: unknown }).cause ?? e),
      );
    expect(err).toMatch(/permission denied/);
  });
});
