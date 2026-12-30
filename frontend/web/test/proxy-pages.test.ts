// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const root = join(__dirname, '..', 'app');
const dirs = (at: string) =>
  readdirSync(at, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
/** Every folder that becomes a top-level address: not a group "(app)" or a parameter "[portal]". */
const SEGMENTS = [...dirs(root), ...dirs(join(root, '(app)'))].filter((n) => /^[a-z]/.test(n));
/** Signed-out pages: a signed-in visitor is sent to the dashboard from these on purpose. */
const SIGNED_OUT = new Set(['login', 'signup']);

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({ institutionSlug: 'beacon', mustChangePassword: false }, { status: 200 }),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('the address mask', () => {
  it('reopens every signed-in page after a refresh instead of falling back to the dashboard', async () => {
    const { proxy } = await import('../proxy');
    const lost: string[] = [];
    for (const [i, seg] of SEGMENTS.filter((s) => !SIGNED_OUT.has(s)).entries()) {
      const r = await proxy(
        new NextRequest('http://localhost:3000/beacon', {
          headers: {
            host: 'localhost:3000',
            cookie: `edura_view=/${seg}/x`,
            // One address each, so the page rate limit never gets in the way.
            'x-forwarded-for': `10.0.${Math.floor(i / 200)}.${i % 200}`,
            'sec-fetch-dest': 'empty',
          },
        }),
      );
      const to = r.headers.get('x-middleware-rewrite');
      if (!to || new URL(to).pathname !== `/${seg}/x`) lost.push(seg);
    }
    expect(SEGMENTS.length).toBeGreaterThan(30);
    expect(lost).toEqual([]);
  });

  it('no organization can take one of those names as its code', () => {
    const src = readFileSync(
      join(__dirname, '../../../backend/src/modules/tenancy/http/signup.controller.ts'),
      'utf8',
    );
    const block = src.slice(src.indexOf('export const RESERVED'));
    const reserved = new Set(
      [...block.slice(0, block.indexOf(']);')).matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]),
    );
    // A code is at least three characters.
    expect(SEGMENTS.filter((s) => s.length >= 3 && !reserved.has(s))).toEqual([]);
  });
});
