import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyOp, type Board, bounds, hit, moved, pdfFromJpeg } from '../lib/board';
import { proxy } from '../proxy';

describe('whiteboard document', () => {
  const pen = (id: string, by = 't') => ({
    id,
    k: 'pen' as const,
    c: '#000000',
    s: 2,
    pts: [0, 0, 10, 10],
    by,
  });
  it('applies puts, deletes and clears; a later put of the same id wins', () => {
    const b: Board = {};
    applyOp(b, { t: 'put', o: [pen('a'), pen('b')] });
    applyOp(b, { t: 'put', o: [{ ...pen('a'), c: '#ff0000' }] });
    expect(b.a?.c).toBe('#ff0000');
    expect(Object.keys(b)).toEqual(['a', 'b']); // order (z-order) kept
    applyOp(b, { t: 'del', ids: ['a'] });
    expect(Object.keys(b)).toEqual(['b']);
    applyOp(b, { t: 'clear' });
    expect(b).toEqual({});
  });
  it('replaying the same ops in the server order gives every client the same board', () => {
    const ops = [
      { t: 'put', o: [pen('a')] },
      { t: 'put', o: [{ ...pen('a'), c: '#111111' }] },
      { t: 'del', ids: ['a'] },
      { t: 'put', o: [pen('b')] },
    ] as const;
    const one: Board = {};
    const two: Board = { a: pen('a') }; // applied its own op early (optimistic)
    for (const op of ops) {
      applyOp(one, op as never);
      applyOp(two, op as never);
    }
    expect(two).toEqual(one);
  });
  it('finds and moves objects', () => {
    const b: Board = {
      a: pen('a'),
      r: { id: 'r', k: 'rect', c: '#000000', s: 2, x: 50, y: 50, w: 20, h: 10 },
    };
    expect(hit(b, 60, 55, 2)?.id).toBe('r');
    expect(hit(b, 5, 5, 2)?.id).toBe('a');
    expect(hit(b, 200, 200, 2)).toBeNull();
    expect(bounds(moved(b.r as never, 5, -5))).toMatchObject({ x: 55, y: 45 });
    expect(moved(b.a as never, 1, 2).pts).toEqual([1, 2, 11, 12]);
  });
  it('exports a well-formed one-page PDF around the image', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = new Uint8Array(await pdfFromJpeg(jpeg, 400, 200).arrayBuffer());
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/MediaBox [0 0 300 150]');
    // every xref offset points at its object
    const xref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
    expect(offsets.map((o) => text.slice(o, o + 7))).toEqual(
      [1, 2, 3, 4, 5].map((n) => `${n} 0 obj`),
    );
  });
});

describe('meeting link opened while signed out', () => {
  afterEach(() => vi.unstubAllGlobals());
  const page = (path: string, cookie = '') =>
    new NextRequest(`http://localhost:3000${path}`, {
      headers: { 'sec-fetch-dest': 'document', ...(cookie ? { cookie } : {}) },
    });
  it('remembers the page, sends to sign-in, and opens the page once signed in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 401 })),
    );
    const out = await proxy(page('/meet/AbCdEfGhIjKlMnOpQrStUv'));
    expect(out.headers.get('location')).toBe('http://localhost:3000/');
    expect(out.cookies.get('edura_next')?.value).toBe('/meet/AbCdEfGhIjKlMnOpQrStUv');
    expect(out.cookies.get('edura_view')?.value).toBe('/login');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ institutionSlug: 'alpha', mustChangePassword: false })),
    );
    const back = await proxy(
      page('/alpha', 'edura_session=x; edura_next=%2Fmeet%2FAbCdEfGhIjKlMnOpQrStUv'),
    );
    expect(back.headers.get('x-middleware-rewrite')).toBe(
      'http://localhost:3000/meet/AbCdEfGhIjKlMnOpQrStUv',
    );
    expect(back.cookies.get('edura_next')?.value).toBe(''); // used once
  });
  it('never sends a signed-in person to a page outside Edura', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ institutionSlug: 'alpha', mustChangePassword: false })),
    );
    const out = await proxy(page('/alpha', 'edura_session=x; edura_next=%2F%2Fevil.example'));
    expect(out.headers.get('x-middleware-rewrite')).toBe('http://localhost:3000/dashboard');
  });
});
