import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyOp, type Board, bounds, hit, moved, pdfFromJpeg } from '../lib/board';
import {
  activeCues,
  gridRects,
  PART_BYTES,
  PartBuffer,
  pickMime,
  timeLeft,
  wrapLines,
} from '../lib/recording';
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

describe('recording helpers', () => {
  it('records MP4 only, preferring AAC audio', () => {
    expect(pickMime(() => true)).toBe('video/mp4;codecs=avc1,mp4a.40.2');
    expect(pickMime((t) => t.endsWith('opus'))).toBe('video/mp4;codecs=avc1,opus');
    expect(pickMime((t) => t.startsWith('video/webm'))).toBeNull();
  });

  it('cuts the stream into equal 5 MiB parts with only the last one smaller', async () => {
    const b = new PartBuffer();
    b.add(new Blob([new Uint8Array(3 * 1024 * 1024)]));
    expect(b.take()).toEqual([]);
    b.add(new Blob([new Uint8Array(8 * 1024 * 1024)])); // 11 MiB held
    const full = b.take();
    expect(full.map((p) => [p.n, p.blob.size])).toEqual([
      [1, PART_BYTES],
      [2, PART_BYTES],
    ]);
    b.add(new Blob([new Uint8Array(10)]));
    const last = b.take(true);
    expect(last.map((p) => [p.n, p.blob.size])).toEqual([[3, 1024 * 1024 + 10]]);
    expect(b.take(true)).toEqual([]); // nothing left
    // the bytes come out in order
    const c = new PartBuffer(4);
    c.add(new Blob(['abc']));
    c.add(new Blob(['defgh']));
    const parts = c.take(true);
    expect(await Promise.all(parts.map((p) => p.blob.text()))).toEqual(['abcd', 'efgh']);
  });

  it('says how long a recording stays, then that it is gone', () => {
    const now = Date.parse('2026-12-09T10:00:00Z');
    const at = (ms: number) => new Date(now + ms).toISOString();
    expect(timeLeft(at(51.5 * 3600_000), now)).toBe('Available for 51 more hours');
    expect(timeLeft(at(1 * 3600_000 + 5), now)).toBe('Available for 1 more hour');
    expect(timeLeft(at(40 * 60_000), now)).toBe('Available for 40 more minutes');
    expect(timeLeft(at(20_000), now)).toBe('Available for 1 more minute');
    expect(timeLeft(at(0), now)).toBeNull();
    expect(timeLeft(null, now)).toBeNull();
  });

  it('lays out up to 9 cameras in a grid', () => {
    expect(gridRects(1, 1280, 720, 0)).toEqual([{ x: 0, y: 0, w: 1280, h: 720 }]);
    const four = gridRects(4, 1280, 720, 0);
    expect(four.map((r) => [r.x, r.y, r.w, r.h])).toEqual([
      [0, 0, 640, 360],
      [640, 0, 640, 360],
      [0, 360, 640, 360],
      [640, 360, 640, 360],
    ]);
    expect(gridRects(12, 1280, 720)).toHaveLength(9);
    expect(gridRects(0, 1280, 720)).toEqual([]);
  });

  it('shows the cues on screen at a moment, the latest two', () => {
    const c = (s: number, e: number, text: string) => ({
      startMs: s,
      endMs: e,
      name: 'A',
      text,
    });
    const list = [c(0, 3000, 'a'), c(1000, 4000, 'b'), c(2000, 5000, 'c'), c(6000, 8000, 'd')];
    expect(activeCues(list, 2500).map((x) => x.text)).toEqual(['b', 'c']);
    expect(activeCues(list, 5500)).toEqual([]);
    expect(activeCues(list, 3000).map((x) => x.text)).toEqual(['b', 'c']); // end is exclusive
  });

  it('wraps a subtitle to the frame width', () => {
    const measure = (s: string) => s.length * 10;
    expect(wrapLines('one two three four', 100, measure)).toEqual(['one two', 'three four']);
    expect(wrapLines('supercalifragilistic', 50, measure)).toEqual(['supercalifragilistic']);
  });
});
