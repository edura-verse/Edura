import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { doorAllows } from '../src/modules/identity/application/sign-in-door.js';
import { PASSWORD } from './fixtures.js';
import { harness, uniq } from './harness.js';

/** Each sign-in page only admits its own kind of account. The door grants nothing by itself. */
let h: Awaited<ReturnType<typeof harness>>;
let teacher: { email: string };
let vice: { email: string; password: string };
let kid: { username: string; school: string; password: string };
let guardian: { email: string; password: string };

const tryDoor = async (payload: Record<string, unknown>, door?: string) => {
  const { res } = await h.login({ ...payload, ...(door ? { door } : {}) });
  return { status: res.statusCode, code: res.json().code as string | undefined };
};
const WRONG = { status: 403, code: 'AUTH_WRONG_SIGN_IN_DOOR' };

beforeAll(async () => {
  h = await harness();
  // People are added while the school still has one campus; a second campus makes the owner pick.
  teacher = await h.teacher(h.adminA);
  const s = await h.student(h.adminA);
  kid = { username: s.username, school: h.A.slug, password: s.tempPassword };
  guardian = { email: s.guardianEmail, password: s.guardianTemp as string };
  const north = await h.ok<{ id: string }>(
    h.call('POST', '/campuses', h.adminA, { name: 'North', code: `n${uniq()}` }),
    201,
  );
  const email = `vice-${uniq()}@example.test`;
  const r = await h.ok<{ tempPassword: string }>(
    h.call('POST', `/campuses/${north.id}/administrators`, h.adminA, { name: 'Vice', email }),
    201,
  );
  vice = { email, password: r.tempPassword };
});
afterAll(() => h.close());

describe('doorAllows', () => {
  it('maps roles to doors', () => {
    expect(doorAllows('owner', ['owner'])).toBe(true);
    expect(doorAllows('administrator', ['owner'])).toBe(false);
    expect(doorAllows('administrator', ['campus_admin'])).toBe(true);
    expect(doorAllows('administrator', ['r_custom'])).toBe(true);
    expect(doorAllows('administrator', ['teacher'])).toBe(false);
    expect(doorAllows('teacher', ['teacher'])).toBe(true);
    expect(doorAllows('owner', ['campus_admin', 'teacher'])).toBe(false);
  });
});

describe('sign-in doors', () => {
  it('the owner is admitted only by the Owner door', async () => {
    const o = { email: h.A.ownerEmail, password: PASSWORD };
    expect(await tryDoor(o, 'owner')).toMatchObject({ status: 200 });
    for (const d of ['administrator', 'teacher', 'student', 'guardian']) {
      expect(await tryDoor(o, d), d).toMatchObject(WRONG);
    }
  });

  it('a vice administrator is admitted by the Administrator door, not the Owner door', async () => {
    expect(await tryDoor(vice, 'administrator')).toMatchObject({ status: 200 });
    expect(await tryDoor(vice, 'owner')).toMatchObject(WRONG);
    expect(await tryDoor(vice, 'teacher')).toMatchObject(WRONG);
  });

  it('a teacher, a student and a guardian each use their own door only', async () => {
    const t = { email: teacher.email, password: 'a brand new password' };
    expect(await tryDoor(t, 'teacher')).toMatchObject({ status: 200 });
    expect(await tryDoor(t, 'owner')).toMatchObject(WRONG);
    expect(await tryDoor(t, 'administrator')).toMatchObject(WRONG);

    expect(await tryDoor(kid, 'student')).toMatchObject({ status: 200 });
    expect(await tryDoor(kid, 'teacher')).toMatchObject(WRONG);

    expect(await tryDoor(guardian, 'guardian')).toMatchObject({ status: 200 });
    expect(await tryDoor(guardian, 'owner')).toMatchObject(WRONG);
  });

  it('a wrong password is still a wrong password, whatever the door', async () => {
    const r = await tryDoor(
      { email: h.A.ownerEmail, password: 'not the password' },
      'administrator',
    );
    expect(r).toMatchObject({ status: 401, code: 'AUTH_INVALID_CREDENTIALS' });
  });

  it('a sign-in without a door works as before, and an unknown door is refused', async () => {
    expect(await tryDoor({ email: h.A.ownerEmail, password: PASSWORD })).toMatchObject({
      status: 200,
    });
    expect((await tryDoor({ email: h.A.ownerEmail, password: PASSWORD }, 'superuser')).status).toBe(
      400,
    );
  });
});
