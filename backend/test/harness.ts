import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq } from 'drizzle-orm';
import { expect } from 'vitest';
import { closeApp, createApp } from '../src/app.js';
import { users } from '../src/modules/identity/infrastructure/schema.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import type { Db } from '../src/platform/db/db.js';
import { newDb, PASSWORD, seedTenant, type Tenant, testEnv } from './fixtures.js';

const ORIGIN = { origin: 'http://localhost:3000' };
const json = { ...ORIGIN, 'content-type': 'application/json' };
let n = 0;
export const uniq = () => `${Date.now().toString(36)}${n++}`;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Boots the real app on the test database and returns small helpers shared by HTTP tests. */
export async function harness(env: Record<string, string> = {}) {
  const app: NestFastifyApplication = await createApp(testEnv(env));
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  const db: Db = newDb();
  const A: Tenant = await seedTenant(db, 'alpha');
  const B: Tenant = await seedTenant(db, 'beta');

  const call = (method: Method, url: string, cookie: string, payload?: unknown) =>
    app.inject({
      method,
      url: `/v1${url}`,
      headers: { cookie, ...(payload === undefined ? ORIGIN : json) },
      payload: payload as object,
    });
  const login = async (payload: Record<string, unknown>) => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: json, payload });
    const c = res.cookies.find((x) => x.name === 'edura_session');
    return { res, cookie: c ? `edura_session=${c.value}` : '' };
  };
  /** Temporary password -> real one, as every new account must do first. */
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

  /** Adds an ACTIVE student (and guardian), as an approved quote would leave them. */
  async function student(cookie: string, opts: { guardianEmail?: string } = {}) {
    const username = `kid.${uniq()}`;
    const guardianEmail = opts.guardianEmail ?? `g-${uniq()}@example.test`;
    const res = await call('POST', '/people/students', cookie, {
      name: `Kid ${username}`,
      username,
      guardian: { name: 'Parent Name', email: guardianEmail, phone: '0300 1234567' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    const rows = (await call('GET', '/people/students', cookie)).json() as {
      userId: string;
      username: string;
      membershipId: string;
    }[];
    if (!Array.isArray(rows)) throw new Error(JSON.stringify(rows));
    const row = rows.find((r) => r.username === username);
    if (!row) throw new Error('student row');
    await setStatus(row.membershipId, 'active');
    const [g] = await db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx
        .select({ id: memberships.id })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(users.email, guardianEmail)),
    );
    if (g) await setStatus(g.id, 'active');
    return {
      userId: row.userId,
      username,
      tempPassword: body.tempPassword as string,
      guardianEmail,
      guardianTemp: body.guardian.tempPassword as string | null,
    };
  }
  async function teacher(cookie: string) {
    const email = `t-${uniq()}@example.test`;
    const res = (
      await call('POST', '/people/teachers', cookie, {
        name: 'Teach Er',
        email,
        details: { salaryMinor: 100000 },
      })
    ).json();
    const staff = (await call('GET', '/people/staff', cookie)).json() as {
      email: string;
      userId: string;
    }[];
    const userId = staff.find((s) => s.email === email)?.userId as string;
    return { userId, email, cookie: await signIn({ email }, res.tempPassword) };
  }
  /**
   * A course for a class, and the subject it carries (subjects are made from course names now).
   * Pass teacherUserId to make that teacher the course's (and so the subject's) teacher.
   */
  async function course(cookie: string, classId: string, name: string, teacherUserId?: string) {
    const made = await call('POST', '/courses', cookie, {
      name,
      classIds: [classId],
      ...(teacherUserId ? { teacherUserId } : {}),
    });
    expect(made.statusCode, made.body).toBe(201);
    const id = made.json().id as string;
    const got = (await call('GET', `/courses/${id}`, cookie)).json() as { subjectId: string };
    return { id, subjectId: got.subjectId };
  }
  const adminA = (await login({ email: A.ownerEmail, password: PASSWORD })).cookie;
  const adminB = (await login({ email: B.ownerEmail, password: PASSWORD })).cookie;
  const ok = async <T = Record<string, unknown>>(
    p: ReturnType<typeof call>,
    status = 200,
  ): Promise<T> => {
    const r = await p;
    expect(r.statusCode, r.body).toBe(status);
    return (r.body ? r.json() : {}) as T;
  };
  const close = async () => {
    await db.close();
    await closeApp(app);
  };
  return {
    app,
    db,
    A,
    B,
    call,
    login,
    signIn,
    student,
    teacher,
    course,
    adminA,
    adminB,
    ok,
    close,
  };
}
