import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';
import { startMockS3 } from './mock-s3.js';
import { buildWorld, made, type World } from './quiz-world.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let W: World;
let mock: Awaited<ReturnType<typeof startMockS3>>;
let chat: string; // teacher <-> s1

const ORIGIN = { origin: 'http://localhost:3000' };
const jpeg = (size = 64) => {
  const b = Buffer.alloc(size, 7);
  Buffer.from([0xff, 0xd8, 0xff]).copy(b);
  return b;
};
const webm = () => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(60, 1)]);

const upload = (cookie: string, body: Buffer, query = 'name=pic.jpg') =>
  h.app.inject({
    method: 'POST',
    url: `/v1/messages/upload?${query}`,
    headers: { cookie, ...ORIGIN, 'content-type': 'application/octet-stream' },
    payload: body,
  });
const uploaded = async (cookie: string, body = jpeg(), query?: string) =>
  (await upload(cookie, body, query)).json() as { id: string; kind: string };
const fetchFile = (cookie: string, id: string, path = 'files', headers = {}) =>
  h.app.inject({
    method: 'GET',
    url: `/v1/messages/${path}/${id}`,
    headers: { cookie, ...ORIGIN, ...headers },
  });
const say = (cookie: string, threadId: string, payload: unknown) =>
  h.call('POST', `/messages/threads/${threadId}/messages`, cookie, payload);
type Msg = {
  body: string;
  file?: { id: string; kind: string; name: string; size: number; duration: number | null };
};
const messages = async (cookie: string, id: string) =>
  (await made<{ messages: Msg[] }>(h.call('GET', `/messages/threads/${id}`, cookie))).messages;

beforeAll(async () => {
  mock = await startMockS3('R2KEY');
  h = await harness({
    R2_ENDPOINT: mock.endpoint,
    R2_ACCESS_KEY_ID: 'R2KEY',
    R2_SECRET_ACCESS_KEY: 'R2SECRET',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_WRITES_PER_MINUTE: '1000000',
  });
  W = await buildWorld(h, h.adminA, h.A.slug);
  chat = (
    await made<{ id: string }>(
      h.call('POST', '/messages/threads', W.teacher.cookie, {
        toUserId: W.s1.userId,
        body: 'Hello',
      }),
    )
  ).id;
}, 240_000);
afterAll(async () => {
  await h.close();
  await mock.close();
});

describe('files in chats', () => {
  it('lets a student send a photo with a caption that only the two of them can open', async () => {
    const f = await uploaded(W.s1.cookie);
    expect(f.kind).toBe('image');
    expect((await say(W.s1.cookie, chat, { fileId: f.id, body: 'My homework' })).statusCode).toBe(
      204,
    );
    const last = (await messages(W.teacher.cookie, chat)).at(-1);
    expect(last).toMatchObject({ body: 'My homework', file: { id: f.id, kind: 'image' } });

    const mine = await fetchFile(W.teacher.cookie, f.id);
    expect(mine.statusCode).toBe(200);
    expect(mine.headers['content-type']).toBe('image/jpeg');
    expect(mine.headers['x-content-type-options']).toBe('nosniff');
    expect(mine.headers['content-disposition']).toMatch(/^inline/);
    expect(mine.rawPayload.equals(jpeg())).toBe(true);
    // Someone outside the chat, even staff on the same campus, cannot open it by id.
    for (const cookie of [W.s2.cookie, W.otherTeacher.cookie, h.adminB])
      expect((await fetchFile(cookie, f.id)).statusCode).toBe(404);
    // Nor through the campus files route used for quiz and lesson media.
    const viaFiles = await h.app.inject({
      method: 'GET',
      url: `/v1/files/${f.id}`,
      headers: { cookie: W.teacher.cookie, ...ORIGIN },
    });
    expect(viaFiles.statusCode).toBe(404);
  });

  it('shows the super admin the file in review, and only there', async () => {
    const f = await uploaded(W.teacher.cookie);
    await say(W.teacher.cookie, chat, { fileId: f.id });
    expect((await fetchFile(h.adminA, f.id, 'review/files')).statusCode).toBe(200);
    expect((await fetchFile(W.teacher.cookie, f.id, 'review/files')).statusCode).toBe(403);
    const review = await made<{ messages: Msg[] }>(
      h.call('GET', `/messages/review/${chat}`, h.adminA),
    );
    expect(review.messages.at(-1)?.file?.id).toBe(f.id);
  });

  it('sends a file without text, and lists it by what it is', async () => {
    const v = await uploaded(W.teacher.cookie, webm(), 'name=voice.webm&voice=1&duration=42');
    expect(v.kind).toBe('voice');
    expect((await say(W.teacher.cookie, chat, { fileId: v.id })).statusCode).toBe(204);
    const list = await made<{ id: string; last: string }[]>(
      h.call('GET', '/messages/threads', W.s1.cookie),
    );
    expect(list.find((t) => t.id === chat)?.last).toBe('Voice message (0:42)');
    expect((await messages(W.s1.cookie, chat)).at(-1)?.file).toMatchObject({
      kind: 'voice',
      duration: 42,
    });
  });

  it("refuses someone else's file, a file sent twice, and an empty message", async () => {
    const f = await uploaded(W.teacher.cookie);
    expect((await say(W.s1.cookie, chat, { fileId: f.id })).statusCode).toBe(404);
    expect((await say(W.teacher.cookie, chat, { fileId: f.id })).statusCode).toBe(204);
    expect((await say(W.teacher.cookie, chat, { fileId: f.id })).statusCode).toBe(404);
    expect((await say(W.teacher.cookie, chat, { body: '  ' })).statusCode).toBe(400);
    expect((await say(W.teacher.cookie, chat, {})).statusCode).toBe(400);
  });

  it('starts a new chat with a file', async () => {
    const f = await uploaded(h.adminA);
    const r = await h.call('POST', '/messages/threads', h.adminA, {
      toUserId: W.s2.userId,
      fileId: f.id,
    });
    expect(r.statusCode).toBe(201);
    const { id } = r.json() as { id: string };
    expect((await messages(W.s2.cookie, id))[0]?.file?.id).toBe(f.id);
  });

  it('refuses what is not on the list, and files over the cap', async () => {
    const html = await upload(
      W.s1.cookie,
      Buffer.from('<html><script>alert(1)</script>'),
      'name=a.html',
    );
    expect(html.statusCode).toBe(415);
    const zip = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.alloc(40)]);
    expect((await upload(W.s1.cookie, zip, 'name=a.zip')).statusCode).toBe(415);
    expect((await upload(W.s1.cookie, jpeg(5 * 1024 * 1024 + 1))).statusCode).toBe(413);
    expect((await upload(W.s1.cookie, jpeg(), 'name=v&voice=1')).statusCode).toBe(415); // not a recording
    const anon = await h.app.inject({
      method: 'POST',
      url: '/v1/messages/upload?name=a.jpg',
      headers: { ...ORIGIN, 'content-type': 'application/octet-stream' },
      payload: jpeg(),
    });
    expect(anon.statusCode).toBe(401);
  });

  it('serves byte ranges (video seeking) and downloads documents', async () => {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(100, 0x20)]);
    const d = await uploaded(W.teacher.cookie, pdf, 'name=fees%20list.pdf');
    await say(W.teacher.cookie, chat, { fileId: d.id });
    const whole = await fetchFile(W.s1.cookie, d.id);
    expect(whole.headers['content-disposition']).toBe(
      "attachment; filename*=UTF-8''fees%20list.pdf",
    );
    const part = await fetchFile(W.s1.cookie, d.id, 'files', { range: 'bytes=2-5' });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 2-5/${pdf.length}`);
    expect(part.rawPayload.toString()).toBe('DF-1');
    const tail = await fetchFile(W.s1.cookie, d.id, 'files', { range: 'bytes=-3' });
    expect(tail.rawPayload.length).toBe(3);
    const past = await fetchFile(W.s1.cookie, d.id, 'files', { range: 'bytes=9999-' });
    expect(past.statusCode).toBe(416);
  });
});
