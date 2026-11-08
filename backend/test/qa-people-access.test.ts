import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { students } from '../src/modules/people/infrastructure/schema.js';
import { harness, uniq } from './harness.js';

/**
 * QA: the people lifecycle and what each kind of account may do. Pending (unpaid) members,
 * deactivation, custom roles, profile rules, and password resets.
 */
let h: Awaited<ReturnType<typeof harness>>;
let admin: string;
const post = (url: string, body: unknown, cookie = admin) => h.call('POST', url, cookie, body);
const get = <T>(url: string, cookie = admin) => h.ok<T>(h.call('GET', url, cookie));

interface Member {
  userId: string;
  email: string | null;
  status: string;
  roles: { id: string; key: string }[];
}
const members = () => get<Member[]>('/members');

beforeAll(async () => {
  h = await harness();
  admin = h.adminA;
});
afterAll(() => h.close());

/** A pending (unpaid) student and guardian, exactly as the Add student form leaves them. */
async function pendingStudent() {
  const username = `pend.${uniq()}`;
  const gEmail = `g-${uniq()}@example.test`;
  const res = await post('/people/students', {
    name: 'Pending Kid',
    username,
    guardian: { name: 'Guardian Name', email: gEmail, phone: '0300 1234567' },
  });
  expect(res.statusCode, res.body).toBe(201);
  const list =
    await get<{ userId: string; username: string; status: string }[]>('/people/students');
  const kid = list.find((s) => s.username === username);
  if (!kid) throw new Error('missing student');
  const guardian = (await members()).find((m) => m.email === gEmail);
  return {
    kid: kid.userId,
    guardian: guardian?.userId as string,
    username,
    tempPassword: res.json().tempPassword as string,
  };
}

describe('payment approval cannot be skipped by an administrator', () => {
  it('a pending student or guardian cannot be activated, or toggled, from Users & Roles', async () => {
    const p = await pendingStudent();
    const status = (user: string, s: string) =>
      h.call('PATCH', `/members/${user}/status`, admin, { status: s });
    expect((await status(p.kid, 'active')).statusCode).toBe(403);
    expect((await status(p.kid, 'suspended')).statusCode).toBe(403);
    expect((await status(p.guardian, 'active')).statusCode).toBe(403);
    // Still pending, still unable to sign in.
    const m = (await members()).find((x) => x.userId === p.kid);
    expect(m?.status).toBe('pending_payment');
    const login = await h.login({
      school: h.A.slug,
      username: p.username,
      password: p.tempPassword,
    });
    expect(login.res.statusCode).toBe(401);
  });

  it('an approved student can be deactivated and reactivated', async () => {
    const kid = await h.student(admin);
    const status = (s: string) =>
      h.call('PATCH', `/members/${kid.userId}/status`, admin, { status: s });
    expect((await status('suspended')).statusCode).toBe(204);
    expect((await members()).find((x) => x.userId === kid.userId)?.status).toBe('suspended');
    expect((await status('active')).statusCode).toBe(204);
    expect((await members()).find((x) => x.userId === kid.userId)?.status).toBe('active');
  });
});

describe('deactivating staff', () => {
  it('signs them out at once, blocks sign-in, and reactivating restores access', async () => {
    const t = await h.teacher(admin);
    expect((await h.call('GET', '/academics/classes', t.cookie)).statusCode).toBe(200);
    await h.ok(h.call('PATCH', `/members/${t.userId}/status`, admin, { status: 'suspended' }), 204);
    expect((await h.call('GET', '/academics/classes', t.cookie)).statusCode).toBe(401);
    const blocked = await h.login({ email: t.email, password: 'a brand new password' });
    expect(blocked.res.statusCode).toBe(401);
    await h.ok(h.call('PATCH', `/members/${t.userId}/status`, admin, { status: 'active' }), 204);
    const back = await h.login({ email: t.email, password: 'a brand new password' });
    expect(back.res.statusCode).toBe(200);
  });

  it('nobody can deactivate themselves or the owner', async () => {
    const owner = (await members()).find((m) => m.roles.some((r) => r.key === 'owner'));
    expect(
      (await h.call('PATCH', `/members/${owner?.userId}/status`, admin, { status: 'suspended' }))
        .statusCode,
    ).toBe(403);
    const t = await h.teacher(admin);
    expect(
      (await h.call('PATCH', `/members/${t.userId}/status`, t.cookie, { status: 'suspended' }))
        .statusCode,
    ).toBe(403); // teachers hold no members:manage at all
    // A school keeps its owner: the Owner role can be neither assigned nor taken away.
    const roles = await get<{ id: string; key: string }[]>('/roles');
    const ownerRole = roles.find((r) => r.key === 'owner');
    expect((await post(`/members/${t.userId}/roles`, { roleId: ownerRole?.id })).statusCode).toBe(
      403,
    );
    expect(
      (await h.call('DELETE', `/members/${owner?.userId}/roles/${ownerRole?.id}`, admin))
        .statusCode,
    ).toBe(403);
  });
});

describe('custom roles', () => {
  it('builds a role from permissions and the permission takes effect and leaves at once', async () => {
    const made = await h.ok<{ id: string; key: string; permissions: string[] }>(
      post('/roles', {
        name: 'Front Desk',
        permissions: ['fees:read', 'fees:manage', 'finance:read'],
      }),
      201,
    );
    expect(made.permissions).toEqual(['fees:manage', 'fees:read', 'finance:read']);
    expect(made.key).toMatch(/^front_desk/);

    const t = await h.teacher(admin);
    // A teacher cannot see finance.
    expect((await h.call('GET', '/finance/overview', t.cookie)).statusCode).toBe(403);
    await h.ok(post(`/members/${t.userId}/roles`, { roleId: made.id }), 204);
    expect((await h.call('GET', '/finance/overview', t.cookie)).statusCode).toBe(200);
    // Still no people management.
    expect((await h.call('GET', '/members', t.cookie)).statusCode).toBe(403);
    // Assigning twice is harmless; removing takes access away immediately.
    await h.ok(post(`/members/${t.userId}/roles`, { roleId: made.id }), 204);
    await h.ok(h.call('DELETE', `/members/${t.userId}/roles/${made.id}`, admin), 204);
    expect((await h.call('GET', '/finance/overview', t.cookie)).statusCode).toBe(403);
  });

  it('rejects unknown permissions, an empty name, and permissions the creator lacks', async () => {
    expect((await post('/roles', { name: 'Bad', permissions: ['nope:nope'] })).json().code).toBe(
      'ROLE_UNKNOWN_PERMISSION',
    );
    expect((await post('/roles', { name: '', permissions: [] })).statusCode).toBe(400);
    // An administrator with roles:manage but not finance cannot mint a finance role.
    const lim = await h.ok<{ id: string }>(
      post('/roles', {
        name: 'Role Manager',
        permissions: ['roles:read', 'roles:manage', 'members:read', 'members:manage'],
      }),
      201,
    );
    const t = await h.teacher(admin);
    await h.ok(post(`/members/${t.userId}/roles`, { roleId: lim.id }), 204);
    const res = await post(
      '/roles',
      { name: 'Escalate', permissions: ['finance:manage'] },
      t.cookie,
    );
    expect(res.json().code).toBe('ROLE_GRANT_EXCEEDS_HELD');
    // …and cannot hand out a role more powerful than themself.
    const finance = await h.ok<{ id: string }>(
      post('/roles', { name: 'Finance Only', permissions: ['finance:read'] }),
      201,
    );
    const other = await h.teacher(admin);
    expect(
      (await post(`/members/${other.userId}/roles`, { roleId: finance.id }, t.cookie)).json().code,
    ).toBe('ROLE_GRANT_EXCEEDS_HELD');
  });
});

describe('student and staff profile rules', () => {
  it('rejects impossible dates of birth, bad genders and bad phone numbers', async () => {
    const kid = await h.student(admin);
    const patch = (body: unknown) =>
      h.call('PATCH', `/people/students/${kid.userId}/profile`, admin, body);
    expect((await patch({ dateOfBirth: '2999-01-01' })).statusCode).toBe(400);
    expect((await patch({ dateOfBirth: '2015-02-30' })).statusCode).toBe(400);
    expect((await patch({ gender: 'robot' })).statusCode).toBe(400);
    expect((await patch({ phone: '12345' })).statusCode).toBe(400);
    expect(
      (await patch({ dateOfBirth: '2014-05-17', gender: 'female', phone: '0300 1234567' }))
        .statusCode,
    ).toBe(204);
    const row = (
      await get<{ userId: string; dateOfBirth: string; phone: string; gender: string }[]>(
        '/people/students',
      )
    ).find((s) => s.userId === kid.userId);
    expect(row).toMatchObject({
      dateOfBirth: '2014-05-17',
      gender: 'female',
      phone: '+923001234567',
    });
  });

  it('keeps the student phone number encrypted in the database', async () => {
    const kid = await h.student(admin);
    await h.ok(
      h.call('PATCH', `/people/students/${kid.userId}/profile`, admin, { phone: '0311 2223334' }),
      204,
    );
    const raw = await h.db.withPlatform({ actor: 'qa', action: 'qa.read', reason: 'check' }, (tx) =>
      tx.select({ phone: students.phone }).from(students),
    );
    expect(raw.some((r) => r.phone?.includes('3112223334'))).toBe(false);
  });

  it('admission numbers are unique within the school', async () => {
    const a = await h.student(admin);
    const b = await h.student(admin);
    const no = `ADM-${uniq()}`;
    expect(
      (await h.call('PATCH', `/people/students/${a.userId}/profile`, admin, { admissionNo: no }))
        .statusCode,
    ).toBe(204);
    const dup = await h.call('PATCH', `/people/students/${b.userId}/profile`, admin, {
      admissionNo: no,
    });
    expect(dup.statusCode).toBe(409);
    // The same number is fine in another school.
    const other = await h.student(h.adminB);
    expect(
      (
        await h.call('PATCH', `/people/students/${other.userId}/profile`, h.adminB, {
          admissionNo: no,
        })
      ).statusCode,
    ).toBe(204);
  });
});

describe('usernames, siblings and guardians', () => {
  it('lower-cases usernames, enforces length and characters, and keeps them unique per school', async () => {
    const add = (username: string, email = `g-${uniq()}@example.test`) =>
      post('/people/students', {
        name: 'Name Here',
        username,
        guardian: { name: 'Guardian', email, phone: '0300 1234567' },
      });
    const un = `MiXeD.${uniq()}`;
    const first = await add(un);
    expect(first.statusCode, first.body).toBe(201);
    expect(first.json().username).toBe(un.toLowerCase());
    expect((await add(un.toLowerCase())).json().code).toBe('PEOPLE_USERNAME_TAKEN');
    expect((await add('ab')).statusCode).toBe(400);
    expect((await add('has space here')).statusCode).toBe(400);
    expect((await add('x'.repeat(31))).statusCode).toBe(400);
    expect((await add(`ok.${uniq()}`, 'not-an-email')).statusCode).toBe(400);
  });

  it('one guardian can have several children, and a staff email cannot be reused as a guardian', async () => {
    const gEmail = `sib-${uniq()}@example.test`;
    const add = (n: string) =>
      post('/people/students', {
        name: n,
        username: `${n.toLowerCase()}.${uniq()}`,
        guardian: { name: 'Shared Guardian', email: gEmail, phone: '0300 1234567' },
      });
    const a = await add('Elder');
    const b = await add('Younger');
    expect(a.json().guardian.existing).toBe(false);
    expect(b.json().guardian.existing).toBe(true);
    expect(b.json().guardian.tempPassword).toBeNull();
    const list = await get<{ name: string; guardians: { email: string }[] }[]>('/people/students');
    expect(list.filter((s) => s.guardians.some((g) => g.email === gEmail))).toHaveLength(2);
    const t = await h.teacher(admin);
    const clash = await post('/people/students', {
      name: 'Clash',
      username: `clash.${uniq()}`,
      guardian: { name: 'Teacher Guardian', email: t.email, phone: '0300 1234567' },
    });
    expect(clash.json().code).toBe('PEOPLE_EMAIL_IN_USE');
  });
});

describe('password resets', () => {
  it('a reset signs the person out, forces a new password, and cannot touch an owner', async () => {
    const t = await h.teacher(admin);
    const staff =
      await get<{ userId: string; membershipId: string; role: string }[]>('/people/staff');
    const row = staff.find((s) => s.userId === t.userId);
    const res = await post(`/people/${row?.membershipId}/reset-password`, {});
    expect([200, 201]).toContain(res.statusCode);
    const reset = res.json() as { tempPassword: string };
    expect(reset.tempPassword.length).toBeGreaterThanOrEqual(10);
    expect((await h.call('GET', '/academics/classes', t.cookie)).statusCode).toBe(401);
    const login = await h.login({ email: t.email, password: reset.tempPassword });
    expect(login.res.statusCode).toBe(200);
    // With a temporary password, everything but changing it is refused.
    expect((await h.call('GET', '/academics/classes', login.cookie)).json().code).toBe(
      'AUTH_PASSWORD_CHANGE_REQUIRED',
    );
    const owner = staff.find((s) => s.role === 'owner');
    expect((await post(`/people/${owner?.membershipId}/reset-password`, {})).statusCode).toBe(403);
  });
});
