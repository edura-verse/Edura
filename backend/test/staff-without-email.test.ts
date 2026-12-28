import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness({ CONTACT_EMAIL_GATE: 'on' });
}, 240_000);
afterAll(async () => {
  await h.close();
});

const details = { salaryMinor: 5_000_000 };

describe('adding people the school has no email for, or does', () => {
  it('gives a teacher without an email a username to sign in with', async () => {
    const add = () =>
      h.call('POST', '/people/staff', h.adminA, {
        name: 'Tariq  Ahmed Qureshi-Siddiqui',
        roleKey: 'teacher',
        details,
      });
    const first = await add();
    expect(first.statusCode, first.body).toBe(201);
    expect(first.json()).toMatchObject({
      email: null,
      username: 'tariq.ahmed.qureshi.sidd',
    });
    // The same name again gets the next one.
    expect((await add()).json().username).toBe('tariq.ahmed.qureshi.sidd2');

    const { username, tempPassword } = first.json() as { username: string; tempPassword: string };
    const cookie = await h.signIn({ school: h.A.slug, username }, tempPassword);
    // First sign-in: they add their own email.
    expect((await h.call('GET', '/auth/contact', cookie)).json().email).toEqual({
      value: null,
      locked: false,
      verified: false,
    });
    const staff = (await h.call('GET', '/people/staff', h.adminA)).json() as {
      username: string | null;
      email: string | null;
    }[];
    expect(staff.find((s) => s.username === username)).toMatchObject({ email: null });
  });

  it('appoints a campus administrator without an email', async () => {
    const r = await h.call('POST', `/campuses/${h.A.campusId}/administrators`, h.adminA, {
      name: 'Hira Campus',
    });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ email: null, username: 'hira.campus' });
  });

  it("holds a student to the school's own email and number for them", async () => {
    const username = `own.${Math.random().toString(36).slice(2, 10)}`;
    const res = await h.call('POST', '/people/students', h.adminA, {
      name: 'Has Own Contacts',
      username,
      email: 'Own.Contact@Example.test',
      phone: '0300 1234567',
      guardian: { name: 'Their Parent' },
    });
    expect(res.statusCode, res.body).toBe(201);
    // Paid for: the account can sign in.
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(sql`update memberships set status = 'active' where user_id in
        (select user_id from login_identifiers where username = ${username})`),
    );
    const cookie = await h.signIn(
      { school: h.A.slug, username },
      res.json().tempPassword as string,
    );
    expect((await h.call('GET', '/auth/contact', cookie)).json()).toMatchObject({
      email: { value: 'own.contact@example.test', locked: true, verified: false },
      phone: { value: '+923001234567', locked: true, verified: false },
    });
  });

  it("keeps a student's email and number entered in the Student Store", async () => {
    const username = `store.${Math.random().toString(36).slice(2, 10)}`;
    // A guardian with neither: both are optional.
    const res = await h.call('POST', '/quotes', h.adminA, {
      students: [
        {
          name: 'Bought In The Store',
          username,
          email: 'store.kid@example.test',
          phone: '0301 7654321',
          guardian: { name: 'No Contacts' },
        },
      ],
    });
    expect(res.statusCode, res.body).toBeLessThan(300);
    const rows = (await h.call('GET', '/people/students', h.adminA)).json() as {
      username: string;
      contactEmail: string | null;
      phone: string | null;
      guardians: { phone: string | null }[];
    }[];
    expect(rows.find((r) => r.username === username)).toMatchObject({
      contactEmail: 'store.kid@example.test',
      phone: '+923017654321',
      guardians: [{ phone: null }],
    });
  });
});
