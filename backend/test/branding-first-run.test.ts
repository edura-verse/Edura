import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stepAt, totpAt } from '../src/modules/identity/application/totp.js';
import { harness, uniq } from './harness.js';

let h: Awaited<ReturnType<typeof harness>>;
beforeAll(async () => {
  h = await harness({ RATE_LIMIT_IP_PER_MINUTE: '1000000', RATE_LIMIT_USER_PER_MINUTE: '1000000' });
}, 120_000);
afterAll(async () => {
  await h?.close();
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function unbase32(s: string): Buffer {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const c of s.replace(/=+$/, '')) {
    value = (value << 5) | A.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

interface Me {
  mfaRequired: boolean;
  mfaVerified: boolean;
  mustSetBranding: boolean;
  institutionName: string | null;
  brandColor: string | null;
  hasLogo: boolean;
  brandVersion: number;
}

/** A real sign-up, as the registration form sends it. */
async function signUp() {
  const slug = `zenith${uniq()}`.toLowerCase();
  const r = await h.app.inject({
    method: 'POST',
    url: '/v1/signup',
    remoteAddress: `198.51.100.${(Math.random() * 200 + 20) | 0}`,
    headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
    payload: {
      organizationName: 'Zenith Official Pvt Ltd',
      type: 'school',
      schoolCode: slug,
      address: '1 Test Road',
      city: 'Lahore',
      phone: '0300 1234567',
      contactEmail: 'office@zenith.test',
      adminName: 'Zenith Owner',
      email: `${slug}@example.test`,
      password: 'a long enough password',
      planKey: 'basic',
      students: 100,
      teachers: 10,
    },
  });
  expect(r.statusCode, r.body).toBe(201);
  return {
    slug,
    cookie: `edura_session=${r.cookies.find((c) => c.name === 'edura_session')?.value}`,
  };
}

/** Turns on two-step sign-in for the session, as the Security page does; returns the new session. */
async function enrol(cookie: string): Promise<string> {
  const { secret } = await h.ok<{ secret: string }>(h.call('POST', '/auth/mfa/setup', cookie));
  const r = await h.app.inject({
    method: 'POST',
    url: '/v1/auth/mfa/confirm',
    headers: { cookie, origin: 'http://localhost:3000', 'content-type': 'application/json' },
    payload: { code: totpAt(unbase32(secret), stepAt(Date.now())) },
  });
  expect(r.statusCode, r.body).toBe(200);
  return `edura_session=${r.cookies.find((c) => c.name === 'edura_session')?.value}`;
}

const me = (cookie: string) => h.ok<Me>(h.call('GET', '/auth/me', cookie));
describe('first sign-in of a new organization: two-step sign-in, then branding', () => {
  it('holds a new owner on branding, which comes after two-step sign-in, and a save opens the portal at once', async () => {
    const { slug, cookie } = await signUp();

    // First: the portal still asks for two-step sign-in, and branding is waiting behind it.
    const first = await me(cookie);
    expect(first.mfaRequired).toBe(true);
    expect(first.mfaVerified).toBe(false);
    expect(first.mustSetBranding).toBe(true);
    expect((await h.call('GET', '/settings', cookie)).json().code).toBe(
      'AUTH_MFA_VERIFICATION_REQUIRED',
    );

    // Two-step sign-in turned on: the settings open, and branding is still pending.
    const verified = await enrol(cookie);
    const second = await me(verified);
    expect(second.mfaVerified).toBe(true);
    expect(second.mustSetBranding).toBe(true);
    const settings = await h.ok<{ brandingPending: boolean; slug: string }>(
      h.call('GET', '/settings', verified),
    );
    expect(settings).toMatchObject({ brandingPending: true, slug });

    // Only the people who can set branding are held: a teacher of the same organization is not.
    const teacher = await h.teacher(verified);
    expect((await me(teacher.cookie)).mustSetBranding).toBe(false);

    // Both a name and a colour are required.
    for (const bad of [
      {},
      { displayName: 'Z', brandColor: '#1f4d3d' },
      { displayName: 'Zenith Official', brandColor: 'green' },
      { displayName: 'Zenith Official' },
    ])
      expect((await h.call('PUT', '/settings/branding', verified, bad)).statusCode).toBe(400);
    expect((await me(verified)).mustSetBranding).toBe(true);

    // A logo first (its own call), then the name and colour: the next request already shows it all.
    const put = await h.app.inject({
      method: 'PUT',
      url: '/v1/settings/logo',
      headers: {
        cookie: verified,
        'content-type': 'application/octet-stream',
        origin: 'http://localhost:3000',
      },
      payload: PNG,
    });
    expect(put.statusCode).toBe(204);
    const withLogo = await me(verified);
    expect(withLogo.hasLogo).toBe(true);
    expect(withLogo.brandVersion).toBeGreaterThan(0);
    expect(withLogo.mustSetBranding).toBe(true); // a logo alone does not finish the step

    await h.ok(
      h.call('PUT', '/settings/branding', verified, {
        displayName: 'Zenith Official',
        brandColor: '#1F4D3D',
      }),
      204,
    );
    const done = await me(verified);
    expect(done.mustSetBranding).toBe(false);
    expect(done.institutionName).toBe('Zenith Official');
    expect(done.brandColor).toBe('#1f4d3d');
    expect(done.hasLogo).toBe(true);
    expect(done.brandVersion).toBeGreaterThan(withLogo.brandVersion);

    // What a student or a parent sees on the school's own address and sign-in page.
    const pub = await h.app.inject({ method: 'GET', url: `/v1/branding/${slug}` });
    expect(pub.json()).toEqual({
      code: slug,
      name: 'Zenith Official',
      brandColor: '#1f4d3d',
      hasLogo: true,
    });

    // Saving again later (the Branding tab) works and changes the name and colour the same way.
    await h.ok(
      h.call('PUT', '/settings/branding', verified, {
        displayName: 'Zenith Official School',
        brandColor: '#234690',
      }),
      204,
    );
    const later = await me(verified);
    expect(later).toMatchObject({
      mustSetBranding: false,
      institutionName: 'Zenith Official School',
      brandColor: '#234690',
    });
  }, 120_000);

  it('does not hold an organization that already exists', async () => {
    // An organization made before this step (or by any path but sign-up) is not pending.
    expect((await me(h.adminA)).mustSetBranding).toBe(false);
    expect((await me(h.adminB)).mustSetBranding).toBe(false);
    expect(
      (await h.ok<{ brandingPending: boolean }>(h.call('GET', '/settings', h.adminA)))
        .brandingPending,
    ).toBe(false);
  }, 120_000);
});
