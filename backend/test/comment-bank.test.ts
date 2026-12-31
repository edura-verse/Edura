import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;

beforeAll(async () => {
  h = await harness();
}, 240_000);
afterAll(async () => {
  await h.close();
});

interface Comment {
  id: string;
  category: string;
  text: string;
}

describe('comment bank', () => {
  it('lets the author or an administrator change a comment, and nobody else', async () => {
    const author = await h.teacher(h.adminA);
    const other = await h.teacher(h.adminA);
    const { id } = await h.ok<{ id: string }>(
      h.call('POST', '/results/comments', author.cookie, {
        category: 'positive',
        text: 'Works carefully.',
      }),
      201,
    );
    const change = (cookie: string, text: string) =>
      h.call('PUT', `/results/comments/${id}`, cookie, { category: 'academic', text });
    const read = async () =>
      (await h.ok<Comment[]>(h.call('GET', '/results/comments', author.cookie))).find(
        (c) => c.id === id,
      );
    expect((await change(other.cookie, 'Not mine')).statusCode).toBe(404);
    expect((await change(h.adminB, 'Another school')).statusCode).toBe(404);
    expect((await change(author.cookie, 'x')).statusCode).toBe(400);
    expect((await change(author.cookie, 'Reads widely.')).statusCode).toBe(204);
    expect(await read()).toMatchObject({ category: 'academic', text: 'Reads widely.' });
    expect((await change(h.adminA, 'Reads very widely.')).statusCode).toBe(204);
    expect((await read())?.text).toBe('Reads very widely.');
  });
});
