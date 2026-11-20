import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { buildWorld, made, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;
let general: string;

interface Channel {
  id: string;
  title: string;
  courseId: string;
  unread: number;
  posts: number;
}
interface Post {
  id: string;
  title: string;
  body: string;
  author: { id: string; staff: boolean; you: boolean };
  reactions: Record<string, { count: number; mine: boolean }>;
  replies: { id: string; body: string; accepted: boolean; author: { staff: boolean } }[];
}
const channels = (cookie: string) =>
  made<Channel[]>(h.call('GET', '/discussions/channels', cookie));
const view = (cookie: string, id = general) =>
  made<{ posts: Post[]; moderator: boolean }>(h.call('GET', `/discussions/channels/${id}`, cookie));
const topic = (cookie: string, title: string, body = 'Details here') =>
  made<{ id: string }>(
    h.call('POST', `/discussions/channels/${general}/posts`, cookie, { title, body }),
  );
const reply = (cookie: string, parentId: string, body = 'An answer') =>
  made<{ id: string }>(
    h.call('POST', `/discussions/channels/${general}/posts`, cookie, { parentId, body }),
  );
const inbox = async (cookie: string) =>
  made<{ kind: string; link: string | null; title: string }[]>(
    h.call('GET', '/communications/notifications', cookie),
  );
const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform(
    { actor: 'test', action: 'test.fixture', reason: 'discussion tests' },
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
  general = (await channels(W.teacher.cookie)).find((c) => c.courseId === W.course.id)
    ?.id as string;
}, 240_000);
afterAll(async () => {
  await h.close();
});

describe('channels', () => {
  it('gives every course a General channel for its people, and nobody else', async () => {
    expect(general).toBeTruthy();
    expect((await channels(W.s1.cookie)).map((c) => c.id)).toEqual([general]);
    expect((await channels(W.outsider.cookie)).length).toBe(0); // enrolled in nothing
    expect((await channels(W.otherTeacher.cookie)).length).toBe(0); // teaches nothing
    expect((await channels(h.adminA)).map((c) => c.id)).toContain(general);
    expect((await channels(WB.s1.cookie)).map((c) => c.id)).not.toContain(general);
    expect((await h.call('GET', '/discussions/channels', W.s1.guardianCookie)).statusCode).toBe(
      403,
    );
    expect(
      (
        await h.app.inject({
          method: 'GET',
          url: '/v1/discussions/channels',
          headers: { origin: 'http://localhost:3000' },
        })
      ).statusCode,
    ).toBe(401);
  });

  it('lets a course’s teacher open another channel, not students or other teachers', async () => {
    const mk = (cookie: string, courseId = W.course.id) =>
      h.call('POST', `/discussions/courses/${courseId}/channels`, cookie, {
        title: 'Homework help',
      });
    expect((await mk(W.s1.cookie)).statusCode).toBe(403);
    expect((await mk(W.otherTeacher.cookie)).statusCode).toBe(404);
    expect((await mk(WB.teacher.cookie)).statusCode).toBe(404);
    expect((await mk(W.teacher.cookie)).statusCode).toBe(201);
    expect((await channels(W.s2.cookie)).map((c) => c.title).sort()).toEqual([
      'General',
      'Homework help',
    ]);
  });
});

describe('topics, replies and who hears about them', () => {
  it('needs a title for a topic, keeps replies one level deep and ties them to their topic', async () => {
    const post = (cookie: string, body: Record<string, unknown>) =>
      h.call('POST', `/discussions/channels/${general}/posts`, cookie, body);
    expect((await post(W.s1.cookie, { body: 'no title' })).statusCode).toBe(400);
    expect((await post(W.s1.cookie, { title: 'x', body: 'short title' })).statusCode).toBe(400);
    expect((await post(W.s1.cookie, { title: 'Fine', body: '  ' })).statusCode).toBe(400);
    const t = await topic(W.s1.cookie, 'Fractions help');
    const r = await reply(W.teacher.cookie, t.id);
    expect((await post(W.s2.cookie, { parentId: r.id, body: 'reply to a reply' })).statusCode).toBe(
      400,
    );
    expect(
      (await post(W.s2.cookie, { parentId: '00000000-0000-4000-8000-000000000000', body: 'x' }))
        .statusCode,
    ).toBe(400);
    const posts = (await view(W.s1.cookie)).posts;
    const mine = posts.find((p) => p.id === t.id);
    expect(mine?.replies[0]).toMatchObject({ body: 'An answer', author: { staff: true } });
    expect(mine?.author).toMatchObject({ staff: false, you: true });
  });

  it('tells a teacher about a student’s topic, a student about a reply, and the class about a teacher’s topic', async () => {
    const before = (await inbox(W.teacher.cookie)).length;
    const t = await topic(W.s2.cookie, 'Question about homework');
    const teacherInbox = await inbox(W.teacher.cookie);
    expect(teacherInbox.length).toBe(before + 1);
    expect(
      teacherInbox.some((n) => n.kind === 'discussion' && n.link === `/discussions/${general}`),
    ).toBe(true);
    const s2Before = (await inbox(W.s2.cookie)).length;
    const bystanderBefore = (await inbox(W.s1.cookie)).length;
    await reply(W.teacher.cookie, t.id);
    expect((await inbox(W.s2.cookie)).length).toBe(s2Before + 1); // the topic's author
    expect((await inbox(W.s1.cookie)).length).toBe(bystanderBefore); // a bystander hears nothing
    await topic(W.teacher.cookie, 'Test on Friday');
    expect((await inbox(W.s1.cookie)).some((n) => n.title.includes('Test on Friday'))).toBe(true);
    expect((await inbox(W.outsider.cookie)).some((n) => n.kind === 'discussion')).toBe(false);
  });

  it('counts unread posts per person, never my own, and clears them when I read', async () => {
    const before = (await channels(W.s1.cookie)).find((c) => c.id === general)?.unread ?? 0;
    await topic(W.s2.cookie, 'Unread test');
    expect(
      ((await channels(W.s1.cookie)).find((c) => c.id === general)?.unread ?? 0) - before,
    ).toBe(1);
    expect(
      (await h.call('POST', `/discussions/channels/${general}/read`, W.s1.cookie)).statusCode,
    ).toBe(204);
    expect((await channels(W.s1.cookie)).find((c) => c.id === general)?.unread).toBe(0);
    await topic(W.s1.cookie, 'My own post');
    expect((await channels(W.s1.cookie)).find((c) => c.id === general)?.unread).toBe(0); // my post is not unread to me
    expect(
      (await channels(W.s2.cookie)).find((c) => c.id === general)?.unread ?? 0,
    ).toBeGreaterThan(0);
  });
});

describe('reactions and accepted answers', () => {
  it('toggles a reaction and counts them per kind', async () => {
    const t = await topic(W.s1.cookie, 'React to me');
    const react = (cookie: string, kind = 'like') =>
      made<{ reacted: boolean }>(
        h.call('POST', `/discussions/posts/${t.id}/react`, cookie, { kind }),
      );
    expect((await react(W.s2.cookie)).reacted).toBe(true);
    await react(W.teacher.cookie);
    await react(W.s2.cookie, 'helpful');
    let p = (await view(W.s1.cookie)).posts.find((x) => x.id === t.id);
    expect(p?.reactions.like).toEqual({ count: 2, mine: false });
    expect(p?.reactions.helpful).toEqual({ count: 1, mine: false });
    expect((await react(W.s2.cookie)).reacted).toBe(false); // second press takes it back
    p = (await view(W.s2.cookie)).posts.find((x) => x.id === t.id);
    expect(p?.reactions.like).toEqual({ count: 1, mine: false });
    expect(p?.reactions.helpful?.mine).toBe(true);
    expect(
      (await h.call('POST', `/discussions/posts/${t.id}/react`, W.s1.cookie, { kind: 'love' }))
        .statusCode,
    ).toBe(400);
  });

  it('lets the topic’s author or a teacher choose one reply as the answer', async () => {
    const t = await topic(W.s1.cookie, 'Which is right?');
    const r1 = await reply(W.s2.cookie, t.id, 'Maybe A');
    const r2 = await reply(W.teacher.cookie, t.id, 'It is B');
    const accept = (cookie: string, id: string) =>
      h.call('POST', `/discussions/posts/${id}/accept`, cookie);
    expect((await accept(W.s2.cookie, r1.id)).statusCode).toBe(404); // not their topic
    expect((await accept(W.s1.cookie, t.id)).statusCode).toBe(400); // a topic cannot be the answer
    expect((await made<{ accepted: boolean }>(accept(W.s1.cookie, r1.id))).accepted).toBe(true);
    await made(accept(W.teacher.cookie, r2.id)); // choosing another replaces the first
    const replies = (await view(W.s1.cookie)).posts.find((p) => p.id === t.id)?.replies ?? [];
    expect(replies.map((r) => r.accepted)).toEqual([false, true]);
    expect((await made<{ accepted: boolean }>(accept(W.s1.cookie, r2.id))).accepted).toBe(false); // pressing again undoes it
  });
});

describe('removing posts', () => {
  it('lets an author remove their own post, a teacher moderate, and nobody else', async () => {
    const t = await topic(W.s1.cookie, 'To be removed');
    await reply(W.s2.cookie, t.id);
    expect((await h.call('DELETE', `/discussions/posts/${t.id}`, W.s2.cookie)).statusCode).toBe(
      404,
    ); // not mine
    expect(
      (await h.call('DELETE', `/discussions/posts/${t.id}`, W.outsider.cookie)).statusCode,
    ).toBe(404);
    expect((await h.call('DELETE', `/discussions/posts/${t.id}`, W.s1.cookie)).statusCode).toBe(
      204,
    );
    expect((await view(W.s1.cookie)).posts.some((p) => p.id === t.id)).toBe(false);

    const t2 = await topic(W.s2.cookie, 'Moderate me');
    expect(
      (await h.call('DELETE', `/discussions/posts/${t2.id}`, W.otherTeacher.cookie)).statusCode,
    ).toBe(404);
    expect(
      (await h.call('DELETE', `/discussions/posts/${t2.id}`, W.teacher.cookie)).statusCode,
    ).toBe(204);
    const audit = await asPlatform<{ rows: { n: number }[] }>((tx) =>
      tx.execute(
        sql`select count(*)::int as n from audit_log where action = 'discussion.post_removed' and institution_id = ${h.A.institutionId}`,
      ),
    );
    expect(audit.rows[0]?.n).toBe(1); // only the moderation is audited, not an author tidying up
  });
});

describe('who may take part', () => {
  it('keeps everyone outside the course out, in every way', async () => {
    const t = await topic(W.s1.cookie, 'Private to the course');
    const calls = (cookie: string) => [
      h.call('GET', `/discussions/channels/${general}`, cookie),
      h.call('POST', `/discussions/channels/${general}/posts`, cookie, {
        title: 'Intruder',
        body: 'hello',
      }),
      h.call('POST', `/discussions/channels/${general}/read`, cookie),
      h.call('POST', `/discussions/posts/${t.id}/react`, cookie, { kind: 'like' }),
      h.call('POST', `/discussions/posts/${t.id}/accept`, cookie),
      h.call('DELETE', `/discussions/posts/${t.id}`, cookie),
    ];
    for (const [who, cookie] of [
      ['a student not in the course', W.outsider.cookie],
      ['another teacher', W.otherTeacher.cookie],
      ['another school’s teacher', WB.teacher.cookie],
      ['another school’s student', WB.s1.cookie],
    ] as const) {
      for (const r of await Promise.all(calls(cookie))) expect(r.statusCode, who).toBe(404);
    }
    for (const r of await Promise.all(calls(W.s1.guardianCookie)))
      expect(r.statusCode, 'a guardian').toBe(403);
  });
});
