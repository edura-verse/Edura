import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { buildWorld, made, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;
let guardianOfS1: string;

const open = (cookie: string, toUserId: string, body = 'Hello') =>
  h.call('POST', '/messages/threads', cookie, { toUserId, body });
const threads = (cookie: string) =>
  made<{ id: string; with: { id: string; name: string }; last: string | null; unread: number }[]>(
    h.call('GET', '/messages/threads', cookie),
  );
const thread = (cookie: string, id: string) =>
  made<{ with: { id: string }; messages: { mine: boolean; body: string }[] }>(
    h.call('GET', `/messages/threads/${id}`, cookie),
  );
const recipients = (cookie: string, q = '') =>
  made<{ id: string; name: string; kind: string }[]>(
    h.call('GET', `/messages/recipients?q=${q}`, cookie),
  );
const uidOf = async (cookie: string) =>
  (await made<{ userId: string }>(h.call('GET', '/auth/me', cookie))).userId;
const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform(
    { actor: 'test', action: 'test.fixture', reason: 'message tests' },
    fn,
  ) as Promise<T>;

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  WB = await buildWorld(h, h.adminB, h.B.slug);
  guardianOfS1 = await uidOf(W.s1.guardianCookie);
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('who may write to whom', () => {
  it('allows staff with staff, teachers with their students and their students’ guardians', async () => {
    expect((await open(W.teacher.cookie, W.otherTeacher.userId)).statusCode).toBe(201);
    expect((await open(W.otherTeacher.cookie, W.teacher.userId)).statusCode).toBe(201);
    expect((await open(W.s1.cookie, W.teacher.userId)).statusCode).toBe(201); // a student writes to their teacher
    expect((await open(W.teacher.cookie, W.s2.userId)).statusCode).toBe(201);
    expect((await open(W.teacher.cookie, guardianOfS1)).statusCode).toBe(201);
    expect((await open(W.s1.guardianCookie, W.teacher.userId)).statusCode).toBe(201); // and the guardian writes back
    expect((await open(h.adminA, W.outsider.userId)).statusCode).toBe(201); // staff who manage people may write to anyone
  });

  it('never lets students, or guardians, write to each other, or reach people they have no tie to', async () => {
    const outsiderGuardian = await uidOf(W.outsider.guardianCookie);
    for (const [who, cookie, to] of [
      ['a student to a student', W.s1.cookie, W.s2.userId],
      ['a student to a guardian', W.s1.cookie, guardianOfS1],
      ['a guardian to a student', W.s1.guardianCookie, W.s2.userId],
      ['a guardian to a guardian', W.s1.guardianCookie, outsiderGuardian],
      ['a student to a teacher who does not teach them', W.outsider.cookie, W.teacher.userId],
      ['a student to another teacher', W.s1.cookie, W.otherTeacher.userId],
      ['a teacher to a student they do not teach', W.teacher.cookie, W.outsider.userId],
      ['a teacher to someone in another school', W.teacher.cookie, WB.teacher.userId],
      ['a student to someone in another school', W.s1.cookie, WB.s1.userId],
      ['someone to themselves', W.s1.cookie, W.s1.userId],
    ] as const) {
      expect((await open(cookie, to)).statusCode, who).toBe(403);
    }
  });

  it('lists only the people I may write to', async () => {
    expect((await recipients(W.s1.cookie)).map((r) => r.id)).toEqual([W.teacher.userId]);
    expect((await recipients(W.outsider.cookie)).length).toBe(0);
    expect((await recipients(W.s1.guardianCookie)).map((r) => r.id)).toEqual([W.teacher.userId]);
    const t = await recipients(W.teacher.cookie);
    expect(
      t
        .filter((r) => r.kind === 'student')
        .map((r) => r.id)
        .sort(),
    ).toEqual([W.s1.userId, W.s2.userId].sort());
    expect(t.some((r) => r.id === W.outsider.userId)).toBe(false); // does not teach them
    expect(t.some((r) => r.id === WB.teacher.userId)).toBe(false);
    expect(t.some((r) => r.id === W.otherTeacher.userId && r.kind === 'staff')).toBe(true);
    expect((await recipients(W.teacher.cookie, 'zzz-no-one')).length).toBe(0);
    const all = await recipients(h.adminA);
    expect(all.some((r) => r.id === W.outsider.userId)).toBe(true);
    expect(all.some((r) => r.id === WB.s1.userId)).toBe(false);
  });
});

describe('a conversation', () => {
  let id: string;
  it('is one thread per pair, shows unread to the other person, and clears when read', async () => {
    const first = await made<{ id: string }>(
      open(W.s2.cookie, W.teacher.userId, 'Sir, a question'),
    );
    id = first.id;
    expect(
      (await made<{ id: string }>(open(W.s2.cookie, W.teacher.userId, 'Another thing'))).id,
    ).toBe(id); // the same thread
    expect((await made<{ id: string }>(open(W.teacher.cookie, W.s2.userId, 'Yes?'))).id).toBe(id); // from either side
    const mine = (await threads(W.teacher.cookie)).find((t) => t.id === id);
    expect(mine).toMatchObject({ with: { id: W.s2.userId }, last: 'Yes?' });
    expect((await threads(W.s2.cookie)).find((t) => t.id === id)?.unread).toBe(1); // the teacher's reply
    const read = await thread(W.s2.cookie, id);
    // The two had already exchanged a greeting; the newest three are this conversation.
    expect(read.messages.slice(-3).map((x) => [x.mine, x.body])).toEqual([
      [true, 'Sir, a question'],
      [true, 'Another thing'],
      [false, 'Yes?'],
    ]);

    expect((await threads(W.s2.cookie)).find((t) => t.id === id)?.unread).toBe(0);
    expect((await threads(W.teacher.cookie)).find((t) => t.id === id)?.unread).toBe(0);
  });

  it('sends later messages, notifies the recipient with a link, and checks the message', async () => {
    const send = (cookie: string, body: unknown) =>
      h.call('POST', `/messages/threads/${id}/messages`, cookie, { body });
    const before = (
      await made<{ kind: string }[]>(
        h.call('GET', '/communications/notifications', W.teacher.cookie),
      )
    ).length;
    expect((await send(W.s2.cookie, 'Thank you')).statusCode).toBe(204);
    const inbox = await made<{ kind: string; link: string | null; title: string }[]>(
      h.call('GET', '/communications/notifications', W.teacher.cookie),
    );
    expect(inbox.length).toBe(before + 1);
    expect(inbox[0]).toMatchObject({ kind: 'message', link: `/messages/${id}` });
    expect((await threads(W.teacher.cookie)).find((t) => t.id === id)?.unread).toBe(1);
    expect((await send(W.s2.cookie, '   ')).statusCode).toBe(400);
    expect((await send(W.s2.cookie, 'x'.repeat(4001))).statusCode).toBe(400);
    expect(
      (await h.call('POST', '/messages/threads', W.s2.cookie, { toUserId: W.teacher.userId }))
        .statusCode,
    ).toBe(400);
  });

  it('stops new messages once the link between them ends, but keeps the history readable', async () => {
    await asPlatform((tx) =>
      tx.execute(sql`delete from enrollments where student_user_id = ${W.s2.userId}`),
    );
    expect(
      (
        await h.call('POST', `/messages/threads/${id}/messages`, W.teacher.cookie, {
          body: 'Still there?',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await h.call('POST', `/messages/threads/${id}/messages`, W.s2.cookie, { body: 'Hello?' }))
        .statusCode,
    ).toBe(403);
    expect((await thread(W.teacher.cookie, id)).messages.length).toBeGreaterThan(3);
    expect((await thread(W.s2.cookie, id)).messages.length).toBeGreaterThan(3);
  });
});

describe('privacy', () => {
  let id: string;
  beforeAll(async () => {
    id = (await made<{ id: string }>(open(W.s1.cookie, W.teacher.userId, 'A private word'))).id;
  });

  it('keeps a conversation from everyone except its two people, including administrators', async () => {
    for (const [who, cookie] of [
      ['another student', W.outsider.cookie],
      ['another teacher', W.otherTeacher.cookie],
      ['the student’s guardian', W.s1.guardianCookie],
      ['an administrator', h.adminA],
      ['another school’s teacher', WB.teacher.cookie],
    ] as const) {
      expect((await h.call('GET', `/messages/threads/${id}`, cookie)).statusCode, who).toBe(404);
      expect(
        (await h.call('POST', `/messages/threads/${id}/messages`, cookie, { body: 'butting in' }))
          .statusCode,
        who,
      ).toBe(404);
      expect(
        (await threads(cookie)).some((t) => t.id === id),
        who,
      ).toBe(false);
    }
    expect(
      (
        await h.app.inject({
          method: 'GET',
          url: `/v1/messages/threads/${id}`,
          headers: { origin: 'http://localhost:3000' },
        })
      ).statusCode,
    ).toBe(401);
  });

  it('is enforced by the database: no query run as the application can read another person’s messages', async () => {
    const stranger = await h.student(h.adminA); // takes part in no conversation at all
    const count = (userId: string, table: 'dm_threads' | 'dm_messages' | 'dm_reads') =>
      h.db.withTenant(
        { tenantId: h.A.institutionId, actorUserId: userId, campus: { campusId: h.A.campusId } },
        async (tx) =>
          (
            await tx.execute<{ n: number }>(
              sql.raw(
                `select count(*)::int as n from ${table} where ${table === 'dm_threads' ? 'id' : 'thread_id'} = '${id}'`,
              ),
            )
          ).rows[0]?.n ?? 0,
      );
    for (const t of ['dm_threads', 'dm_messages', 'dm_reads'] as const) {
      expect(await count(W.s1.userId, t), `${t} for a participant`).toBeGreaterThan(0);
      for (const [who, uid] of [
        ['a stranger', stranger.userId],
        ['another student', W.outsider.userId],
        ['the guardian', guardianOfS1],
        ['another teacher', W.otherTeacher.userId],
      ] as const) {
        expect(await count(uid, t), `${t} for ${who}`).toBe(0);
      }
    }
    expect(await count(W.teacher.userId, 'dm_messages')).toBeGreaterThan(0);
    // And a stranger cannot write into someone else's thread even if a query tried to.
    await expect(
      h.db.withTenant(
        {
          tenantId: h.A.institutionId,
          actorUserId: W.outsider.userId,
          campus: { campusId: h.A.campusId },
        },
        (tx) =>
          tx.execute(
            sql`insert into dm_messages (institution_id, thread_id, sender_user_id, body) values (${h.A.institutionId}, ${id}, ${W.outsider.userId}, 'forged')`,
          ),
      ),
    ).rejects.toThrow();
    // Nor impersonate a participant.
    await expect(
      h.db.withTenant(
        {
          tenantId: h.A.institutionId,
          actorUserId: W.s1.userId,
          campus: { campusId: h.A.campusId },
        },
        (tx) =>
          tx.execute(
            sql`insert into dm_messages (institution_id, thread_id, sender_user_id, body) values (${h.A.institutionId}, ${id}, ${W.teacher.userId}, 'in their name')`,
          ),
      ),
    ).rejects.toThrow();
    // Another school's tenant context sees nothing at all.
    const other = await h.db.withTenant(
      {
        tenantId: h.B.institutionId,
        actorUserId: WB.s1.userId,
        campus: { campusId: h.B.campusId },
      },
      async (tx) =>
        (await tx.execute<{ n: number }>(sql`select count(*)::int as n from dm_messages`)).rows[0]
          ?.n,
    );
    expect(other).toBe(0);
  });
});
