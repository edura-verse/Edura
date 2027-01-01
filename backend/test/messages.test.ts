import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Tx } from '../src/platform/db/db.js';
import { harness, uniq } from './harness.js';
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
  made<{ with: { id: string }; canSend: boolean; messages: { mine: boolean; body: string }[] }>(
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
  it('allows teachers with their students, their students’ guardians and their administrators', async () => {
    expect((await open(W.s1.cookie, W.teacher.userId)).statusCode).toBe(201); // a student writes to their teacher
    expect((await open(W.teacher.cookie, W.s2.userId)).statusCode).toBe(201);
    expect((await open(W.teacher.cookie, guardianOfS1)).statusCode).toBe(201);
    expect((await open(W.s1.guardianCookie, W.teacher.userId)).statusCode).toBe(201); // and the guardian writes back
    expect((await open(h.adminA, W.outsider.userId)).statusCode).toBe(201); // the super admin may write to anyone
    expect((await open(h.adminA, W.otherTeacher.userId)).statusCode).toBe(201);
    // The Owner runs every campus, so a teacher can reach them as their campus administrator.
    expect((await open(W.teacher.cookie, h.A.ownerUserId)).statusCode).toBe(201);
  });

  it('lets someone reply to a chat they could not have started', async () => {
    const owner = h.A.ownerUserId;
    expect((await open(W.s2.cookie, owner)).statusCode).toBe(403); // a student never starts it
    const { id } = await made<{ id: string }>(open(h.adminA, W.s2.userId, 'Please see me'));
    expect(
      (await h.call('POST', `/messages/threads/${id}/messages`, W.s2.cookie, { body: 'Yes sir' }))
        .statusCode,
    ).toBe(204);
    expect((await open(W.s2.cookie, owner, 'And again')).statusCode).toBe(201); // same chat
    expect((await thread(W.s2.cookie, id)).canSend).toBe(true);
  });

  it('never lets students, or guardians, write to each other, or reach people they have no tie to', async () => {
    const outsiderGuardian = await uidOf(W.outsider.guardianCookie);
    const ownerA = h.A.ownerUserId;
    for (const [who, cookie, to] of [
      ['a student to a student', W.s1.cookie, W.s2.userId],
      ['a student to a guardian', W.s1.cookie, guardianOfS1],
      ['a guardian to a student', W.s1.guardianCookie, W.s2.userId],
      ['a guardian to a guardian', W.s1.guardianCookie, outsiderGuardian],
      ['a student to a teacher who does not teach them', W.outsider.cookie, W.teacher.userId],
      ['a student to another teacher', W.s1.cookie, W.otherTeacher.userId],
      ['a teacher to a student they do not teach', W.teacher.cookie, W.outsider.userId],
      ['a teacher to another teacher', W.teacher.cookie, W.otherTeacher.userId],
      ['a teacher to someone in another school', W.teacher.cookie, WB.teacher.userId],
      ['a guardian to the super admin', W.s1.guardianCookie, ownerA],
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
    expect(t.some((r) => r.id === W.otherTeacher.userId)).toBe(false); // teachers do not chat with teachers
    expect(t.some((r) => r.id === h.A.ownerUserId)).toBe(true); // their administrator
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

describe('a chat the rules no longer allow', () => {
  it('stays readable but nobody can write in it', async () => {
    // Teacher-to-teacher chats were allowed before the 2026-11-25 rules.
    const [x, y] = [W.teacher.userId, W.otherTeacher.userId].sort();
    const id = await asPlatform<string>(async (tx) => {
      await tx.execute(
        sql`insert into dm_threads (institution_id, user_a, user_b) values (${h.A.institutionId}, ${x}, ${y}) on conflict do nothing`,
      );
      const [t] = (
        await tx.execute<{ id: string }>(
          sql`select id from dm_threads where user_a = ${x} and user_b = ${y}`,
        )
      ).rows;
      await tx.execute(
        sql`insert into dm_messages (institution_id, thread_id, sender_user_id, body) values (${h.A.institutionId}, ${t?.id}, ${W.teacher.userId}, 'From the old days')`,
      );
      return t?.id;
    });
    const t = await thread(W.otherTeacher.cookie, id);
    expect(t.canSend).toBe(false);
    expect(t.messages.map((m) => m.body)).toEqual(['From the old days']);
    expect(
      (
        await h.call('POST', `/messages/threads/${id}/messages`, W.otherTeacher.cookie, {
          body: 'Hi',
        })
      ).statusCode,
    ).toBe(403);
    expect((await open(W.teacher.cookie, W.otherTeacher.userId)).statusCode).toBe(403);
  });
});

describe('campus administrators, messages to a role, and super admin review', () => {
  let north: string;
  let cadmin: { userId: string; cookie: string };
  let nTeacher: { userId: string; cookie: string };
  let sid: string;
  const options = (cookie: string) =>
    made<{ roles: { id: string; name: string }[]; campuses: { id: string }[] }>(
      h.call('GET', '/messages/broadcast/options', cookie),
    );
  const unread = async (cookie: string) =>
    (await made<{ count: number }>(h.call('GET', '/messages/unread', cookie))).count;
  const review = <T = { id: string; snippet: string | null }[]>(qs: string, cookie = h.adminA) =>
    made<T>(h.call('GET', `/messages/review${qs}`, cookie));
  const staffId = async (email: string) =>
    (
      await made<{ email: string; userId: string }[]>(h.call('GET', '/people/staff', h.adminA))
    ).find((s) => s.email === email)?.userId as string;

  beforeAll(async () => {
    north = (
      await made<{ id: string }>(
        h.call('POST', '/campuses', h.adminA, { name: 'North campus', code: `north-${uniq()}` }),
      )
    ).id;
    const email = `ca-${uniq()}@example.test`;
    const a = await made<{ tempPassword: string }>(
      h.call('POST', `/campuses/${north}/administrators`, h.adminA, { name: 'North Admin', email }),
    );
    cadmin = { userId: await staffId(email), cookie: await h.signIn({ email }, a.tempPassword) };
    const temail = `nt-${uniq()}@example.test`;
    const t = await made<{ tempPassword: string }>(
      h.call('POST', '/people/teachers', h.adminA, {
        name: 'North Teacher',
        email: temail,
        campusId: north,
        details: { salaryMinor: 100000 },
      }),
    );
    nTeacher = {
      userId: await staffId(temail),
      cookie: await h.signIn({ email: temail }, t.tempPassword),
    };
    sid = (
      await made<{ id: string }>(
        open(W.s1.cookie, W.teacher.userId, 'Meet me behind the canteen with the money'),
      )
    ).id;
  }, 120_000);

  it('lets an administrator write to their own campus and the Owner, and nobody else', async () => {
    expect((await open(cadmin.cookie, nTeacher.userId)).statusCode).toBe(201);
    expect((await open(nTeacher.cookie, cadmin.userId)).statusCode).toBe(201); // to their own administrator
    expect((await open(cadmin.cookie, h.A.ownerUserId)).statusCode).toBe(201);
    for (const [who, cookie, to] of [
      ['an administrator to another campus’s student', cadmin.cookie, W.s1.userId],
      ['an administrator to another campus’s teacher', cadmin.cookie, W.teacher.userId],
      ['a teacher to another campus’s administrator', W.teacher.cookie, cadmin.userId],
      ['a teacher to a teacher on another campus', nTeacher.cookie, W.teacher.userId],
    ] as const) {
      expect((await open(cookie, to)).statusCode, who).toBe(403);
    }
    const r = (await recipients(cadmin.cookie)).map((x) => x.id);
    expect(r).toEqual(expect.arrayContaining([nTeacher.userId, h.A.ownerUserId]));
    expect(r).not.toContain(W.s1.userId);
  });

  it('sends one message to everyone with a role, each in their own private chat', async () => {
    const o = await options(cadmin.cookie);
    expect(o.campuses.map((c) => c.id)).toEqual([north]);
    const teacherRole = o.roles.find((x) => x.name === 'Teacher')?.id;
    const before = await unread(nTeacher.cookie);
    expect(
      await made(
        h.call('POST', '/messages/broadcast', cadmin.cookie, {
          roleId: teacherRole,
          body: 'Staff meeting at 2',
        }),
      ),
    ).toEqual({ sent: 1 }); // only the teacher on their campus
    expect(await unread(nTeacher.cookie)).toBe(before + 1);
    expect(
      (
        await h.call('POST', '/messages/broadcast', cadmin.cookie, {
          roleId: teacherRole,
          campusId: h.A.campusId,
          body: 'Not my campus',
        })
      ).statusCode,
    ).toBe(403);

    const studentRole = (await options(h.adminA)).roles.find((x) => x.name === 'Student')?.id;
    const s1Before = await unread(W.s1.cookie);
    const { sent } = await made<{ sent: number }>(
      h.call('POST', '/messages/broadcast', h.adminA, {
        roleId: studentRole,
        body: 'School is closed tomorrow',
      }),
    );
    expect(sent).toBeGreaterThanOrEqual(3);
    expect(await unread(W.s1.cookie)).toBe(s1Before + 1);
    expect(
      (await threads(W.s1.cookie)).some(
        (t) => t.with.id === h.A.ownerUserId && t.last === 'School is closed tomorrow',
      ),
    ).toBe(true);
    expect(await unread(WB.s1.cookie)).toBe(0); // another school is never reached

    // A teacher has no whole-school choices: only their own classes and lists.
    expect(await options(W.teacher.cookie)).toMatchObject({
      everyone: false,
      roles: [],
      campuses: [],
      years: [],
    });
    expect(
      (
        await h.call('POST', '/messages/broadcast', W.teacher.cookie, {
          roleId: studentRole,
          body: 'hi',
        })
      ).statusCode,
    ).toBe(403);
  });

  it('is reviewed by the super admin only', async () => {
    for (const [who, cookie] of [
      ['a campus administrator', cadmin.cookie],
      ['a teacher', W.teacher.cookie],
      ['a student', W.s1.cookie],
    ] as const) {
      expect((await h.call('GET', '/messages/review', cookie)).statusCode, who).toBe(403);
      expect((await h.call('GET', `/messages/review/${sid}`, cookie)).statusCode, who).toBe(403);
    }
  });

  it('finds chats by words, person, role, campus and date', async () => {
    const hit = await review('?q=CANTEEN');
    expect(hit.map((x) => x.id)).toEqual([sid]);
    expect(hit[0]?.snippet).toContain('canteen');
    const roles = (await options(h.adminA)).roles;
    const role = (n: string) => roles.find((x) => x.name === n)?.id;
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
    for (const [qs, found] of [
      ['&person=Kid', true],
      ['&person=nobody-at-all', false],
      [`&roleId=${role('Student')}`, true],
      [`&roleId=${role('Guardian')}`, false],
      [`&campusId=${h.A.campusId}`, true],
      [`&campusId=${north}`, false],
      [`&from=${today}&to=${today}`, true],
      ['&to=2001-01-01', false],
      ['&roleId=', true], // an empty filter is ignored
    ] as const) {
      expect((await review(`?q=canteen${qs}`)).length, qs).toBe(found ? 1 : 0);
    }
    expect((await h.call('GET', '/messages/review?from=yesterday', h.adminA)).statusCode).toBe(400);
    // Audit fix: 1-2 letters cannot use the search index and would scan every message.
    expect((await h.call('GET', '/messages/review?q=zq', h.adminA)).statusCode).toBe(400);
  });

  it('opens a whole chat without marking it read, and records every look in the audit log', async () => {
    const before = (await threads(W.teacher.cookie)).find((t) => t.id === sid)?.unread;
    expect(before).toBeGreaterThan(0);
    const full = await review<{
      people: { id: string }[];
      messages: { sender: string; body: string }[];
    }>(`/${sid}`);
    expect(full.people.map((p) => p.id).sort()).toEqual([W.s1.userId, W.teacher.userId].sort());
    expect(full.messages.some((m) => m.sender === W.s1.userId && m.body.includes('canteen'))).toBe(
      true,
    );
    expect((await threads(W.teacher.cookie)).find((t) => t.id === sid)?.unread).toBe(before);
    expect((await h.call('GET', `/messages/review/${WB.s1.userId}`, h.adminA)).statusCode).toBe(
      404,
    );
    const audit = await asPlatform<{ action: string; entity_id: string | null }[]>(
      async (tx) =>
        (
          await tx.execute(
            sql`select action, entity_id from audit_log where institution_id = ${h.A.institutionId} and action like 'messages.review.%'`,
          )
        ).rows,
    );
    expect(audit.some((x) => x.action === 'messages.review.open' && x.entity_id === sid)).toBe(
      true,
    );
    expect(audit.filter((x) => x.action === 'messages.review.search').length).toBeGreaterThan(5);
  });

  it('is enforced by the database: review mode reads but never writes, and no message can be changed', async () => {
    const as = <T>(userId: string, reviewing: boolean, fn: (tx: Tx) => Promise<T>) =>
      h.db.withTenant(
        { tenantId: h.A.institutionId, actorUserId: userId, campus: { campusId: h.A.campusId } },
        async (tx) => {
          if (reviewing) await tx.execute(sql`select set_config('app.dm_review', 'on', true)`);
          return fn(tx);
        },
      );
    const count = (tx: Tx) =>
      tx
        .execute<{ n: number }>(
          sql`select count(*)::int as n from dm_messages where thread_id = ${sid}`,
        )
        .then((r) => r.rows[0]?.n ?? 0);
    expect(await as(W.outsider.userId, false, count)).toBe(0);
    expect(await as(W.outsider.userId, true, count)).toBeGreaterThan(0);
    await expect(
      as(W.outsider.userId, true, (tx) =>
        tx.execute(
          sql`insert into dm_messages (institution_id, thread_id, sender_user_id, body) values (${h.A.institutionId}, ${sid}, ${W.outsider.userId}, 'forged')`,
        ),
      ),
    ).rejects.toThrow();
    for (const q of [
      sql`update dm_messages set body = 'changed' where thread_id = ${sid}`,
      sql`delete from dm_messages where thread_id = ${sid}`,
      sql`delete from dm_threads where id = ${sid}`,
    ]) {
      await expect(as(W.s1.userId, false, (tx) => tx.execute(q))).rejects.toThrow();
    }
  });
});
