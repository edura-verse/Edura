import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, uniq } from './harness.js';

// QA round 2, issue 18: the Super Admin adds, replaces and removes policies, and says who reads them.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

interface Policy {
  id: string;
  title: string;
  body: string;
  version: number;
  roles: string[];
  fileName: string | null;
}
const listed = (cookie: string) =>
  h.ok<{ manage: boolean; policies: Policy[] }>(h.call('GET', '/policies', cookie));
const PDF = Buffer.from('%PDF-1.4 the conduct policy');
const upload = (id: string, cookie: string, name: string, payload: Buffer) =>
  h.app.inject({
    method: 'PUT',
    url: `/v1/policies/${id}/file?name=${encodeURIComponent(name)}`,
    headers: {
      cookie,
      origin: 'http://localhost:3000',
      'content-type': 'application/octet-stream',
    },
    payload,
  });

describe('policies', () => {
  it('are added, versioned, shown by role and removed', async () => {
    const teacher = await h.teacher(h.adminA);
    const student = await h.student(h.adminA);
    const pupil = await h.signIn(
      { school: h.A.slug, username: student.username },
      student.tempPassword,
    );
    expect(await listed(h.adminA)).toMatchObject({ manage: true, policies: [] });

    const add = (body: object, cookie = h.adminA) => h.call('POST', '/policies', cookie, body);
    expect((await add({ title: 'Empty' })).statusCode).toBe(400);
    expect((await add({ title: 'No', body: 'x' }, teacher.cookie)).statusCode).toBe(403);
    expect((await add({ title: 'Bad role', body: 'x', roles: ['nobody'] })).statusCode).toBe(400);
    const staffOnly = await h.ok<{ id: string }>(
      add({ title: 'Staff conduct', body: 'Be on time.' }),
      201,
    );
    const forAll = await h.ok<{ id: string }>(
      add({ title: `Uniform ${uniq()}`, roles: ['student', 'teacher'], withFile: true }),
      201,
    );
    expect((await upload(forAll.id, h.adminA, 'uniform.exe', PDF)).statusCode).toBe(415);
    expect((await upload(forAll.id, h.adminA, 'uniform.pdf', Buffer.from('nope'))).statusCode).toBe(
      415,
    );
    expect((await upload(forAll.id, h.adminA, 'uniform.pdf', PDF)).statusCode).toBe(204);

    expect((await listed(teacher.cookie)).policies).toHaveLength(2);
    expect((await listed(teacher.cookie)).manage).toBe(false);
    expect((await listed(pupil)).policies.map((p) => p.id)).toEqual([forAll.id]);
    const got = await h.call('GET', `/policies/${forAll.id}/file`, pupil);
    expect(got.statusCode).toBe(200);
    expect(got.headers['content-type']).toBe('application/pdf');
    expect(got.rawPayload.equals(PDF)).toBe(true);
    expect((await h.call('GET', `/policies/${staffOnly.id}/file`, pupil)).statusCode).toBe(404);

    // A new version replaces what is shown; the old one stays in the history.
    const v2 = await h.ok<{ id: string }>(
      h.call('POST', `/policies/${forAll.id}/versions`, h.adminA, {
        title: 'Uniform',
        body: 'Winter uniform from November.',
        roles: ['student'],
        keepFile: true,
      }),
      201,
    );
    const now = (await listed(pupil)).policies;
    expect(now).toMatchObject([{ id: v2.id, version: 2, fileName: 'uniform.pdf' }]);
    expect((await listed(teacher.cookie)).policies.map((p) => p.id)).toEqual([staffOnly.id]);
    expect((await h.call('GET', `/policies/${forAll.id}/file`, pupil)).statusCode).toBe(404);
    expect(
      await h.ok<Policy[]>(h.call('GET', `/policies/${v2.id}/versions`, h.adminA)),
    ).toMatchObject([{ version: 2 }, { version: 1, title: expect.stringMatching(/^Uniform /) }]);

    await h.ok(h.call('PATCH', `/policies/${v2.id}`, h.adminA, { roles: [] }), 204);
    expect((await listed(pupil)).policies).toEqual([]);
    await h.ok(h.call('DELETE', `/policies/${v2.id}`, h.adminA), 204);
    expect((await listed(h.adminA)).policies.map((p) => p.id)).toEqual([staffOnly.id]);
  }, 120_000);
});
