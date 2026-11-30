import 'reflect-metadata';
import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { addCampus, addMember, PASSWORD } from './fixtures.js';
import { harness } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
afterAll(() => h?.close());

// Audit F12: the library and incidents people pickers (and the matching issue/assign checks)
// must hide members of other campuses from a campus-scoped caller, like the People lists do.
it('a South-scoped librarian cannot see or pick Main-only members in library and incidents', async () => {
  h = await harness();
  const { A, db, call, login, adminA, ok } = h;
  const kid = await h.student(adminA); // Main campus student + guardian
  const south = await addCampus(db, A, 'South Campus');
  const mainStaff = await addMember(db, A, 'main-only-staff', ['people:read']);
  const lib = await addMember(db, A, 'south-librarian', [
    'library:read',
    'library:manage',
    'incidents:report',
    'incidents:manage',
    'people:read',
  ]);
  const P = { actor: 'test-suite', action: 'test.fixture', reason: 'fixture' };
  await db.withPlatform(P, (tx) =>
    tx.execute(sql`update membership_roles set campus_id = case membership_id when ${mainStaff.membershipId}::uuid then ${A.campusId}::uuid else ${south}::uuid end
      where membership_id in (${mainStaff.membershipId}::uuid, ${lib.membershipId}::uuid)`),
  );
  const guardianId = (
    await db.withPlatform(P, (tx) =>
      tx.execute<{ id: string }>(sql`select id from users where email = ${kid.guardianEmail}`),
    )
  ).rows[0]?.id;
  const { cookie } = await login({ email: lib.email, password: PASSWORD });
  const me = (await call('GET', '/auth/me', cookie)).json() as { campus: { id: string } | null };
  expect(me.campus?.id).toBe(south);

  const hidden = new Set([kid.userId, mainStaff.userId, guardianId]);
  const borrowers = await ok<{ id: string }[]>(call('GET', '/library/borrowers', cookie));
  expect(borrowers.filter((x) => hidden.has(x.id))).toEqual([]);
  expect(borrowers.some((x) => x.id === lib.userId)).toBe(true);
  const people = await ok<{ id: string }[]>(call('GET', '/incidents/people', cookie));
  expect(people.filter((x) => hidden.has(x.id))).toEqual([]);
  expect(people.some((x) => x.id === lib.userId)).toBe(true);

  // Write paths: out-of-scope ids are refused, in-scope ones still work.
  const book = await ok<{ id: string }>(
    call('POST', '/library/books', cookie, { title: 'Audit Book', copies: 3 }),
    201,
  );
  const dueOn = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
  const lend = (borrowerUserId: string) =>
    call('POST', '/library/loans', cookie, { bookId: book.id, borrowerUserId, dueOn });
  expect((await lend(kid.userId)).statusCode).toBe(404);
  expect((await lend(mainStaff.userId)).statusCode).toBe(404);
  expect((await lend(lib.userId)).statusCode).toBe(201);

  const inc = await ok<{ id: string }>(
    call('POST', '/incidents', cookie, {
      category: 'other',
      severity: 'low',
      description: 'audit regression incident',
      occurredAt: new Date().toISOString(),
    }),
    201,
  );
  const assign = (reviewerUserId: string) =>
    call('POST', `/incidents/${inc.id}/assign`, cookie, { reviewerUserId });
  expect((await assign(mainStaff.userId)).statusCode).toBe(400);
  expect((await assign(lib.userId)).statusCode).toBe(204);
});
