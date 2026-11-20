import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { startMockS3 } from './mock-s3.js';
import { buildWorld, made, openQuiz, startAttempt, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let WB: World;
let mock: Awaited<ReturnType<typeof startMockS3>>;

const ORIGIN = { origin: 'http://localhost:3000' };
/** Bytes that start like the real thing (the server decides by the first bytes) and are padded to `size`. */
const bytes = (head: number[] | string, size = 64) => {
  const b = Buffer.alloc(size);
  Buffer.from(head as string, typeof head === 'string' ? 'latin1' : undefined).copy(b);
  return b;
};
const png = (size = 64) => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], size);
const mp3 = () => bytes('ID3');
const pdf = () => bytes('%PDF-1.4');

const upload = (cookie: string, body: Buffer, name = 'pic.png') =>
  h.app.inject({
    method: 'POST',
    url: `/v1/files?name=${encodeURIComponent(name)}`,
    headers: { cookie, ...ORIGIN, 'content-type': 'application/octet-stream' },
    payload: body,
  });
const download = (cookie: string, id: string) =>
  h.app.inject({ method: 'GET', url: `/v1/files/${id}`, headers: { cookie, ...ORIGIN } });
const send = async (cookie: string, body: Buffer, name?: string) =>
  (await upload(cookie, body, name)).json() as { id: string; kind: string };
const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code;

beforeAll(async () => {
  mock = await startMockS3('R2KEY');
  h = await harness({
    R2_ENDPOINT: mock.endpoint,
    R2_ACCESS_KEY_ID: 'R2KEY',
    R2_SECRET_ACCESS_KEY: 'R2SECRET',
    STORAGE_QUOTA_MB: '1',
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

describe('uploads go to R2', () => {
  it('stores the file under a tenant-prefixed key and serves it back to staff', async () => {
    const original = png(300);
    const up = await upload(W.teacher.cookie, original, 'diagram.png');
    expect(up.statusCode).toBe(201);
    const f = up.json() as { id: string; kind: string; contentType: string; sizeBytes: number };
    expect(f).toMatchObject({ kind: 'image', contentType: 'image/png', sizeBytes: 300 });
    expect(mock.objects.has(`/edura-files/${h.A.institutionId}/${f.id}`)).toBe(true);

    const got = await download(W.teacher.cookie, f.id);
    expect(got.statusCode).toBe(200);
    expect(got.rawPayload.equals(original)).toBe(true);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    expect(String(got.headers['content-disposition'])).toContain('inline');
  });

  it('serves a PDF as a download, never inline', async () => {
    const f = await send(W.teacher.cookie, pdf(), 'worksheet.pdf');
    expect(f.kind).toBe('pdf');
    expect(
      String((await download(W.teacher.cookie, f.id)).headers['content-disposition']),
    ).toContain('attachment');
  });

  it('refuses anything that is not an image, an audio clip or a PDF, whatever it is called', async () => {
    for (const [what, body] of [
      ['HTML', Buffer.from('<html><script>alert(1)</script></html>')],
      ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')],
      ['a program', bytes('MZ')],
      ['a zip', bytes('PK\x03\x04')],
    ] as const) {
      const r = await upload(W.teacher.cookie, body, 'harmless.png');
      expect(r.statusCode, what).toBe(415);
      expect(code(r)).toBe('UNSUPPORTED_MEDIA_TYPE');
    }
    const empty = await upload(W.teacher.cookie, Buffer.alloc(0));
    expect(empty.statusCode).toBe(415);
    const json = await h.app.inject({
      method: 'POST',
      url: '/v1/files',
      headers: { cookie: W.teacher.cookie, ...ORIGIN, 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(json.statusCode).toBe(415);
  });

  it('enforces the size cap and the organization quota', async () => {
    const big = await upload(W.teacher.cookie, png(5 * 1024 * 1024 + 1));
    expect(big.statusCode).toBe(413);
    expect(code(big)).toBe('PAYLOAD_TOO_LARGE');
    // The quota in this suite is 1 MB: a few large files fill it, then the next is refused.
    const results: number[] = [];
    for (let i = 0; i < 3; i++)
      results.push((await upload(WB.teacher.cookie, png(400 * 1024))).statusCode);
    expect(results).toEqual([201, 201, 409]);
  });

  it('lets only staff who manage assessments upload', async () => {
    for (const cookie of [W.s1.cookie, W.s1.guardianCookie]) {
      expect((await upload(cookie, png())).statusCode).toBe(403);
    }
    const anon = await h.app.inject({
      method: 'POST',
      url: '/v1/files',
      headers: { ...ORIGIN, 'content-type': 'application/octet-stream' },
      payload: png(),
    });
    expect(anon.statusCode).toBe(401);
  });
});

describe('who can read a file', () => {
  let fileId: string;
  let quizId: string;
  beforeAll(async () => {
    fileId = (await send(W.teacher.cookie, png(120), 'figure.png')).id;
  });

  it("hides it from other organizations' staff, students outside any quiz using it, and guardians", async () => {
    expect((await download(WB.teacher.cookie, fileId)).statusCode).toBe(404);
    expect((await download(h.adminB, fileId)).statusCode).toBe(404);
    expect((await download(W.s1.cookie, fileId)).statusCode).toBe(404); // not used by anything they can see
    expect((await download(W.s1.guardianCookie, fileId)).statusCode).toBe(403);
    expect(
      (await h.app.inject({ method: 'GET', url: `/v1/files/${fileId}`, headers: ORIGIN }))
        .statusCode,
    ).toBe(401);
  });

  it('opens it to the students of a live quiz that shows it, and to nobody else', async () => {
    const aid = await W.newAssessment('Picture quiz');
    await made(
      h.call('PUT', `/quizzes/by-assessment/${aid}/settings`, W.teacher.cookie, {
        maxAttempts: 1,
        scoring: 'highest',
      }),
    );
    const questions = [
      {
        ref: 'q',
        type: 'true_false',
        prompt: 'Is this a triangle?',
        body: { correct: true },
        points: 1,
        mediaFileId: fileId,
      },
    ];
    await made(
      h.call('PUT', `/quizzes/by-assessment/${aid}/questions`, W.teacher.cookie, { questions }),
    );
    quizId = (
      await made<{ quiz: { id: string } }>(
        h.call('GET', `/quizzes/by-assessment/${aid}`, W.teacher.cookie),
      )
    ).quiz.id;
    // Still a draft: students cannot reach the picture.
    expect((await download(W.s1.cookie, fileId)).statusCode).toBe(404);
    await made(h.call('POST', `/quizzes/by-assessment/${aid}/go-live`, W.teacher.cookie));
    expect((await download(W.s1.cookie, fileId)).statusCode).toBe(200);
    expect((await download(W.outsider.cookie, fileId)).statusCode).toBe(404); // not in the course
    expect((await download(WB.s1.cookie, fileId)).statusCode).toBe(404); // another organization

    // The student's quiz page tells them there is an image to show.
    const at = await startAttempt(h, W.s1.cookie, quizId);
    const view = await made<{ questions: { media: { id: string; kind: string } | null }[] }>(
      h.call('GET', `/quizzes/my-attempts/${at}`, W.s1.cookie),
    );
    expect(view.questions[0]?.media).toEqual({ id: fileId, kind: 'image' });
  });
});

describe('media and drawing questions', () => {
  it('accepts an image or audio clip on a question and nothing else', async () => {
    const image = (await send(W.teacher.cookie, png())).id;
    const audio = (await send(W.teacher.cookie, mp3(), 'clip.mp3')).id;
    const doc = (await send(W.teacher.cookie, pdf(), 'doc.pdf')).id;
    const aid = await W.newAssessment('Media quiz');
    await made(
      h.call('PUT', `/quizzes/by-assessment/${aid}/settings`, W.teacher.cookie, {
        maxAttempts: 1,
        scoring: 'highest',
      }),
    );
    const q = (
      mediaFileId: string | null,
      type = 'true_false',
      body: unknown = { correct: true },
    ) => [{ ref: 'a', type, prompt: 'Look', body, points: 1, mediaFileId }];
    const put = (questions: unknown[]) =>
      h.call('PUT', `/quizzes/by-assessment/${aid}/questions`, W.teacher.cookie, { questions });

    expect((await put(q(image))).statusCode).toBe(200);
    expect((await put(q(audio))).statusCode).toBe(200);
    for (const bad of [doc, randomUUID()]) {
      const r = await put(q(bad));
      expect(r.statusCode).toBe(400);
      expect(JSON.stringify(r.json())).toContain('mediaFileId');
    }
    const onAudio = await put(q(audio, 'drawing', { width: 600, height: 400 }));
    expect(onAudio.statusCode).toBe(400); // a drawing can only sit on an image
    expect((await put(q(image, 'drawing', { width: 600, height: 400 }))).statusCode).toBe(200);
    // Another organization's file id is simply unknown.
    const foreign = (await send(WB.teacher.cookie, png())).id;
    expect((await put(q(foreign))).statusCode).toBe(400);
  });

  it('takes a drawing, holds it for the teacher to mark, and shows it back after publishing', async () => {
    const aid = await W.newAssessment('Drawing quiz');
    const { quizId, ids } = await openQuiz(h, W, aid, {}, [
      {
        ref: 'd',
        type: 'drawing',
        prompt: 'Draw a triangle',
        body: { width: 400, height: 300 },
        points: 4,
      },
    ]);
    const strokes = { strokes: [{ c: '#000000', w: 3, p: [10, 10, 100, 10, 55, 90, 10, 10] }] };
    const at = await startAttempt(h, W.s1.cookie, quizId);
    const view = await made<{ questions: { type: string; view: Record<string, number> }[] }>(
      h.call('GET', `/quizzes/my-attempts/${at}`, W.s1.cookie),
    );
    expect(view.questions[0]?.view).toEqual({ width: 400, height: 300 });

    for (const bad of [
      { strokes: 'x' },
      { strokes: [{ c: 'red', w: 0, p: [1, 2] }] },
      { strokes: [{ c: 'red', w: 2, p: Array(7000).fill(1) }] },
      'nope',
    ]) {
      const r = await h.call('PUT', `/quizzes/my-attempts/${at}/answers`, W.s1.cookie, {
        answers: { [ids.d as string]: bad },
      });
      expect(r.statusCode).toBe(400);
    }
    await made(
      h.call('PUT', `/quizzes/my-attempts/${at}/answers`, W.s1.cookie, {
        answers: { [ids.d as string]: strokes },
      }),
    );
    expect(
      (
        await made<{ status: string }>(
          h.call('POST', `/quizzes/my-attempts/${at}/submit`, W.s1.cookie),
        )
      ).status,
    ).toBe('submitted');
    const marked = await made<{ score: number }>(
      h.call('PUT', `/quizzes/attempts/${at}/marks`, W.teacher.cookie, {
        marks: [{ questionId: ids.d, points: 3, feedback: 'Close' }],
      }),
    );
    expect(marked.score).toBe(3);
    expect((await h.call('POST', `/assessments/${aid}/publish`, W.teacher.cookie)).statusCode).toBe(
      204,
    );
    const review = await made<{
      score: number;
      questions: { answer: typeof strokes; awarded: number }[];
    }>(h.call('GET', `/quizzes/my-attempts/${at}`, W.s1.cookie));
    expect(review.score).toBe(3);
    expect(review.questions[0]?.answer).toEqual(strokes);

    // An empty canvas is a skipped question: nothing to mark, so it grades straight away.
    const aid2 = await W.newAssessment('Blank drawing');
    const q2 = await openQuiz(h, W, aid2, {}, [
      { ref: 'd', type: 'drawing', prompt: 'Draw', body: { width: 400, height: 300 }, points: 4 },
    ]);
    const at2 = await startAttempt(h, W.s2.cookie, q2.quizId);
    expect(
      (
        await made<{ status: string }>(
          h.call('POST', `/quizzes/my-attempts/${at2}/submit`, W.s2.cookie),
        )
      ).status,
    ).toBe('graded');
  });
});
