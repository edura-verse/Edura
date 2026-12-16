import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parentUsername } from '../src/modules/people/application/people.service.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
const uniq = () => Date.now().toString(36) + Math.floor(Math.random() * 1e5).toString(36);
const platform = { actor: 't', action: 't', reason: 't' };
const activate = (userId: string) =>
  h.db.withPlatform(platform, (tx) =>
    tx.update(memberships).set({ status: 'active' }).where(eq(memberships.userId, userId)),
  );
const userOf = async (username: string) =>
  (
    await h.db.withPlatform(platform, (tx) =>
      tx.execute<{ user_id: string }>(
        sql`select user_id from login_identifiers where username = ${username}`,
      ),
    )
  ).rows[0]?.user_id as string;

beforeAll(async () => {
  h = await harness({ RATE_LIMIT_USER_PER_MINUTE: '1000000' });
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('parent usernames', () => {
  it('are the student username + .parent, numbered when taken, and always valid', () => {
    expect(parentUsername('amna.khan', new Set())).toBe('amna.khan.parent');
    expect(parentUsername('amna.khan', new Set(['amna.khan.parent']))).toBe('amna.khan.parent2');
    const long = parentUsername('a-very-long-student-username-x', new Set());
    expect(long).toMatch(/^[a-z0-9][a-z0-9._-]{2,29}$/);
    expect(parentUsername('abc_', new Set())).toBe('abc.parent');
  });
});

describe('adding a student without the parent’s email', () => {
  it('makes a parent who signs in through the Guardians door with a username', async () => {
    const username = `kid.${uniq()}`;
    const res = await h.call('POST', '/people/students', h.adminA, {
      name: 'Amna Khan',
      username,
      guardian: { name: 'Imran Khan', phone: '0300 1234567' },
    });
    expect(res.statusCode).toBe(201);
    const g = res.json().guardian;
    expect(g).toMatchObject({ email: null, username: `${username}.parent`, existing: false });
    await activate(await userOf(username));
    await activate(await userOf(g.username));
    const signIn = await h.login({
      school: h.A.slug,
      username: g.username,
      password: g.tempPassword,
      door: 'guardian',
    });
    expect(signIn.res.statusCode).toBe(200);
  });

  it('names a parent with no name after the child, and still reuses a parent by email for siblings', async () => {
    const lone = await h.call('POST', '/people/students', h.adminA, {
      name: 'Bilal Ahmed',
      username: `kid.${uniq()}`,
    });
    expect(lone.statusCode).toBe(201);
    const id = await userOf(lone.json().guardian.username);
    const [{ name } = { name: '' }] = (
      await h.db.withPlatform(platform, (tx) =>
        tx.execute<{ name: string }>(sql`select display_name as name from users where id = ${id}`),
      )
    ).rows;
    expect(name).toBe('Parent of Bilal Ahmed');

    const email = `p-${uniq()}@example.test`;
    const one = { name: 'Parent', email, phone: '0300 1234567' };
    await h.call('POST', '/people/students', h.adminA, {
      name: 'Sib One',
      username: `kid.${uniq()}`,
      guardian: one,
    });
    const two = await h.call('POST', '/people/students', h.adminA, {
      name: 'Sib Two',
      username: `kid.${uniq()}`,
      guardian: one,
    });
    expect(two.json().guardian).toMatchObject({
      email,
      username: null,
      existing: true,
      tempPassword: null,
    });
  });
});
