import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { complete, lessonIn } from './learn-world.js';
import { startMockS3 } from './mock-s3.js';
import { buildWorld, made, openQuiz, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;
let mock: Awaited<ReturnType<typeof startMockS3>>;
const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code;
const png = () =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const pdf = () => Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(40)]);
const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
  h.db.withPlatform(
    { actor: 'test', action: 'test.fixture', reason: 'content tests' },
    fn,
  ) as Promise<T>;
const upload = async (cookie: string, body: Buffer) =>
  (
    await h.app.inject({
      method: 'POST',
      url: '/v1/files?name=x',
      headers: {
        cookie,
        origin: 'http://localhost:3000',
        'content-type': 'application/octet-stream',
      },
      payload: body,
    })
  ).json() as { id: string };

beforeAll(async () => {
  mock = await startMockS3('R2KEY');
  h = await harness({
    R2_ENDPOINT: mock.endpoint,
    R2_ACCESS_KEY_ID: 'R2KEY',
    R2_SECRET_ACCESS_KEY: 'R2SECRET',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  WB = await buildWorld(h, h.adminB, h.B.slug);
}, 240_000);
afterAll(async () => {
  await h.close();
  await mock.close();
});

describe('building an outline', () => {
  it('keeps chapters at the top, sections in chapters and lessons in either', async () => {
    const node = (body: Record<string, unknown>) =>
      h.call('POST', `/content/courses/${W.course.id}/nodes`, W.teacher.cookie, body);
    const ch = await made<{ id: string }>(node({ kind: 'chapter', title: 'One' }));
    const sec = await made<{ id: string }>(node({ kind: 'section', parentId: ch.id, title: 'A' }));
    expect((await node({ kind: 'lesson', parentId: sec.id, title: 'L' })).statusCode).toBe(201);
    expect((await node({ kind: 'lesson', parentId: ch.id, title: 'L2' })).statusCode).toBe(201);
    for (const bad of [
      { kind: 'chapter', parentId: ch.id, title: 'x' }, // a chapter sits at the top
      { kind: 'section', title: 'x' }, // a section needs a chapter
      { kind: 'section', parentId: sec.id, title: 'x' }, // not inside a section
      { kind: 'lesson', title: 'x' }, // a lesson needs a parent
      { kind: 'section', parentId: randomUUID(), title: 'x' },
    ]) {
      expect((await node(bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
  });

  it('moves nodes among their siblings', async () => {
    const node = (title: string) =>
      made<{ id: string }>(
        h.call('POST', `/content/courses/${W.course.id}/nodes`, W.teacher.cookie, {
          kind: 'chapter',
          title,
        }),
      );
    const a = await node('Move A');
    const b = await node('Move B');
    await made(
      h.call('POST', `/content/nodes/${b.id}/move`, W.teacher.cookie, { direction: 'up' }),
    );
    const tree = await made<{ nodes: { id: string; title: string; position: number }[] }>(
      h.call('GET', `/content/courses/${W.course.id}`, W.teacher.cookie),
    );
    const order = tree.nodes
      .filter((n) => n.id === a.id || n.id === b.id)
      .sort((x, y) => x.position - y.position)
      .map((n) => n.title);
    expect(order).toEqual(['Move B', 'Move A']);
  });

  it('validates lesson components: text, links, media kinds and own-course quizzes', async () => {
    const { lesson } = await lessonIn(h, W, { publish: false });
    const put = (blocks: unknown[]) =>
      h.call('PUT', `/content/nodes/${lesson}/blocks`, W.teacher.cookie, { blocks });
    const image = (await upload(W.teacher.cookie, png())).id;
    const doc = (await upload(W.teacher.cookie, pdf())).id;
    expect((await put([{ kind: 'text', body: '  ' }])).statusCode).toBe(400);
    expect((await put([{ kind: 'link', body: 'javascript:alert(1)' }])).statusCode).toBe(400);
    expect((await put([{ kind: 'link', body: 'https://example.org/page' }])).statusCode).toBe(200);
    expect((await put([{ kind: 'image', fileId: doc }])).statusCode).toBe(400); // a PDF is not an image
    expect((await put([{ kind: 'image', fileId: randomUUID() }])).statusCode).toBe(400);
    expect(
      (
        await put([
          { kind: 'image', fileId: image },
          { kind: 'pdf', fileId: doc },
        ])
      ).statusCode,
    ).toBe(200);
    // A quiz block must point at a quiz of this very course.
    const foreign = await WB.newAssessment('Their quiz');
    expect((await put([{ kind: 'quiz', assessmentId: foreign }])).statusCode).toBe(400);
    expect(
      (await put([{ kind: 'quiz', assessmentId: await W.newAssessment('Our quiz') }])).statusCode,
    ).toBe(200);
  });
});

describe('what students can see', () => {
  it('shows nothing until the lesson and everything above it is published and open', async () => {
    const ids = await lessonIn(h, W, { title: 'Gated', publish: false });
    const outline = async () =>
      (
        await made<{ nodes: { id: string }[] }>(
          h.call('GET', `/content/mine/courses/${W.course.id}`, W.s1.cookie),
        )
      ).nodes.map((n) => n.id);
    const patch = (id: string, body: Record<string, unknown>) =>
      made(h.call('PATCH', `/content/nodes/${id}`, W.teacher.cookie, body));
    expect(await outline()).not.toContain(ids.lesson);
    expect(
      (await h.call('GET', `/content/mine/lessons/${ids.lesson}`, W.s1.cookie)).statusCode,
    ).toBe(404);

    await patch(ids.lesson, { status: 'published' }); // the chapter and section are still drafts
    expect(
      (await h.call('GET', `/content/mine/lessons/${ids.lesson}`, W.s1.cookie)).statusCode,
    ).toBe(404);
    await patch(ids.chapter, { status: 'published' });
    await patch(ids.section, { status: 'published' });
    expect(await outline()).toContain(ids.lesson);
    expect(
      (await h.call('GET', `/content/mine/lessons/${ids.lesson}`, W.s1.cookie)).statusCode,
    ).toBe(200);

    // A chapter scheduled for later hides everything under it; a past time shows it.
    await patch(ids.chapter, { visibleFrom: new Date(Date.now() + 86_400_000).toISOString() });
    expect(await outline()).not.toContain(ids.lesson);
    await patch(ids.chapter, { visibleFrom: new Date(Date.now() - 3_600_000).toISOString() });
    expect(await outline()).toContain(ids.lesson);
  });

  it('shows a course only to its enrolled students, in their own organization', async () => {
    const { lesson } = await lessonIn(h, W, { title: 'Private' });
    for (const [who, cookie] of [
      ['outsider', W.outsider.cookie],
      ['other org', WB.s1.cookie],
    ] as const) {
      expect(
        (await h.call('GET', `/content/mine/courses/${W.course.id}`, cookie)).statusCode,
        who,
      ).toBe(404);
      expect((await h.call('GET', `/content/mine/lessons/${lesson}`, cookie)).statusCode, who).toBe(
        404,
      );
      expect((await complete(h, cookie, lesson)).statusCode, who).toBe(404);
    }
  });

  it('serves a lesson’s image only once the lesson is published, and only to its students', async () => {
    const file = (await upload(W.teacher.cookie, png())).id;
    const ids = await lessonIn(h, W, {
      publish: false,
      blocks: [{ kind: 'image', fileId: file, caption: 'Diagram' }],
    });
    const read = (cookie: string) =>
      h.app.inject({
        method: 'GET',
        url: `/v1/files/${file}`,
        headers: { cookie, origin: 'http://localhost:3000' },
      });
    expect((await read(W.s1.cookie)).statusCode).toBe(404); // lesson still a draft
    for (const n of [ids.chapter, ids.section, ids.lesson])
      await made(h.call('PATCH', `/content/nodes/${n}`, W.teacher.cookie, { status: 'published' }));
    expect((await read(W.s1.cookie)).statusCode).toBe(200);
    expect((await read(W.outsider.cookie)).statusCode).toBe(404);
    expect((await read(WB.s1.cookie)).statusCode).toBe(404);
  });

  it('links a quiz block to the quiz once it is open', async () => {
    const aid = await W.newAssessment('Lesson quiz');
    const { lesson } = await lessonIn(h, W, { blocks: [{ kind: 'quiz', assessmentId: aid }] });
    const before = await made<{ blocks: { quizId: string | null }[] }>(
      h.call('GET', `/content/mine/lessons/${lesson}`, W.s1.cookie),
    );
    expect(before.blocks[0]?.quizId).toBeNull();
    const { quizId } = await openQuiz(h, W, aid, {}, [
      { ref: 'q', type: 'true_false', prompt: 'T', body: { correct: true }, points: 1 },
    ]);
    const after = await made<{ blocks: { quizId: string | null }[] }>(
      h.call('GET', `/content/mine/lessons/${lesson}`, W.s1.cookie),
    );
    expect(after.blocks[0]?.quizId).toBe(quizId);
  });
});

describe('progress and time', () => {
  it('marks a lesson done once however often it is pressed, and shows it in the outline', async () => {
    const { lesson } = await lessonIn(h, W, { title: 'Finish me' });
    expect((await complete(h, W.s1.cookie, lesson)).statusCode).toBe(200);
    expect((await complete(h, W.s1.cookie, lesson)).statusCode).toBe(200);
    const outline = await made<{
      progress: { done: number; total: number };
      nodes: { id: string; done: boolean }[];
    }>(h.call('GET', `/content/mine/courses/${W.course.id}`, W.s1.cookie));
    expect(outline.nodes.find((n) => n.id === lesson)?.done).toBe(true);
    expect(outline.progress.done).toBeGreaterThanOrEqual(1);
    const other = await made<{ nodes: { id: string; done: boolean }[] }>(
      h.call('GET', `/content/mine/courses/${W.course.id}`, W.s2.cookie),
    );
    expect(other.nodes.find((n) => n.id === lesson)?.done).toBe(false);
  });

  it('counts reading time only for time that really passed, never more than a minute per ping', async () => {
    const { lesson } = await lessonIn(h, W, { title: 'Timed' });
    const ping = (seconds: number) =>
      h.call('POST', `/content/mine/lessons/${lesson}/ping`, W.s2.cookie, { seconds });
    const seconds = async () =>
      (
        await asPlatform<{ rows: { s: number }[] }>((tx) =>
          tx.execute(
            sql`select seconds as s from lesson_progress where node_id = ${lesson} and student_user_id = ${W.s2.userId}`,
          ),
        )
      ).rows[0]?.s;
    expect((await ping(60)).statusCode).toBe(204);
    expect((await ping(60)).statusCode).toBe(204);
    expect(await seconds()).toBeLessThanOrEqual(1); // no real time passed, so no time counted
    expect((await ping(600)).statusCode).toBe(400); // over the per-call cap
    await asPlatform((tx) =>
      tx.execute(
        sql`update lesson_progress set last_seen_at = now() - interval '10 minutes' where node_id = ${lesson}`,
      ),
    );
    await ping(60);
    expect(await seconds()).toBeGreaterThanOrEqual(60);
    expect(await seconds()).toBeLessThanOrEqual(61);
  });
});

describe('teacher access and deleting', () => {
  it('keeps the outline to the course’s own teacher (or an administrator)', async () => {
    const { chapter, lesson } = await lessonIn(h, W, { title: 'Mine' });
    for (const [method, path, body] of [
      ['GET', `/content/courses/${W.course.id}`, undefined],
      ['POST', `/content/courses/${W.course.id}/nodes`, { kind: 'chapter', title: 'x' }],
      ['PATCH', `/content/nodes/${chapter}`, { title: 'x' }],
      ['GET', `/content/nodes/${lesson}`, undefined],
      ['PUT', `/content/nodes/${lesson}/blocks`, { blocks: [] }],
      ['DELETE', `/content/nodes/${chapter}`, undefined],
      ['POST', `/content/nodes/${chapter}/move`, { direction: 'up' }],
    ] as const) {
      expect(
        (await h.call(method, path, W.otherTeacher.cookie, body)).statusCode,
        `${method} ${path}`,
      ).toBe(404);
      expect(
        (await h.call(method, path, WB.teacher.cookie, body)).statusCode,
        `other org ${method} ${path}`,
      ).toBe(404);
      expect(
        (await h.call(method, path, W.s1.cookie, body)).statusCode,
        `student ${method} ${path}`,
      ).toBe(403);
    }
    expect((await h.call('GET', `/content/courses/${W.course.id}`, h.adminA)).statusCode).toBe(200);
    expect(
      (
        await h.app.inject({
          method: 'GET',
          url: `/v1/content/courses/${W.course.id}`,
          headers: { origin: 'http://localhost:3000' },
        })
      ).statusCode,
    ).toBe(401);
  });

  it('refuses to delete what students have worked on, and deletes the rest with everything under it', async () => {
    const used = await lessonIn(h, W, { title: 'Used' });
    await complete(h, W.s1.cookie, used.lesson);
    const blocked = await h.call('DELETE', `/content/nodes/${used.chapter}`, W.teacher.cookie);
    expect(blocked.statusCode).toBe(409);
    expect(code(blocked)).toBe('CONTENT_HAS_PROGRESS');
    const free = await lessonIn(h, W, { title: 'Unused' });
    expect(
      (await h.call('DELETE', `/content/nodes/${free.chapter}`, W.teacher.cookie)).statusCode,
    ).toBe(204);
    const tree = await made<{ nodes: { id: string }[] }>(
      h.call('GET', `/content/courses/${W.course.id}`, W.teacher.cookie),
    );
    const ids = tree.nodes.map((n) => n.id);
    expect(ids).not.toContain(free.lesson);
    expect(ids).toContain(used.lesson);
  });
});

describe('course library', () => {
  it('lets colleagues browse shared courses and copy lessons in as drafts, without quizzes', async () => {
    const aid = await W.newAssessment('Source quiz');
    const file = (await upload(W.teacher.cookie, png())).id;
    const src = await lessonIn(h, W, {
      title: 'Shared lesson',
      skill: 'fractions',
      blocks: [
        { kind: 'text', body: 'Keep me' },
        { kind: 'image', fileId: file },
        { kind: 'quiz', assessmentId: aid },
      ],
    });

    // A second course, taught by the other teacher.
    const theirs = await made<{ id: string }>(
      h.call('POST', '/courses', h.adminA, {
        name: 'Their course',
        classId: W.klass.id,
        teacherUserId: W.otherTeacher.userId,
      }),
    );
    const copy = () =>
      h.call(
        'POST',
        `/content/courses/${theirs.id}/copy-from/${W.course.id}`,
        W.otherTeacher.cookie,
      );

    expect((await copy()).statusCode).toBe(404); // not shared yet
    expect(
      (await made<{ id: string }[]>(h.call('GET', '/content/library', W.otherTeacher.cookie))).some(
        (c) => c.id === W.course.id,
      ),
    ).toBe(false);
    expect(
      (
        await h.call('POST', `/content/courses/${W.course.id}/share`, W.otherTeacher.cookie, {
          shared: true,
        })
      ).statusCode,
    ).toBe(404); // not their course
    expect(
      (
        await h.call('POST', `/content/courses/${W.course.id}/share`, W.teacher.cookie, {
          shared: true,
        })
      ).statusCode,
    ).toBe(204);
    expect(
      (await made<{ id: string }[]>(h.call('GET', '/content/library', W.otherTeacher.cookie))).some(
        (c) => c.id === W.course.id,
      ),
    ).toBe(true);
    expect(
      (await made<{ id: string }[]>(h.call('GET', '/content/library', WB.teacher.cookie))).some(
        (c) => c.id === W.course.id,
      ),
    ).toBe(false);

    const done = await made<{ copied: number }>(copy());
    expect(done.copied).toBeGreaterThanOrEqual(3);
    const tree = await made<{
      nodes: { id: string; title: string; status: string; kind: string; skill: string | null }[];
    }>(h.call('GET', `/content/courses/${theirs.id}`, W.otherTeacher.cookie));
    const lesson = tree.nodes.find((n) => n.title === 'Shared lesson');
    expect(lesson).toMatchObject({ status: 'draft', skill: 'fractions' });
    const body = await made<{ blocks: { kind: string; fileId: string | null }[] }>(
      h.call('GET', `/content/nodes/${lesson?.id}`, W.otherTeacher.cookie),
    );
    expect(body.blocks.map((b) => b.kind)).toEqual(['text', 'image']); // the quiz stayed behind
    expect(body.blocks[1]?.fileId).toBe(file);
    // Unsharing closes the door again; the source is untouched.
    await made(
      h.call('POST', `/content/courses/${W.course.id}/share`, W.teacher.cookie, { shared: false }),
    );
    expect((await copy()).statusCode).toBe(404);
    expect(
      (
        await h.call(
          'POST',
          `/content/courses/${W.course.id}/copy-from/${W.course.id}`,
          W.teacher.cookie,
        )
      ).statusCode,
    ).toBe(400);
  });
});
