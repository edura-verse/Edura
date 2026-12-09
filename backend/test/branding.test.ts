import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, seedTenant } from './fixtures.js';
import { harness } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness();
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('public branding', () => {
  it('answers name, colour and logo for an active school, nothing private', async () => {
    const t = await seedTenant(h.db, 'brandme');
    const owner = (await h.login({ email: t.ownerEmail, password: PASSWORD })).cookie;
    await h.ok(
      h.call('PUT', '/settings', owner, {
        displayName: 'Beacon School',
        brandColor: '#aa3366',
        address: '1 Secret Street',
        phone: '0300 0000000',
      }),
      204,
    );
    const put = await h.app.inject({
      method: 'PUT',
      url: '/v1/settings/logo',
      headers: {
        cookie: owner,
        origin: 'http://localhost:3000',
        'content-type': 'application/octet-stream',
      },
      payload: PNG,
    });
    expect(put.statusCode).toBe(204);

    const r = await h.app.inject({ method: 'GET', url: `/v1/branding/${t.slug}` });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({
      code: t.slug,
      name: 'Beacon School',
      brandColor: '#aa3366',
      hasLogo: true,
    });
    expect(r.body).not.toMatch(/Secret Street|0300/);

    const logo = await h.app.inject({ method: 'GET', url: `/v1/branding/${t.slug}/logo` });
    expect(logo.statusCode).toBe(200);
    expect(logo.headers['content-type']).toBe('image/png');
    expect(logo.headers['cache-control']).toBe('public, max-age=300');
    expect(logo.rawPayload.equals(PNG)).toBe(true);

    const me = await h.ok<{ brandColor: string | null; hasLogo: boolean }>(
      h.call('GET', '/auth/me', owner),
    );
    expect(me.brandColor).toBe('#aa3366');
    expect(me.hasLogo).toBe(true);
  }, 60_000);

  it('treats unknown, malformed and not-active codes the same: 404', async () => {
    const t = await seedTenant(h.db, 'brandoff');
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(sql`update institutions set status = 'suspended' where id = ${t.institutionId}`),
    );
    for (const code of [t.slug, 'no-such-school', 'BAD_CODE', 'a'])
      for (const path of [`/v1/branding/${code}`, `/v1/branding/${code}/logo`]) {
        const r = await h.app.inject({ method: 'GET', url: path });
        expect(r.statusCode, path).toBe(404);
      }
  }, 60_000);
});
