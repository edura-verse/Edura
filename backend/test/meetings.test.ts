import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MeetingsService } from '../src/modules/meetings/application/meetings.service.js';
import { RecordingsService } from '../src/modules/meetings/application/recordings.service.js';
import { Sfu } from '../src/modules/meetings/application/sfu.js';
import { PASSWORD, seedTenant } from './fixtures.js';
import { harness } from './harness.js';
import { startMockS3 } from './mock-s3.js';
import { buildWorld, made, type World } from './quiz-world.js';

// Live Meetings over a real socket (the room is an event stream; inject cannot read one that never ends).
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;
let base: string;
let section: string;
let s3: Awaited<ReturnType<typeof startMockS3>>;
const streams: AbortController[] = [];
/** Calls the fake Cloudflare SFU received. */
const sfuCalls: { method: string; path: string; body: Record<string, unknown> }[] = [];

beforeAll(async () => {
  s3 = await startMockS3('ACCESS');
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
    CF_REALTIME_APP_ID: 'testapp0123456789abcdef',
    CF_REALTIME_APP_SECRET: 'test-secret-not-real-0123456789',
    R2_ACCESS_KEY_ID: 'ACCESS',
    R2_SECRET_ACCESS_KEY: 'SECRET',
    R2_ENDPOINT: s3.endpoint,
  });
  // A stand-in for rtc.live.cloudflare.com: records calls, answers like the real API.
  let n = 0;
  h.app.get(Sfu).fetch = async (url, init) => {
    const path = String(url).replace(/^.*\/apps\/[^/]+/, '');
    const body = JSON.parse(String(init?.body ?? '{}'));
    sfuCalls.push({ method: String(init?.method), path, body });
    const reply = (j: unknown, status = 200) =>
      new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
    if (path === '/sessions/new') return reply({ sessionId: `sess${++n}` }, 201);
    if (path.endsWith('/tracks/new')) {
      const tracks = body.tracks as { location: string; trackName: string; sessionId?: string }[];
      return tracks[0]?.location === 'local'
        ? reply({ sessionDescription: { type: 'answer', sdp: 'v=0 answer' }, tracks })
        : reply({
            requiresImmediateRenegotiation: true,
            sessionDescription: { type: 'offer', sdp: 'v=0 offer' },
            tracks: tracks.map((t, i) => ({ ...t, mid: String(10 + i) })),
          });
    }
    return reply({});
  };
  h.app.get(MeetingsService).graceMs = 300;
  await h.app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(h.app.getHttpServer().address() as { port: number }).port}/v1`;
  W = await buildWorld(h, h.adminA, h.A.slug);
  WB = await buildWorld(h, h.adminB, h.B.slug);
  section = (await audience(W.teacher.cookie)).classes[0]?.sectionId as string;
}, 300_000);
afterAll(async () => {
  for (const c of streams) c.abort();
  await h?.close();
  await s3?.close();
});

interface Audience {
  classes: { id: string; sectionId: string; studentIds: string[] }[];
  students: { userId: string }[];
}
const audience = (cookie: string) => made<Audience>(h.call('GET', '/meetings/audience', cookie));
const create = (cookie: string, body: Record<string, unknown>) =>
  h.call('POST', '/meetings', cookie, { title: 'Algebra', now: true, ...body });
const live = async (body: Record<string, unknown> = {}) =>
  (await made<{ id: string; joinCode: string; invited: number }>(
    create(W.teacher.cookie, { classIds: [W.klass.id], ...body }),
  )) as { id: string; joinCode: string; invited: number };
const host = (cookie: string, id: string, body: Record<string, unknown>) =>
  h.call('POST', `/meetings/${id}/host`, cookie, body);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform(
    { actor: 'test', action: 'test.fixture', reason: 'meeting tests' },
    fn,
  ) as Promise<T>;

/** One open room stream that keeps every event it receives. */
async function enter(cookie: string, id: string) {
  const c = new AbortController();
  streams.push(c);
  const res = await fetch(`${base}/meetings/${id}/stream`, {
    headers: { cookie },
    signal: c.signal,
  });
  const events: Record<string, unknown>[] = [];
  if (res.ok) {
    void (async () => {
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i = buf.indexOf('\n\n');
          while (i >= 0) {
            const line = buf
              .slice(0, i)
              .split('\n')
              .find((l) => l.startsWith('data: '));
            if (line) events.push(JSON.parse(line.slice(6)));
            buf = buf.slice(i + 2);
            i = buf.indexOf('\n\n');
          }
        }
      } catch {
        // aborted
      }
    })();
  }
  const waitFor = async (pred: (e: Record<string, unknown>) => boolean, ms = 4000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const e = events.find(pred);
      if (e) return e;
      await sleep(25);
    }
    throw new Error(`no matching event in ${JSON.stringify(events.map((e) => e.type))}`);
  };
  const room = () =>
    [...events].reverse().find((e) => e.type === 'room') as
      | {
          people: { userId: string; tracks: Record<string, string> }[];
          waiting?: { userId: string }[];
          you: { admitted: boolean };
        }
      | undefined;
  return { res, events, waitFor, room, leave: () => c.abort() };
}

const attendance = (meetingId: string, userId: string) =>
  asPlatform<{ joins: number; seconds: number; last_left_at: string | null; removed: boolean }[]>(
    async (tx) =>
      (
        await tx.execute(
          sql`select joins, seconds, last_left_at, removed from meeting_attendance where meeting_id = ${meetingId} and user_id = ${userId}`,
        )
      ).rows,
  );

const MiB5 = 5 * 1024 * 1024;
const startRec = (cookie: string, id: string) =>
  h.call('POST', `/meetings/${id}/recordings`, cookie);
const finishRec = (cookie: string, id: string, rid: string) =>
  h.call('POST', `/meetings/${id}/recordings/${rid}/complete`, cookie);
/** Plays the host's browser: asks for a part link, then PUTs the bytes straight to "R2". */
async function putPart(cookie: string, id: string, rid: string, n: number, body: Buffer) {
  const { url } = await made<{ url: string }>(
    h.call('POST', `/meetings/${id}/recordings/${rid}/part`, cookie, { n }),
  );
  expect(url).toContain('X-Amz-Expires=300');
  const r = await fetch(url, { method: 'PUT', body: new Uint8Array(body) });
  expect(r.status).toBe(200);
}
const recRow = async (rid: string) =>
  (
    await asPlatform<
      {
        status: string;
        bytes: string | null;
        expires_at: Date | null;
        stopped_at: Date | null;
        object_key: string;
      }[]
    >(
      async (tx) =>
        (
          await tx.execute(
            sql`select status, bytes, expires_at, stopped_at, object_key from meeting_recordings where id = ${rid}`,
          )
        ).rows,
    )
  )[0];
/** A live meeting with the teacher in the room and one finished recording (5 MiB + 4 bytes). */
async function recorded() {
  const m = await live();
  const t = await enter(W.teacher.cookie, m.id);
  await t.waitFor((e) => e.type === 'room');
  const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
  await putPart(W.teacher.cookie, m.id, rid, 1, Buffer.alloc(MiB5, 7));
  await putPart(W.teacher.cookie, m.id, rid, 2, Buffer.from('tail'));
  await made(finishRec(W.teacher.cookie, m.id, rid));
  return { m, rid, t };
}

describe('creating a meeting and choosing students', () => {
  it('offers a teacher only the classes they teach, with their students', async () => {
    const a = await audience(W.teacher.cookie);
    expect(a.classes.map((c) => c.id)).toEqual([W.klass.id]);
    expect(new Set(a.students.map((s) => s.userId))).toEqual(new Set([W.s1.userId, W.s2.userId]));
    expect((await audience(W.otherTeacher.cookie)).classes).toEqual([]);
    expect((await h.call('GET', '/meetings/audience', W.s1.cookie)).statusCode).toBe(403);
  });

  it('merges section, class and individual picks into one list without duplicates', async () => {
    const m = await live({ sectionIds: [section], studentIds: [W.s1.userId] });
    expect(m.invited).toBe(2);
    const rows = await asPlatform<{ n: number }[]>(
      async (tx) =>
        (
          await tx.execute(
            sql`select count(*)::int as n from meeting_invites where meeting_id = ${m.id}`,
          )
        ).rows,
    );
    expect(rows[0]?.n).toBe(2);
    // one invitation per student even though three picks reached s1
    const inbox = (
      await made<{ kind: string; link: string }[]>(
        h.call('GET', '/communications/notifications', W.s1.cookie),
      )
    ).filter((x) => x.link === `/meet/${m.joinCode}`);
    expect(inbox.length).toBe(1);
  });

  it('invites individual students only', async () => {
    const m = await live({ classIds: [], studentIds: [W.s2.userId] });
    expect(m.invited).toBe(1);
  });

  it("refuses classes and students the teacher does not teach, and other schools' classes", async () => {
    expect((await create(W.otherTeacher.cookie, { classIds: [W.klass.id] })).statusCode).toBe(404);
    expect((await create(W.teacher.cookie, { studentIds: [W.outsider.userId] })).statusCode).toBe(
      404,
    );
    expect((await create(W.teacher.cookie, { classIds: [WB.klass.id] })).statusCode).toBe(404);
    expect((await create(W.teacher.cookie, {})).statusCode).toBe(400);
    expect((await create(W.s1.cookie, { classIds: [W.klass.id] })).statusCode).toBe(403);
  });

  it('schedules for later, lists it for invited students only, and starts it', async () => {
    const startsAt = new Date(Date.now() + 3 * 3600_000).toISOString();
    const m = await made<{ id: string; joinCode: string }>(
      create(W.teacher.cookie, { now: false, startsAt, classIds: [W.klass.id] }),
    );
    const mine = await made<{ id: string; status: string }[]>(
      h.call('GET', '/meetings', W.s1.cookie),
    );
    expect(mine.find((x) => x.id === m.id)?.status).toBe('scheduled');
    expect(
      (await made<{ id: string }[]>(h.call('GET', '/meetings', W.outsider.cookie))).map(
        (x) => x.id,
      ),
    ).not.toContain(m.id);
    // not live yet: the room is closed
    expect((await enter(W.s1.cookie, m.id)).res.status).toBe(409);
    await made(h.call('POST', `/meetings/${m.id}/start`, W.teacher.cookie));
    const started = await made<{ title: string }[]>(
      h.call('GET', '/communications/notifications', W.s1.cookie),
    );
    expect(started.some((x) => x.title === 'Meeting started: Algebra')).toBe(true);
    const s = await enter(W.s1.cookie, m.id);
    expect(s.res.status).toBe(200);
    s.leave();
  });
});

describe('joining', () => {
  it('lets an invited student in, and nobody else whatever link they hold', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    expect(t.res.status).toBe(200);
    const s = await enter(W.s1.cookie, m.id);
    expect(s.res.status).toBe(200);
    await t.waitFor((e) => e.type === 'joined');
    expect((await h.call('GET', `/meetings/join/${m.joinCode}`, W.s1.cookie)).json()).toMatchObject(
      {
        role: 'student',
        status: 'live',
      },
    );
    // not invited, another school, a guardian, signed out
    expect(
      (await h.call('GET', `/meetings/join/${m.joinCode}`, W.outsider.cookie)).statusCode,
    ).toBe(404);
    expect((await enter(W.outsider.cookie, m.id)).res.status).toBe(404);
    expect((await h.call('GET', `/meetings/join/${m.joinCode}`, WB.s1.cookie)).statusCode).toBe(
      404,
    );
    expect((await enter(WB.s1.cookie, m.id)).res.status).toBe(404);
    expect(
      (await h.call('GET', `/meetings/join/${m.joinCode}`, W.s1.guardianCookie)).statusCode,
    ).toBe(403);
    expect((await enter('', m.id)).res.status).toBe(401);
    // uninvited people cannot act in the room either
    expect(
      (await h.call('POST', `/meetings/${m.id}/chat`, W.outsider.cookie, { body: 'hi' }))
        .statusCode,
    ).toBe(409);
    t.leave();
    s.leave();
  });

  it('bans for good, while a removed student may come back', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s1 = await enter(W.s1.cookie, m.id);
    await t.waitFor((e) => e.type === 'joined');
    expect(
      (await host(W.teacher.cookie, m.id, { action: 'remove', userId: W.s1.userId })).statusCode,
    ).toBe(200);
    await s1.waitFor((e) => e.type === 'removed' && e.banned === false);
    const again = await enter(W.s1.cookie, m.id);
    expect(again.res.status).toBe(200);
    expect((await attendance(m.id, W.s1.userId))[0]?.removed).toBe(true);

    expect(
      (await host(W.teacher.cookie, m.id, { action: 'ban', userId: W.s1.userId })).statusCode,
    ).toBe(200);
    await again.waitFor((e) => e.type === 'removed' && e.banned === true);
    expect((await enter(W.s1.cookie, m.id)).res.status).toBe(403);
    expect((await h.call('GET', `/meetings/join/${m.joinCode}`, W.s1.cookie)).json()).toMatchObject(
      {
        code: 'MEETING_BANNED',
      },
    );
    // students cannot use host controls
    expect(
      (await host(W.s2.cookie, m.id, { action: 'unban', userId: W.s1.userId })).statusCode,
    ).toBe(409);
    const s2 = await enter(W.s2.cookie, m.id);
    expect(
      (await host(W.s2.cookie, m.id, { action: 'unban', userId: W.s1.userId })).statusCode,
    ).toBe(403);
    await host(W.teacher.cookie, m.id, { action: 'unban', userId: W.s1.userId });
    const back = await enter(W.s1.cookie, m.id);
    expect(back.res.status).toBe(200);
    for (const x of [t, back, s2]) x.leave();
  });

  it('keeps newcomers out of a locked meeting and in the waiting room until let in', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    await host(W.teacher.cookie, m.id, { action: 'lock', on: true });
    expect((await enter(W.s1.cookie, m.id)).res.status).toBe(403);
    await host(W.teacher.cookie, m.id, { action: 'lock', on: false });
    await host(W.teacher.cookie, m.id, { action: 'waiting_room', on: true });
    const s = await enter(W.s1.cookie, m.id);
    await t.waitFor((e) => Array.isArray(e.waiting) && (e.waiting as unknown[]).length === 1);
    await s.waitFor((e) => e.type === 'room');
    expect(s.room()?.you.admitted).toBe(false);
    // not let in: cannot chat, see the board, or be counted
    expect(
      (await h.call('POST', `/meetings/${m.id}/chat`, W.s1.cookie, { body: 'hi' })).statusCode,
    ).toBe(409);
    expect(await attendance(m.id, W.s1.userId)).toEqual([]);
    await host(W.teacher.cookie, m.id, { action: 'admit', userId: W.s1.userId });
    await s.waitFor((e) => e.type === 'room' && (e.you as { admitted: boolean }).admitted);
    expect((await attendance(m.id, W.s1.userId)).length).toBe(1);
    t.leave();
    s.leave();
  });
});

describe('attendance', () => {
  it('records join and leave once, and a reconnect is the same visit', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s = await enter(W.s1.cookie, m.id);
    await t.waitFor((e) => e.type === 'joined');
    s.leave();
    const s2 = await enter(W.s1.cookie, m.id); // refresh within the grace
    await sleep(500);
    let row = (await attendance(m.id, W.s1.userId))[0];
    expect(row?.joins).toBe(1);
    expect(row?.last_left_at).toBeNull();
    s2.leave();
    await t.waitFor((e) => e.type === 'left');
    row = (await attendance(m.id, W.s1.userId))[0];
    expect(row?.last_left_at).not.toBeNull();
    const again = await enter(W.s1.cookie, m.id);
    await sleep(100);
    expect((await attendance(m.id, W.s1.userId))[0]?.joins).toBe(2);
    await host(W.teacher.cookie, m.id, { action: 'end' });
    await again.waitFor((e) => e.type === 'ended');
    const d = await made<{
      attendance: { userId: string; attended: boolean; joins: number }[];
      status: string;
    }>(h.call('GET', `/meetings/${m.id}`, W.teacher.cookie));
    expect(d.status).toBe('ended');
    expect(d.attendance.find((x) => x.userId === W.s1.userId)).toMatchObject({
      attended: true,
      joins: 2,
    });
    expect(d.attendance.find((x) => x.userId === W.s2.userId)).toMatchObject({ attended: false });
    expect((await h.call('GET', `/meetings/${m.id}`, W.s1.cookie)).statusCode).toBe(404);
    expect((await enter(W.s1.cookie, m.id)).res.status).toBe(409);
  });
});

describe('whiteboard', () => {
  const pen = (id: string, x = 1) => ({ id, k: 'pen', c: '#112233', s: 3, pts: [x, 1, x + 5, 6] });
  const ops = (cookie: string, id: string, list: unknown[]) =>
    h.call('POST', `/meetings/${id}/board`, cookie, { ops: list });

  it('syncs the teacher’s strokes to students, keeps them for late joiners, and after the meeting', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s1 = await enter(W.s1.cookie, m.id);
    await t.waitFor((e) => e.type === 'joined');
    // closed board: students cannot read it
    expect((await h.call('GET', `/meetings/${m.id}/board`, W.s1.cookie)).statusCode).toBe(403);
    await host(W.teacher.cookie, m.id, { action: 'board', on: true });
    expect(
      (await ops(W.teacher.cookie, m.id, [{ t: 'put', o: [pen('a'), pen('b', 9)] }])).json(),
    ).toEqual({ seq: 1, refused: 0 });
    const got = (await s1.waitFor((e) => e.type === 'ops')) as {
      ops: { seq: number; op: { o: { by: string }[] } }[];
    };
    expect(got.ops[0]?.op.o[0]?.by).toBe(W.teacher.userId);
    // undo = delete; redo = put again
    await ops(W.teacher.cookie, m.id, [{ t: 'del', ids: ['b'] }]);
    const late = await enter(W.s2.cookie, m.id);
    expect(late.res.status).toBe(200);
    const b = await made<{ seq: number; objects: Record<string, unknown> }>(
      h.call('GET', `/meetings/${m.id}/board`, W.s2.cookie),
    );
    expect(Object.keys(b.objects)).toEqual(['a']);
    expect(b.seq).toBe(2);
    await host(W.teacher.cookie, m.id, { action: 'end' });
    const saved = await made<{ objects: Record<string, unknown> }>(
      h.call('GET', `/meetings/${m.id}/board`, W.teacher.cookie),
    );
    expect(Object.keys(saved.objects)).toEqual(['a']);
    expect((await h.call('GET', `/meetings/${m.id}/board`, W.s1.cookie)).statusCode).toBe(409);
    for (const x of [t, s1, late]) x.leave();
  });

  it('lets students draw only in collaborative mode, and only their own objects', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s1 = await enter(W.s1.cookie, m.id);
    const s2 = await enter(W.s2.cookie, m.id);
    await host(W.teacher.cookie, m.id, { action: 'board', on: true });
    await ops(W.teacher.cookie, m.id, [{ t: 'put', o: [pen('t1')] }]);
    expect((await ops(W.s1.cookie, m.id, [{ t: 'put', o: [pen('s1a')] }])).json()).toMatchObject({
      refused: 1,
    });
    await host(W.teacher.cookie, m.id, { action: 'board_edit', on: true });
    expect((await ops(W.s1.cookie, m.id, [{ t: 'put', o: [pen('s1a')] }])).json()).toMatchObject({
      refused: 0,
    });
    // cannot change, delete or clear someone else's work, nor insert images
    const r = await ops(W.s2.cookie, m.id, [
      { t: 'put', o: [pen('s1a', 50)] },
      { t: 'del', ids: ['t1'] },
      { t: 'clear' },
      {
        t: 'put',
        o: [
          {
            id: 'img',
            k: 'img',
            c: '#000000',
            s: 1,
            x: 0,
            y: 0,
            w: 10,
            h: 10,
            src: 'data:image/png;base64,AAAA',
          },
        ],
      },
    ]);
    expect(r.json()).toMatchObject({ refused: 4 });
    // the client cannot claim authorship
    await ops(W.s2.cookie, m.id, [{ t: 'put', o: [{ ...pen('s2a'), by: W.teacher.userId }] }]);
    const b = await made<{ objects: Record<string, { by: string }> }>(
      h.call('GET', `/meetings/${m.id}/board`, W.teacher.cookie),
    );
    expect(b.objects.s1a?.by).toBe(W.s1.userId);
    expect(b.objects.s2a?.by).toBe(W.s2.userId);
    // bad input is rejected outright (scripts in images, huge strokes)
    expect(
      (
        await ops(W.teacher.cookie, m.id, [
          {
            t: 'put',
            o: [
              {
                ...pen('x'),
                k: 'img',
                x: 0,
                y: 0,
                w: 1,
                h: 1,
                src: 'data:image/svg+xml;base64,AAAA',
              },
            ],
          },
        ])
      ).statusCode,
    ).toBe(400);
    await host(W.teacher.cookie, m.id, { action: 'board_edit', on: false });
    expect((await ops(W.s1.cookie, m.id, [{ t: 'del', ids: ['s1a'] }])).json()).toMatchObject({
      refused: 1,
    });
    for (const x of [t, s1, s2]) x.leave();
  });

  it('settles concurrent edits in one order for everyone', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s1 = await enter(W.s1.cookie, m.id);
    await host(W.teacher.cookie, m.id, { action: 'board', on: true });
    await host(W.teacher.cookie, m.id, { action: 'board_edit', on: true });
    await Promise.all([
      ...Array.from({ length: 10 }, (_, i) =>
        ops(W.teacher.cookie, m.id, [{ t: 'put', o: [pen(`t${i}`)] }]),
      ),
      ...Array.from({ length: 10 }, (_, i) =>
        ops(W.s1.cookie, m.id, [{ t: 'put', o: [pen(`s${i}`)] }]),
      ),
    ]);
    const b = await made<{ seq: number; objects: Record<string, unknown> }>(
      h.call('GET', `/meetings/${m.id}/board`, W.teacher.cookie),
    );
    expect(b.seq).toBe(20);
    expect(Object.keys(b.objects).length).toBe(20);
    const seqs = await asPlatform<{ seq: string }[]>(
      async (tx) =>
        (
          await tx.execute(
            sql`select seq from meeting_board_ops where meeting_id = ${m.id} order by seq`,
          )
        ).rows,
    );
    expect(seqs.map((r) => Number(r.seq))).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    t.leave();
    s1.leave();
  });
});

describe('chat', () => {
  it('delivers messages to the room and lets the teacher silence students', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s = await enter(W.s1.cookie, m.id);
    expect(
      (await h.call('POST', `/meetings/${m.id}/chat`, W.s1.cookie, { body: 'Hello sir' }))
        .statusCode,
    ).toBe(201);
    expect(await t.waitFor((e) => e.type === 'chat')).toMatchObject({
      m: { body: 'Hello sir', userId: W.s1.userId },
    });
    await host(W.teacher.cookie, m.id, { action: 'chat', on: false });
    expect(
      (await h.call('POST', `/meetings/${m.id}/chat`, W.s1.cookie, { body: 'x' })).statusCode,
    ).toBe(403);
    expect(
      (await h.call('POST', `/meetings/${m.id}/chat`, W.teacher.cookie, { body: 'Quiet please' }))
        .statusCode,
    ).toBe(201);
    const hist = await made<{ body: string }[]>(
      h.call('GET', `/meetings/${m.id}/chat`, W.s1.cookie),
    );
    expect(hist.map((x) => x.body)).toEqual(['Hello sir', 'Quiet please']);
    t.leave();
    s.leave();
  });
});

describe('video and screen sharing (Cloudflare Realtime, faked)', () => {
  const offer = { type: 'offer', sdp: 'v=0 local offer' };
  it('lets the teacher share at once and a student only after approval; the teacher can stop it', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s = await enter(W.s1.cookie, m.id);
    await made(h.call('POST', `/meetings/${m.id}/rtc/session`, W.teacher.cookie));
    await made(h.call('POST', `/meetings/${m.id}/rtc/session`, W.s1.cookie));
    expect(
      (
        await h.call('POST', `/meetings/${m.id}/rtc/push`, W.teacher.cookie, {
          offer,
          tracks: [
            { mid: '0', kind: 'screen' },
            { mid: '1', kind: 'audio' },
          ],
        })
      ).statusCode,
    ).toBe(200);
    // a student without approval: refused, and nothing reaches the SFU
    const before = sfuCalls.length;
    expect(
      (
        await h.call('POST', `/meetings/${m.id}/rtc/push`, W.s1.cookie, {
          offer,
          tracks: [{ mid: '0', kind: 'screen' }],
        })
      ).statusCode,
    ).toBe(403);
    expect(sfuCalls.length).toBe(before);
    // the student pulls the teacher's screen (server names the tracks, client never sees session ids)
    const pulled = await made<{ tracks: { userId: string; kind: string; mid: string }[] }>(
      h.call('POST', `/meetings/${m.id}/rtc/pull`, W.s1.cookie, {
        tracks: [{ userId: W.teacher.userId, kind: 'screen' }],
      }),
    );
    expect(pulled.tracks).toEqual([
      expect.objectContaining({ userId: W.teacher.userId, kind: 'screen', mid: '10' }),
    ]);
    expect(JSON.stringify(s.events)).not.toContain('sess');
    // request -> teacher is told -> approve -> the student's share replaces nothing until the teacher stops theirs
    await made(h.call('POST', `/meetings/${m.id}/share-request`, W.s1.cookie, { on: true }));
    await t.waitFor((e) => e.type === 'share-request');
    await host(W.teacher.cookie, m.id, { action: 'share_allow', userId: W.s1.userId });
    await s.waitFor((e) => e.type === 'share-allowed');
    expect(
      (
        await h.call('POST', `/meetings/${m.id}/rtc/push`, W.s1.cookie, {
          offer,
          tracks: [{ mid: '0', kind: 'screen' }],
        })
      ).json(),
    ).toMatchObject({ code: 'MEETING_SCREEN_BUSY' });
    await host(W.teacher.cookie, m.id, { action: 'share_stop' });
    expect(
      (
        await h.call('POST', `/meetings/${m.id}/rtc/push`, W.s1.cookie, {
          offer,
          tracks: [{ mid: '0', kind: 'screen' }],
        })
      ).statusCode,
    ).toBe(403); // stop revoked it
    await host(W.teacher.cookie, m.id, { action: 'share_allow', userId: W.s1.userId });
    expect(
      (
        await h.call('POST', `/meetings/${m.id}/rtc/push`, W.s1.cookie, {
          offer,
          tracks: [{ mid: '0', kind: 'screen' }],
        })
      ).statusCode,
    ).toBe(200);
    const closes = sfuCalls.length;
    await host(W.teacher.cookie, m.id, { action: 'share_stop' });
    await s.waitFor((e) => e.type === 'share-stopped');
    // cut at the media server, not just in the page
    expect(
      sfuCalls.slice(closes).some((c) => c.path.endsWith('/tracks/close') && c.body.force === true),
    ).toBe(true);
    t.leave();
    s.leave();
  });

  it('tells a person whether the server still holds their video session, so a browser that was away too long starts a new one', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s = await enter(W.s1.cookie, m.id);
    const media = (c: { room: () => unknown }) =>
      (c.room() as { you: { media?: boolean } } | undefined)?.you.media;
    await s.waitFor((e) => e.type === 'room');
    expect(media(s)).toBe(false); // in the room, no video session yet
    await made(h.call('POST', `/meetings/${m.id}/rtc/session`, W.s1.cookie));
    await s.waitFor((e) => e.type === 'room' && (e.you as { media?: boolean }).media === true);
    expect(media(s)).toBe(true);
    // The first browser goes away for longer than the grace; its video session is cut with it.
    s.leave();
    await sleep(700); // the test grace is 300 ms
    const back = await enter(W.s1.cookie, m.id);
    await back.waitFor((e) => e.type === 'room');
    expect(media(back)).toBe(false); // a new arrival: the browser must ask for a new session
    await made(h.call('POST', `/meetings/${m.id}/rtc/session`, W.s1.cookie));
    await back.waitFor((e) => e.type === 'room' && (e.you as { media?: boolean }).media === true);
    t.leave();
    back.leave();
  });

  it('cuts a removed student’s media and a muted student’s microphone at the SFU', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s = await enter(W.s1.cookie, m.id);
    await made(h.call('POST', `/meetings/${m.id}/rtc/session`, W.s1.cookie));
    await made(
      h.call('POST', `/meetings/${m.id}/rtc/push`, W.s1.cookie, {
        offer,
        tracks: [
          { mid: '0', kind: 'audio' },
          { mid: '1', kind: 'video' },
        ],
      }),
    );
    // This student's media session (earlier tests' rooms may still be closing theirs meanwhile).
    const mine = (sfuCalls.at(-1)?.path ?? '').replace('/tracks/new', '/tracks/close');
    const closes = (from: number) =>
      sfuCalls
        .slice(from)
        .filter((c) => c.path === mine)
        .map((c) => c.body.tracks);
    let mark = sfuCalls.length;
    await host(W.teacher.cookie, m.id, { action: 'mute', userId: W.s1.userId });
    await s.waitFor((e) => e.type === 'muted');
    expect(closes(mark)).toEqual([[{ mid: '0' }]]);
    mark = sfuCalls.length;
    await host(W.teacher.cookie, m.id, { action: 'remove', userId: W.s1.userId });
    expect(closes(mark)).toEqual([[{ mid: '1' }]]);
    expect(
      (
        await h.call('POST', `/meetings/${m.id}/rtc/push`, W.s1.cookie, {
          offer,
          tracks: [{ mid: '2', kind: 'audio' }],
        })
      ).statusCode,
    ).toBe(409);
    t.leave();
    s.leave();
  });
});

describe('recording', () => {
  it('lets only the host start, upload and stop; everyone sees the recording state', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s = await enter(W.s1.cookie, m.id);
    await s.waitFor((e) => e.type === 'room');
    expect((await startRec(W.s1.cookie, m.id)).statusCode).toBe(403);
    const { id: rid, partBytes } = await made<{ id: string; partBytes: number }>(
      startRec(W.teacher.cookie, m.id),
    );
    expect(partBytes).toBe(MiB5);
    await s.waitFor((e) => e.type === 'room' && (e.recording as { id: string } | null)?.id === rid);
    const again = await startRec(W.teacher.cookie, m.id);
    expect([again.statusCode, again.json().code]).toEqual([409, 'RECORDING_BUSY']);
    // a student can't get part links or stop it
    expect(
      (await h.call('POST', `/meetings/${m.id}/recordings/${rid}/part`, W.s1.cookie, { n: 1 }))
        .statusCode,
    ).toBe(404);
    expect((await finishRec(W.s1.cookie, m.id, rid)).statusCode).toBe(404);
    // parts in order: skipping ahead is refused, asking again for the same part (a retry) is fine
    await putPart(W.teacher.cookie, m.id, rid, 1, Buffer.alloc(MiB5, 1));
    expect(
      (await h.call('POST', `/meetings/${m.id}/recordings/${rid}/part`, W.teacher.cookie, { n: 3 }))
        .statusCode,
    ).toBe(400);
    await putPart(W.teacher.cookie, m.id, rid, 1, Buffer.alloc(MiB5, 2));
    await putPart(W.teacher.cookie, m.id, rid, 2, Buffer.from('end'));
    await made(finishRec(W.teacher.cookie, m.id, rid));
    await s.waitFor((e) => e.type === 'room' && e.recording === null);
    const row = await recRow(rid);
    expect(row?.status).toBe('ready');
    expect(Number(row?.bytes)).toBe(MiB5 + 3);
    expect(s3.objects.get(`/edura-recordings/${row?.object_key}`)?.length).toBe(MiB5 + 3);
    const left = new Date(row?.expires_at as Date).getTime() - Date.now();
    expect(left).toBeGreaterThan(71.9 * 3600_000);
    expect(left).toBeLessThanOrEqual(72 * 3600_000);
    // stopping twice is harmless
    expect((await finishRec(W.teacher.cookie, m.id, rid)).statusCode).toBe(200);
    t.leave();
    s.leave();
  });

  it('lets the host stop a recording their closed tab left running (from what R2 already has)', async () => {
    const m = await live();
    const t1 = await enter(W.teacher.cookie, m.id);
    await t1.waitFor((e) => e.type === 'room');
    const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    await putPart(W.teacher.cookie, m.id, rid, 1, Buffer.alloc(MiB5, 3));
    t1.leave(); // the tab died; the host opens the meeting again
    const t2 = await enter(W.teacher.cookie, m.id);
    const view = (await t2.waitFor((e) => e.type === 'room')) as {
      recording: { id: string } | null;
    };
    expect(view.recording?.id).toBe(rid);
    await made(finishRec(W.teacher.cookie, m.id, rid));
    expect((await recRow(rid))?.status).toBe('ready');
    t2.leave();
  });

  it('gives up cleanly when nothing was uploaded', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    await t.waitFor((e) => e.type === 'room');
    const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    await made(finishRec(W.teacher.cookie, m.id, rid));
    expect((await recRow(rid))?.status).toBe('failed');
    t.leave();
  });

  it('subtitles a speaker under their own name, only while recording and unmuted', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s = await enter(W.s1.cookie, m.id);
    await s.waitFor((e) => e.type === 'room');
    const say = (cookie: string, body: Record<string, unknown>) =>
      h.call('POST', `/meetings/${m.id}/captions`, cookie, body);
    // not recording yet
    expect((await say(W.s1.cookie, { text: 'Hello' })).json().code).toBe('RECORDING_NOT_RUNNING');
    const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    // muted (no microphone track published): nothing to subtitle
    expect((await say(W.s1.cookie, { text: 'Hello' })).statusCode).toBe(403);
    await made(h.call('POST', `/meetings/${m.id}/rtc/session`, W.s1.cookie));
    await made(
      h.call('POST', `/meetings/${m.id}/rtc/push`, W.s1.cookie, {
        offer: { type: 'offer', sdp: 'v=0 local offer' },
        tracks: [{ mid: '0', kind: 'audio' }],
      }),
    );
    // a made-up name and a multi-line text: the name is ignored, the text becomes one line
    expect(
      (await say(W.s1.cookie, { text: '  The answer\n\n is  12 ', name: 'Principal' })).statusCode,
    ).toBe(204);
    const [me] = await asPlatform<{ name: string }[]>(
      async (tx) =>
        (await tx.execute(sql`select display_name as name from users where id = ${W.s1.userId}`))
          .rows,
    );
    const ev = await t.waitFor((e) => e.type === 'caption');
    expect(ev).toEqual({
      type: 'caption',
      userId: W.s1.userId,
      name: me?.name,
      text: 'The answer is 12',
    });
    const [row] = await asPlatform<{ name: string; at_ms: number; text: string }[]>(
      async (tx) =>
        (
          await tx.execute(
            sql`select name, at_ms, text from meeting_captions where recording_id = ${rid}`,
          )
        ).rows,
    );
    expect(row?.name).toBe(me?.name);
    expect(row?.text).toBe('The answer is 12');
    expect(row?.at_ms).toBeGreaterThanOrEqual(0);
    // too long, or empty after trimming
    expect((await say(W.s1.cookie, { text: 'x'.repeat(501) })).statusCode).toBe(400);
    expect((await say(W.s1.cookie, { text: ' \n ' })).statusCode).toBe(400);
    // someone not in the room
    expect((await say(W.s2.cookie, { text: 'Hi' })).json().code).toBe('MEETING_NOT_IN_ROOM');
    // 30 a minute each
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) codes.push((await say(W.s1.cookie, { text: `n${i}` })).statusCode);
    expect(codes.filter((c) => c === 429)).toHaveLength(2); // the first one above counted too
    t.leave();
    s.leave();
  });

  it('lets the host, invited students and history staff watch and download; nobody else', async () => {
    const { m, rid, t } = await recorded();
    const get = (cookie: string, p = '') =>
      h.call('GET', `/meetings/${m.id}/recordings${p}`, cookie);
    const list = await made<{ title: string; recordings: { id: string; state: string }[] }>(
      get(W.s1.cookie),
    );
    expect(list.title).toBe('Algebra');
    expect(list.recordings.map((r) => [r.id, r.state])).toEqual([[rid, 'ready']]);
    await made(get(W.admin)); // academics:manage sees every meeting's recordings
    expect((await get(W.outsider.cookie)).statusCode).toBe(404); // not invited
    expect((await get(W.otherTeacher.cookie)).statusCode).toBe(404); // a teacher, not the host
    expect((await get(WB.teacher.cookie)).statusCode).toBe(404); // another school
    expect((await get(W.outsider.cookie, `/${rid}/video`)).statusCode).toBe(404);
    // watch: a 5-minute link straight to R2 that serves the whole file
    const { url } = await made<{ url: string }>(get(W.s1.cookie, `/${rid}/video`));
    expect(url).toContain('X-Amz-Expires=300');
    expect((await (await fetch(url)).arrayBuffer()).byteLength).toBe(MiB5 + 4);
    const dl = await made<{ url: string }>(get(W.s1.cookie, `/${rid}/video?download=1`));
    expect(decodeURIComponent(dl.url)).toMatch(
      /response-content-disposition=attachment; filename="Algebra \d{4}-\d{2}-\d{2}\.mp4"/,
    );
    // subtitles in three forms from one timing function
    const srt = await get(W.s1.cookie, `/${rid}/captions?format=srt`);
    expect(srt.headers['content-type']).toContain('application/x-subrip');
    expect(srt.headers['content-disposition']).toMatch(/^attachment; filename="Algebra .*\.srt"/);
    const vtt = await get(W.s1.cookie, `/${rid}/captions?format=vtt`);
    expect(vtt.headers['content-type']).toContain('text/vtt');
    expect(vtt.body.startsWith('WEBVTT')).toBe(true);
    expect((await get(W.s1.cookie, `/${rid}/captions?format=json`)).json()).toEqual([]);
    t.leave();
  });

  it('stops all access at the 72-hour mark', async () => {
    const { m, rid, t } = await recorded();
    await asPlatform(async (tx) =>
      tx.execute(
        sql`update meeting_recordings set expires_at = now() - interval '1 second' where id = ${rid}`,
      ),
    );
    const get = (p: string) => h.call('GET', `/meetings/${m.id}/recordings${p}`, W.s1.cookie);
    for (const p of [`/${rid}/video`, `/${rid}/video?download=1`, `/${rid}/captions?format=srt`]) {
      const r = await get(p);
      expect([r.statusCode, r.json().code]).toEqual([410, 'RECORDING_EXPIRED']);
    }
    const list = await made<{ recordings: { state: string }[] }>(get(''));
    expect(list.recordings[0]?.state).toBe('expired');
    t.leave();
  });

  it('counts 72 hours from the end of the meeting, and from a stop that comes after the end', async () => {
    const { m, rid } = await recorded(); // stopped while live
    const { id: late } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    await putPart(W.teacher.cookie, m.id, late, 1, Buffer.from('x'));
    await sleep(1100);
    await made(host(W.teacher.cookie, m.id, { action: 'end' }));
    // the meeting has ended (the room is gone); the host's browser finishes its upload
    await sleep(1100);
    await made(finishRec(W.teacher.cookie, m.id, late));
    const [ended] = await asPlatform<{ ended_at: Date }[]>(
      async (tx) => (await tx.execute(sql`select ended_at from meetings where id = ${m.id}`)).rows,
    );
    const H72 = 72 * 3600_000;
    const a = await recRow(rid);
    expect(new Date(a?.expires_at as Date).getTime()).toBe(
      new Date(ended?.ended_at as Date).getTime() + H72,
    );
    const b = await recRow(late);
    expect(new Date(b?.expires_at as Date).getTime()).toBe(
      new Date(b?.stopped_at as Date).getTime() + H72,
    );
    expect(new Date(b?.stopped_at as Date).getTime()).toBeGreaterThan(
      new Date(ended?.ended_at as Date).getTime(),
    );
    const listed = await made<{ id: string; recordings: number }[]>(
      h.call('GET', '/meetings', W.s1.cookie),
    );
    expect(listed.find((x) => x.id === m.id)?.recordings).toBe(2);
  });

  it('refuses to play a recording that is still being made', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    await t.waitFor((e) => e.type === 'room');
    const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    const r = await h.call('GET', `/meetings/${m.id}/recordings/${rid}/video`, W.s1.cookie);
    expect(r.json().code).toBe('RECORDING_NOT_READY');
    t.leave();
  });

  it('says on join whether recording is available', async () => {
    const m = await live();
    const j = await made<{ recording: boolean }>(
      h.call('GET', `/meetings/join/${m.joinCode}`, W.teacher.cookie),
    );
    expect(j.recording).toBe(true);
  });
});

describe('recording clean-up', () => {
  const sweep = () => h.app.get(RecordingsService).sweep();
  const age = (rid: string, col: 'expires_at' | 'last_part_at', by: string) =>
    asPlatform(async (tx) =>
      tx.execute(
        sql`update meeting_recordings set ${sql.raw(col)} = now() - ${by}::interval where id = ${rid}`,
      ),
    );

  it('deletes an expired recording from R2 with its subtitles, keeping a small record', async () => {
    const { m, rid, t } = await recorded();
    await asPlatform(async (tx) =>
      tx.execute(sql`
        insert into meeting_captions (institution_id, campus_id, recording_id, at_ms, user_id, name, text)
        select institution_id, campus_id, id, 1000, ${W.teacher.userId}, 'T', 'hello'
        from meeting_recordings where id = ${rid}`),
    );
    const key = `/edura-recordings/${(await recRow(rid))?.object_key}`;
    expect(s3.objects.has(key)).toBe(true);
    await age(rid, 'expires_at', '1 minute');
    expect((await sweep()).deleted).toBeGreaterThanOrEqual(1);
    expect(s3.objects.has(key)).toBe(false);
    expect((await recRow(rid))?.status).toBe('deleted');
    const [n] = await asPlatform<{ n: number }[]>(
      async (tx) =>
        (
          await tx.execute(
            sql`select count(*)::int as n from meeting_captions where recording_id = ${rid}`,
          )
        ).rows,
    );
    expect(n?.n).toBe(0);
    const r = await h.call('GET', `/meetings/${m.id}/recordings/${rid}/video`, W.s1.cookie);
    expect(r.json().code).toBe('RECORDING_EXPIRED');
    t.leave();
  });

  it('finishes an upload whose host has gone, but leaves a quiet one whose host is still here', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    await t.waitFor((e) => e.type === 'room');
    const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    await putPart(W.teacher.cookie, m.id, rid, 1, Buffer.alloc(MiB5, 9));
    await age(rid, 'last_part_at', '11 minutes');
    // the host is in the room: a title card can take more than 10 minutes to fill 5 MiB
    await sweep();
    expect((await recRow(rid))?.status).toBe('recording');
    t.leave();
    await sleep(500); // past the 300 ms test grace: the host has left the room
    await sweep();
    const row = await recRow(rid);
    expect(row?.status).toBe('ready');
    expect(Number(row?.bytes)).toBe(MiB5);
    expect(row?.expires_at).not.toBeNull();
  });
});

describe('plans', () => {
  it('is an Enterprise feature', async () => {
    const C = await seedTenant(h.db, `basic-${Date.now()}`, { plan: 'basic' });
    const owner = (await h.login({ email: C.ownerEmail, password: PASSWORD })).cookie;
    expect((await h.call('GET', '/meetings', owner)).json()).toMatchObject({
      code: 'PLAN_FEATURE_NOT_INCLUDED',
    });
  });
});
