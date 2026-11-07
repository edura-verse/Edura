import 'reflect-metadata';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeApp, createApp } from '../src/app.js';
import { users } from '../src/modules/identity/infrastructure/schema.js';
import { FREE_STAFF_CAP, PeopleService } from '../src/modules/people/application/people.service.js';
import { guardians } from '../src/modules/people/infrastructure/schema.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import { Db } from '../src/platform/db/db.js';
import {
  actorFor,
  addMember,
  newDb,
  PASSWORD,
  seedTenant,
  TEST_ENCRYPTION_KEY,
  type Tenant,
  testEnv,
} from './fixtures.js';

let app: NestFastifyApplication;
let db: Db;
let A: Tenant;
let B: Tenant;
let admin: string; // session cookie of A's administrator
let adminB: string;
const ORIGIN = { origin: 'http://localhost:3000' };
const json = { ...ORIGIN, 'content-type': 'application/json' };

const login = async (payload: Record<string, unknown>) => {
  const res = await app.inject({ method: 'POST', url: '/v1/auth/login', headers: json, payload });
  const c = res.cookies.find((x) => x.name === 'edura_session');
  return { res, cookie: c ? `edura_session=${c.value}` : '' };
};
const call = (method: 'GET' | 'POST', url: string, cookie: string, payload?: unknown) =>
  app.inject({
    method,
    url,
    headers: { cookie, ...(payload === undefined ? ORIGIN : json) },
    payload: payload as object,
  });
let n = 0;
const uniq = () => `${Date.now().toString(36)}${n++}`;
const studentBody = (over: Record<string, unknown> = {}) => ({
  name: 'Ali Khan',
  username: `ali.${uniq()}`,
  guardian: { name: 'Khan Sr', email: `g-${uniq()}@example.test`, phone: '0300 1234567' },
  ...over,
});
const activate = (membershipId: string) =>
  db.withPlatform({ actor: 'test', action: 'test.activate', reason: 'simulate approval' }, (tx) =>
    tx.update(memberships).set({ status: 'active' }).where(eq(memberships.id, membershipId)),
  );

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

describe('teachers', () => {
  it('are created active with a temporary password they must change before anything else', async () => {
    const email = `teacher-${uniq()}@example.test`;
    const res = await call('POST', '/v1/people/teachers', admin, { name: 'Sara Teacher', email });
    expect(res.statusCode).toBe(201);
    const { tempPassword } = res.json();
    expect(tempPassword).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);

    const t = await login({ email, password: tempPassword });
    expect(t.res.statusCode).toBe(200);
    expect(t.res.json().active.slug).toBe(A.slug);
    const me = await call('GET', '/v1/auth/me', t.cookie);
    expect(me.json().mustChangePassword).toBe(true);

    // Everything except me / change-password / logout is blocked until the password is changed.
    const blocked = await call('GET', '/v1/people/staff', t.cookie);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().code).toBe('AUTH_PASSWORD_CHANGE_REQUIRED');

    const wrong = await call('POST', '/v1/auth/change-password', t.cookie, {
      currentPassword: 'not it',
      newPassword: 'a brand new password',
    });
    expect(wrong.json().code).toBe('AUTH_CURRENT_PASSWORD_INCORRECT');

    const changed = await app.inject({
      method: 'POST',
      url: '/v1/auth/change-password',
      headers: { cookie: t.cookie, ...json },
      payload: { currentPassword: tempPassword, newPassword: 'a brand new password' },
    });
    expect(changed.statusCode).toBe(204);
    // The old session is revoked; the rotated one works.
    expect((await call('GET', '/v1/auth/me', t.cookie)).statusCode).toBe(401);
    const fresh = changed.cookies.find((c) => c.name === 'edura_session');
    const me2 = await call('GET', '/v1/auth/me', `edura_session=${fresh?.value}`);
    expect(me2.json().mustChangePassword).toBe(false);
    // The temporary password no longer works.
    expect((await login({ email, password: tempPassword })).res.statusCode).toBe(401);
  });

  it('cannot use admin endpoints (no people permissions)', async () => {
    const email = `teacher-${uniq()}@example.test`;
    const created = await call('POST', '/v1/people/teachers', admin, {
      name: 'Tina Teacher',
      email,
    });
    const t = await login({ email, password: created.json().tempPassword });
    await call('POST', '/v1/auth/change-password', t.cookie, {
      currentPassword: created.json().tempPassword,
      newPassword: 'another good password',
    });
    const again = await login({ email, password: 'another good password' });
    for (const [m, url, body] of [
      ['GET', '/v1/people/staff', undefined],
      ['GET', '/v1/people/students', undefined],
      ['POST', '/v1/people/teachers', { name: 'X Y', email: 'x@example.test' }],
    ] as const) {
      const r = await call(m, url, again.cookie, body);
      expect(r.statusCode, `${m} ${url}`).toBe(403);
      expect(r.json().code).toBe('AUTHZ_PERMISSION_DENIED');
    }
  });

  it('refuses an email that already has an account, and invalid input', async () => {
    const dup = await call('POST', '/v1/people/teachers', admin, {
      name: 'Dup',
      email: A.ownerEmail,
    });
    expect(dup.json().code).toBe('PEOPLE_EMAIL_IN_USE');
    const bad = await call('POST', '/v1/people/teachers', admin, { name: 'D', email: 'nope' });
    expect(bad.json().code).toBe('VALIDATION_FAILED');
  });

  it('stops at the free staff limit', async () => {
    const C = await seedTenant(db, 'capped');
    const svc = new PeopleService(db, new SecretBox(TEST_ENCRYPTION_KEY));
    const actor = actorFor(C);
    for (let i = 0; i < FREE_STAFF_CAP; i++) {
      await svc.addTeacher(actor, { name: `T ${i}`, email: `cap-${i}-${uniq()}@example.test` });
    }
    await expect(
      svc.addTeacher(actor, { name: 'One More', email: `more-${uniq()}@example.test` }),
    ).rejects.toMatchObject({
      code: 'PEOPLE_STAFF_LIMIT_REACHED',
    });
  }, 120_000);
});

describe('students and guardians', () => {
  it('are created pending: they cannot sign in until released, and failure looks like a wrong password', async () => {
    const body = studentBody();
    const res = await call('POST', '/v1/people/students', admin, body);
    expect(res.statusCode).toBe(201);
    const r = res.json();
    expect(r.username).toBe(body.username);
    expect(r.guardian).toMatchObject({ existing: false, email: body.guardian.email });

    const wrongPassword = await login({
      school: A.slug,
      username: body.username,
      password: 'nope nope nope',
    });
    const pendingStudent = await login({
      school: A.slug,
      username: body.username,
      password: r.tempPassword,
    });
    const pendingGuardian = await login({
      email: body.guardian.email,
      password: r.guardian.tempPassword,
    });
    for (const x of [pendingStudent, pendingGuardian]) {
      expect(x.res.statusCode).toBe(401);
      expect(x.res.json().code).toBe('AUTH_INVALID_CREDENTIALS');
      expect(x.res.json().code).toBe(wrongPassword.res.json().code);
    }

    // Quote approved (simulated): both become active and can sign in.
    const list = (await call('GET', '/v1/people/students', admin)).json();
    const row = list.find((s: { username: string }) => s.username === body.username);
    expect(row).toMatchObject({ status: 'pending_payment', name: 'Ali Khan' });
    expect(row.guardians[0]).toMatchObject({ email: body.guardian.email, phone: '+923001234567' });
    // At rest the phone is ciphertext bound to (institution, person): not readable from a dump,
    // and not openable if the value is copied into another tenant's or person's row.
    const [stored] = await db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx
        .select({ phone: guardians.phone, userId: guardians.userId })
        .from(guardians)
        .innerJoin(users, eq(users.id, guardians.userId))
        .where(eq(users.email, body.guardian.email)),
    );
    const box = new SecretBox(TEST_ENCRYPTION_KEY);
    expect(stored?.phone).toMatch(/^v1\./);
    expect(stored?.phone).not.toContain('3001234567');
    expect(box.openPii(stored?.phone, A.institutionId, stored?.userId ?? '')).toBe('+923001234567');
    expect(() => box.openPii(stored?.phone, B.institutionId, stored?.userId ?? '')).toThrow();
    expect(() => box.openPii(stored?.phone, A.institutionId, A.ownerUserId)).toThrow();
    await activate(row.membershipId);
    const [gm] = await db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx
        .select({ id: memberships.id })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(users.email, body.guardian.email)),
    );
    await activate((gm as { id: string }).id);
    const g = await login({ email: body.guardian.email, password: r.guardian.tempPassword });
    expect(g.res.statusCode).toBe(200);

    const s = await login({
      school: A.slug.toUpperCase(),
      username: body.username.toUpperCase(),
      password: r.tempPassword,
    });
    expect(s.res.statusCode).toBe(200);
    expect(s.res.json().active.slug).toBe(A.slug);
    const me = await call('GET', '/v1/auth/me', s.cookie);
    expect(me.json().mustChangePassword).toBe(true);
  });

  it('requires guardian details and validates them', async () => {
    const noGuardian = await call('POST', '/v1/people/students', admin, {
      name: 'No Guardian',
      username: `ng.${uniq()}`,
    });
    expect(noGuardian.json().code).toBe('VALIDATION_FAILED');
    for (const phone of ['12345', '0412 1234567', '']) {
      const r = await call(
        'POST',
        '/v1/people/students',
        admin,
        studentBody({ guardian: { name: 'G G', email: `g-${uniq()}@example.test`, phone } }),
      );
      expect(r.json().code, `phone ${phone}`).toBe('VALIDATION_FAILED');
    }
    for (const username of ['ab', 'Has Space', '-start']) {
      const r = await call('POST', '/v1/people/students', admin, studentBody({ username }));
      expect(r.json().code, `username ${username}`).toBe('VALIDATION_FAILED');
    }
  });

  it('links siblings to one guardian and keeps usernames unique per institution only', async () => {
    const first = studentBody();
    const r1 = (await call('POST', '/v1/people/students', admin, first)).json();
    expect(r1.guardian.existing).toBe(false);
    const sibling = studentBody({ guardian: first.guardian });
    const r2 = (await call('POST', '/v1/people/students', admin, sibling)).json();
    expect(r2.guardian).toMatchObject({ existing: true, tempPassword: null });

    const taken = await call(
      'POST',
      '/v1/people/students',
      admin,
      studentBody({ username: first.username }),
    );
    expect(taken.statusCode).toBe(409);
    expect(taken.json().code).toBe('PEOPLE_USERNAME_TAKEN');
    // The same username in another institution is fine.
    const other = await call(
      'POST',
      '/v1/people/students',
      adminB,
      studentBody({ username: first.username }),
    );
    expect(other.statusCode).toBe(201);
  });

  it('refuses a guardian email that belongs to a non-guardian account', async () => {
    const r = await call(
      'POST',
      '/v1/people/students',
      admin,
      studentBody({ guardian: { name: 'G G', email: A.ownerEmail, phone: '03001234567' } }),
    );
    expect(r.json().code).toBe('PEOPLE_EMAIL_IN_USE');
  });
});

describe('lists, resets and isolation', () => {
  it('lists staff with the owner first and never shows another institution', async () => {
    const staff = (await call('GET', '/v1/people/staff', admin)).json();
    expect(staff[0]).toMatchObject({ role: 'owner', email: A.ownerEmail });
    expect(JSON.stringify(staff)).not.toContain(B.ownerEmail);
    const studentsB = (await call('GET', '/v1/people/students', adminB)).json();
    expect(JSON.stringify(studentsB)).not.toContain(A.slug);
  });

  it('resets a password, revokes sessions, and forces a change', async () => {
    const email = `teacher-${uniq()}@example.test`;
    const created = (
      await call('POST', '/v1/people/teachers', admin, { name: 'Rita Reset', email })
    ).json();
    const t = await login({ email, password: created.tempPassword });
    const reset = await call('POST', `/v1/people/${created.membershipId}/reset-password`, admin);
    expect(reset.statusCode).toBe(200);
    expect((await call('GET', '/v1/auth/me', t.cookie)).statusCode).toBe(401); // old session revoked
    expect((await login({ email, password: created.tempPassword })).res.statusCode).toBe(401);
    const again = await login({ email, password: reset.json().tempPassword });
    expect((await call('GET', '/v1/auth/me', again.cookie)).json().mustChangePassword).toBe(true);
  });

  it('cannot reset an owner, or a member of another institution', async () => {
    const staff = (await call('GET', '/v1/people/staff', admin)).json();
    const ownerId = staff.find((s: { role: string }) => s.role === 'owner').membershipId;
    expect((await call('POST', `/v1/people/${ownerId}/reset-password`, admin)).json().code).toBe(
      'AUTHZ_PERMISSION_DENIED',
    );
    // B's administrator targeting A's membership id sees nothing (RLS): not found.
    const cross = await call('POST', `/v1/people/${ownerId}/reset-password`, adminB);
    expect(cross.statusCode).toBe(404);
  });
});

describe('student sign-in input', () => {
  it('rejects ambiguous or empty identity forms and unknown schools uniformly', async () => {
    const both = await login({
      email: 'a@example.test',
      school: A.slug,
      username: 'x',
      password: 'whatever1234',
    });
    expect(both.res.statusCode).toBe(400);
    const neither = await login({ password: 'whatever1234' });
    expect(neither.res.statusCode).toBe(400);
    const unknown = await login({
      school: 'no-such-school',
      username: 'nobody',
      password: 'whatever1234',
    });
    expect(unknown.res.statusCode).toBe(401);
    expect(unknown.res.json().code).toBe('AUTH_INVALID_CREDENTIALS');
  });
});

describe('archiving is scoped to one organization', () => {
  it('archiving someone in A never signs them out of B', async () => {
    const x = await addMember(db, A, 'shared', ['people:read']);
    await db.withPlatform({ actor: 't', action: 't', reason: 'fixture' }, (tx) =>
      tx.insert(memberships).values({ institutionId: B.institutionId, userId: x.userId }),
    );
    const inA = await login({ email: x.email, password: PASSWORD, institutionSlug: A.slug });
    const inB = await login({ email: x.email, password: PASSWORD, institutionSlug: B.slug });
    await new PeopleService(db, new SecretBox(TEST_ENCRYPTION_KEY)).setArchived(
      actorFor(A),
      'staff',
      x.userId,
      true,
    );
    expect((await call('GET', '/v1/auth/me', inA.cookie)).statusCode).toBe(401);
    expect((await call('GET', '/v1/auth/me', inB.cookie)).statusCode).toBe(200);
  });
});
