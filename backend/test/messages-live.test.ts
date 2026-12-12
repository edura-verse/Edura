import { afterAll, beforeAll, expect, it } from 'vitest';
import { MAX_STREAMS_PER_USER } from '../src/modules/messages/application/live.js';
import { harness } from './harness.js';

// The live stream over a real socket (inject cannot read a response that never ends).
let h: Awaited<ReturnType<typeof harness>>;
let base: string;
const streams: AbortController[] = [];
beforeAll(async () => {
  h = await harness();
  await h.app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(h.app.getHttpServer().address() as { port: number }).port}/v1`;
}, 120_000);
afterAll(async () => {
  for (const c of streams) c.abort();
  await h?.close();
});

const connect = async (cookie: string) => {
  const c = new AbortController();
  streams.push(c);
  const res = await fetch(`${base}/messages/stream`, { headers: { cookie }, signal: c.signal });
  return { res, abort: () => c.abort() };
};

/** Reads the stream until a `data:` event arrives (or fails after `ms`). */
async function nextEvent(res: Response, ms = 5000): Promise<unknown> {
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const dec = new TextDecoder();
  let buf = '';
  const deadline = Date.now() + ms;
  try {
    while (Date.now() < deadline) {
      const { value, done } = await Promise.race([
        reader.read(),
        new Promise<never>((_, no) => setTimeout(() => no(new Error('no event')), ms)),
      ]);
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const line = buf.split('\n').find((l) => l.startsWith('data: '));
      if (line) return JSON.parse(line.slice(6));
    }
    throw new Error('no event');
  } finally {
    reader.releaseLock();
  }
}

it('pushes the conversation id, and nothing else, to the recipient when a message is sent', async () => {
  const teacher = await h.teacher(h.adminA);
  const live = await connect(teacher.cookie);
  expect(live.res.status).toBe(200);
  expect(live.res.headers.get('content-type')).toContain('text/event-stream');
  expect(live.res.headers.get('cache-control')).toContain('no-transform');

  const opened = await h.call('POST', '/messages/threads', h.adminA, {
    toUserId: teacher.userId,
    body: 'Staff meeting at 2',
  });
  expect(opened.statusCode).toBe(201);
  const { id } = opened.json() as { id: string };
  expect(await nextEvent(live.res)).toEqual({ threadId: id }); // no message text in the event
  live.abort();
});

it('marks the echo to the sender’s own open tabs as mine (no new-message sound there)', async () => {
  const teacher = await h.teacher(h.adminA);
  const mine = await connect(h.adminA);
  const opened = await h.call('POST', '/messages/threads', h.adminA, {
    toUserId: teacher.userId,
    body: 'Echo check',
  });
  const { id } = opened.json() as { id: string };
  expect(await nextEvent(mine.res)).toEqual({ threadId: id, mine: true });
  mine.abort();
});

it('ticks my message: sent, delivered once their Edura fetches it, read once they open it', async () => {
  const teacher = await h.teacher(h.adminA);
  const opened = await h.call('POST', '/messages/threads', h.adminA, {
    toUserId: teacher.userId,
    body: 'Hello',
  });
  const { id } = opened.json() as { id: string };
  const status = async () =>
    (
      (await h.call('GET', `/messages/threads/${id}`, h.adminA)).json() as {
        messages: { status?: string }[];
      }
    ).messages.at(-1)?.status;
  expect(await status()).toBe('sent');
  await h.call('GET', '/messages/unread', teacher.cookie); // their top bar, on any page
  expect(await status()).toBe('delivered');
  const theirs = (await h.call('GET', `/messages/threads/${id}`, teacher.cookie)).json() as {
    messages: { status?: string }[];
  };
  expect(theirs.messages.at(-1)?.status).toBeUndefined(); // no ticks on messages to me
  expect(await status()).toBe('read');
});

it('passes "typing" to the other person, and to no one outside the chat', async () => {
  const teacher = await h.teacher(h.adminA);
  const opened = await h.call('POST', '/messages/threads', h.adminA, {
    toUserId: teacher.userId,
    body: 'Are you free?',
  });
  const { id } = opened.json() as { id: string };
  const live = await connect(teacher.cookie);
  expect((await h.call('POST', `/messages/threads/${id}/typing`, h.adminA)).statusCode).toBe(204);
  expect(await nextEvent(live.res)).toEqual({ threadId: id, typing: true });
  expect((await h.call('POST', `/messages/threads/${id}/typing`, h.adminB)).statusCode).toBe(404);
  live.abort();
});

it('refuses a visitor without a session', async () => {
  expect((await connect('')).res.status).toBe(401);
});

it(`caps one person at ${MAX_STREAMS_PER_USER} open streams`, async () => {
  const open = [];
  for (let i = 0; i < MAX_STREAMS_PER_USER; i++) open.push(await connect(h.adminB));
  expect(open.every((s) => s.res.status === 200)).toBe(true);
  expect((await connect(h.adminB)).res.status).toBe(429);
  for (const s of open) s.abort();
});
