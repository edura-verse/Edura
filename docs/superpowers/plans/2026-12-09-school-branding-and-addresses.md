# School Branding and School Web Addresses Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every school sees its own logo and colour across Edura (web and Flutter), and every school gets its own web address `<school-code>.<edura-domain>` (for example `beacon.edura.com`, `beacon.edura.ai` or `beacon.edura.io`, whichever domain the owner buys at release).

**Architecture:** No new tables. The logo (`institution_settings.logo`) and colour (`institution_settings.brand_color`) already exist and already print on vouchers, letters and certificates; this plan shows them in the app bar, the sign-in page, report cards and the Flutter app. The web address is the school code that every institution already has (`institutions.slug`, unique, DNS-safe, already the address-bar mask `edura.<tld>/<code>`) used as a subdomain of one configurable root domain `SITE_DOMAIN`. One wildcard DNS record and one wildcard tunnel route on the owner's own domain carry every school: Cloudflare's free certificate covers `*.<domain>`, so no per-school cost and no Cloudflare for SaaS.

**Tech Stack:** NestJS 12 on Fastify 5, Drizzle + PostgreSQL 18, zod 4, vitest (embedded Postgres), Next.js 16 (proxy.ts), Flutter (frontend/mobile), Terraform (Cloudflare provider 5).

**Spec:** this plan's Decisions section (owner request 2026-12-09: "own branding" step A + "own web address", the address being `<organization>.edura.<any extension>` on the domain the owner buys at release).

## Decisions (read first)

- **D1 One root domain, any extension.** Nothing in code names `.com`, `.ai` or `.io`. The root domain comes from one setting, `SITE_DOMAIN` (`edura.com`, `edura.ai`, ...), filled automatically from the existing `/edura/site-url` parameter on Domain day. If the owner later buys a second extension, a Cloudflare redirect rule sends it to the primary one (no code).
- **D2 The "organization name" in the address is the school code** the school chose at sign-up (`institutions.slug`, format `^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$`, unique, reserved words refused). It is already a valid DNS label. An organization with several institutes: every institute's code works, and each opens that institute. No new column. (A separate group-wide name is a later, small change: say so if wanted.)
- **D3 Every plan gets the address.** It costs nothing to run (one wildcard record). If the owner wants it Enterprise-only, Task 3 has a one-line switch marked `ENTERPRISE_ONLY_ADDRESS`.
- **D4 The main domain keeps** the public site, sign-up, the owner portal and sign-in for everyone. A school address shows that school's sign-in page and then the app. The owner portal path answers 404 on every school address (Cloudflare Access guards only the main host).
- **D5 Colour is an accent only:** a band on the app bar, the sign-in card and the report card header (vouchers and letters already use it). It never recolours buttons or text, so contrast stays as designed.
- **D6 Sessions stay per address.** The session cookie is `__Host-` (one host only), so signing in at `beacon.edura.com` does not sign you in at `edura.com` and the reverse. This is the safe default; no cross-host sign-in is built.
- **D7 Not in this plan:** HTML emails (emails are plain text today), schools bringing their own domain (`portal.beaconschool.edu.pk`, needs Cloudflare for SaaS: later, Enterprise), a group-wide address name.

## Global Constraints

- No migration. No new dependency (web, backend or Flutter).
- Public routes return only: school display name, colour, whether there is a logo, and the logo bytes. Never address, phone, email, bank details or anything about people.
- Public branding answers only for institutions with `status = 'active'`; anything else is 404 (`RESOURCE_NOT_FOUND`), the same as an unknown code.
- The owner-portal path must 404 on any school address.
- `SITE_DOMAIN` empty (today, and in development unless set) = the feature is off: the app behaves exactly as now.
- Colour values: only `#rrggbb` (the existing settings validator); anything else falls back to Edura's colour.
- Biome: `corepack pnpm exec biome check --write <changed files>` only, never whole folders.
- Never merge to main; branch `feat/school-branding`; never touch the owner's uncommitted files in `/home/hassan-ali/Eduverse` (work in a worktree).
- Mobile parity rule: every visible change also lands in the Flutter app (Task 6).
- User guide must change in the same branch (Task 8).

## Review Focus

- `https://beacon.<domain>/<PORTAL_PATH>` must answer 404, never the owner portal → test in Task 3.
- A host like `beacon.<domain>.evil.com`, `a.b.<domain>`, `BEACON.<Domain>` with a port, or a code with `_` must not be treated as a school → tests in Task 2 (`schoolFromHost`) and Task 3 (origin check).
- A pending or suspended school's code must look exactly like an unknown code (404 everywhere, sign-in page sends you to the main domain) → test in Task 1.
- A person signing in at `beacon.<domain>` who is not a member of Beacon gets a clear message, not a sign-in into another school → test in Task 4.
- A corrupt or very large stored logo must not break the app bar or the report card (image fails quietly, layout unchanged) → the `onError` hide in Task 5 and the Flutter `errorBuilder` in Task 6.

---

### Task 0: Workspace

**Files:** none changed.

- [ ] **Step 1: Worktree from main**

```bash
cd /home/hassan-ali/Eduverse && git fetch -q origin main
git worktree add -b feat/school-branding /home/hassan-ali/Eduverse-branding origin/main
cd /home/hassan-ali/Eduverse-branding && corepack pnpm install --prefer-offline --ignore-scripts
cd node_modules/.pnpm/@embedded-postgres+linux-x64*/node_modules/@embedded-postgres/linux-x64 && node scripts/hydrate-symlinks.js
```

- [ ] **Step 2: Baseline**

Run: `cd /home/hassan-ali/Eduverse-branding/backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/organizations.test.ts && cd ../frontend/web && corepack pnpm exec vitest run test/client-ip.test.ts`
Expected: PASS. If not, stop and report.

---

### Task 1: Public branding routes + colour and logo in `/auth/me`

**Files:**
- Create: `backend/src/modules/academics/http/branding.controller.ts`
- Modify: `backend/src/app.module.ts:139` (register the controller next to `AcademicsController`)
- Modify: `backend/src/modules/identity/http/auth.controller.ts:207-260` (`me`)
- Test: `backend/test/branding.test.ts`

**Interfaces:**
- Produces: `GET /v1/branding/:code` → `{ code: string; name: string; brandColor: string | null; hasLogo: boolean }` (404 `RESOURCE_NOT_FOUND` if unknown or not active). `GET /v1/branding/:code/logo` → image bytes, `content-type` image/png or image/jpeg, `cache-control: public, max-age=300`. `/v1/auth/me` gains `brandColor: string | null` and `hasLogo: boolean`.

- [ ] **Step 1: Write the failing test** `backend/test/branding.test.ts`:

```ts
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedTenant } from './fixtures.js';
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
    const owner = (await h.login({ email: t.ownerEmail, password: 'correct horse battery staple' }))
      .cookie;
    await h.ok(
      h.call('PUT', '/academics/settings', owner, {
        displayName: 'Beacon School',
        brandColor: '#aa3366',
        address: '1 Secret Street',
        phone: '0300 0000000',
      }),
      204,
    );
    const put = await h.app.inject({
      method: 'PUT',
      url: '/v1/academics/settings/logo',
      headers: { cookie: owner, 'content-type': 'image/png' },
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
```

Check `seedTenant` returns `slug`; if it names it differently (`code`, `schoolCode`), use that name in the test and do not change the fixture.

- [ ] **Step 2: Run it to see it fail**

Run: `cd backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/branding.test.ts`
Expected: FAIL (404 on `/v1/branding/...`, `brandColor` undefined on `/auth/me`).

- [ ] **Step 3: Controller** `backend/src/modules/academics/http/branding.controller.ts`:

```ts
import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { Public } from '../../../platform/authz/access.js';
import { ALL_CAMPUSES, Db } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';

/** Same shape as the institutions_slug_format database check. */
const CODE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

interface Brand {
  name: string;
  brandColor: string | null;
  logo: Buffer | null;
  logoType: string | null;
}

/**
 * A school's public face for its own web address (<code>.<SITE_DOMAIN>) and the app bar: display
 * name, colour and logo only. Nothing else about the school, and nothing about people. A school that
 * is not active looks exactly like one that does not exist.
 */
@Controller('branding')
export class BrandingController {
  constructor(@Inject(Db) private readonly db: Db) {}

  private async load(code: string): Promise<Brand> {
    if (!CODE.test(code)) throw new AppError('RESOURCE_NOT_FOUND');
    const [inst] = (
      await this.db.global((tx) =>
        tx.execute<{ id: string; legal_name: string }>(
          sql`select id, legal_name from institutions where slug = ${code} and status = 'active'`,
        ),
      )
    ).rows;
    if (!inst) throw new AppError('RESOURCE_NOT_FOUND');
    // institution_settings is tenant-only (RLS): read it inside that school's tenant.
    const [s] = (
      await this.db.withTenant({ tenantId: inst.id, campus: ALL_CAMPUSES }, (tx) =>
        tx.execute<{ name: string | null; brand_color: string | null; logo: Buffer | null; logo_type: string | null }>(
          sql`select display_name as name, brand_color, logo, logo_type from institution_settings`,
        ),
      )
    ).rows;
    const color = s?.brand_color ?? null;
    return {
      name: s?.name || inst.legal_name,
      brandColor: color && /^#[0-9a-f]{6}$/i.test(color) ? color : null,
      logo: s?.logo ?? null,
      logoType: s?.logo_type ?? null,
    };
  }

  @Public()
  @Get(':code')
  async get(@Param('code') code: string) {
    const b = await this.load(code);
    return { code, name: b.name, brandColor: b.brandColor, hasLogo: Boolean(b.logo && b.logoType) };
  }

  @Public()
  @Get(':code/logo')
  async logo(@Param('code') code: string, @Res({ passthrough: true }) reply: FastifyReply) {
    const b = await this.load(code);
    if (!b.logo || !b.logoType) throw new AppError('RESOURCE_NOT_FOUND');
    void reply
      .header('content-type', b.logoType)
      .header('cache-control', 'public, max-age=300')
      .header('x-content-type-options', 'nosniff');
    return b.logo;
  }
}
```

If `withTenant` requires `actorUserId`, it does not (`actorUserId?: string` in `platform/db/db.ts:32`). If `ALL_CAMPUSES` is not accepted without an actor, read `platform/db/db.ts:59-70` and pass the same context `auth.controller.ts:226-229` uses minus the actor.

Register it: import it in `backend/src/app.module.ts` and add `BrandingController` next to `AcademicsController` (line 139).

- [ ] **Step 4: `/auth/me`.** In `auth.controller.ts` `me`, widen the cached `institution` lookup so the one query also returns the colour and whether there is a logo:

```ts
                  tx.execute<{ name: string; brand_color: string | null; has_logo: boolean }>(sql`
                  select coalesce(s.display_name, i.legal_name) as name, s.brand_color,
                    (s.logo is not null) as has_logo
                  from institutions i left join institution_settings s on true
                  where i.id = ${auth.institutionId}`),
              )
            ).rows[0]
```

Keep the cache key and TTL. Return the whole row as `institution` from the loader, then in the response:

```ts
      institutionName: institution?.name ?? null,
      brandColor: /^#[0-9a-f]{6}$/i.test(institution?.brand_color ?? '') ? institution?.brand_color : null,
      hasLogo: institution?.has_logo ?? false,
```

(`left join institution_settings s on true` is safe: RLS shows only this tenant's single settings row.)

- [ ] **Step 5: Run the test**

Run: `cd backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/branding.test.ts test/sessions.test.ts`
Expected: PASS.

- [ ] **Step 6: Typecheck, lint, commit**

```bash
cd backend && corepack pnpm run typecheck
corepack pnpm exec biome check --write src/modules/academics/http/branding.controller.ts src/app.module.ts src/modules/identity/http/auth.controller.ts test/branding.test.ts
git add -A src test && git commit -m "feat(branding): public school name, colour and logo; colour and logo in /auth/me"
```

---

### Task 2: Host parsing (web, pure) and the backend origin check

**Files:**
- Create: `frontend/web/lib/school-host.ts`
- Test: `frontend/web/test/school-host.test.ts`
- Modify: `backend/src/platform/config/env.ts` (add `SITE_DOMAIN`)
- Create: `backend/src/platform/http/origin.ts`
- Modify: `backend/src/app.ts:47-56`
- Test: `backend/test/origin.test.ts`
- Modify: `backend/src/modules/tenancy/http/signup.controller.ts` (`RESERVED`)

**Interfaces:**
- Produces (web): `schoolFromHost(host: string | null, siteDomain: string | undefined): string | null`: the school code when `host` is exactly `<code>.<siteDomain>` (port ignored, case-insensitive), `null` for the root domain, `www`, anything else, or when `siteDomain` is empty.
- Produces (backend): `originAllowed(origin: string, list: string[], siteDomain: string | undefined): boolean`.

- [ ] **Step 1: Failing web test** `frontend/web/test/school-host.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { schoolFromHost } from '../lib/school-host';

describe('schoolFromHost', () => {
  const d = 'edura.ai';
  it('finds the school code on a school address', () => {
    expect(schoolFromHost('beacon.edura.ai', d)).toBe('beacon');
    expect(schoolFromHost('BEACON.Edura.AI:443', d)).toBe('beacon');
    expect(schoolFromHost('al-noor-2.edura.ai', d)).toBe('al-noor-2');
  });
  it('is null for the main domain, www, other hosts and bad codes', () => {
    for (const h of [
      'edura.ai',
      'www.edura.ai',
      'a.b.edura.ai',
      'beacon.edura.ai.evil.com',
      'beaconedura.ai',
      'bad_code.edura.ai',
      '-x.edura.ai',
      'x.edura.ai',
      '',
    ])
      expect(schoolFromHost(h, d), h).toBeNull();
    expect(schoolFromHost(null, d)).toBeNull();
  });
  it('is off without a site domain', () => {
    expect(schoolFromHost('beacon.edura.ai', undefined)).toBeNull();
    expect(schoolFromHost('beacon.edura.ai', '')).toBeNull();
  });
  it('works for local testing on localhost', () => {
    expect(schoolFromHost('beacon.localhost:3000', 'localhost')).toBe('beacon');
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `cd frontend/web && corepack pnpm exec vitest run test/school-host.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `frontend/web/lib/school-host.ts`:

```ts
/** Same shape as the institutions_slug_format database check: a valid DNS label. */
const CODE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/**
 * The school code when the visitor opened `<code>.<SITE_DOMAIN>` (a school's own address), else null.
 * Exactly one label in front of the site domain; `www` is the main site. Empty site domain = off.
 */
export function schoolFromHost(host: string | null, siteDomain: string | undefined): string | null {
  const root = siteDomain?.trim().toLowerCase();
  if (!host || !root) return null;
  const name = host.toLowerCase().replace(/:\d+$/, '');
  if (!name.endsWith(`.${root}`)) return null;
  const code = name.slice(0, -root.length - 1);
  return code !== 'www' && CODE.test(code) ? code : null;
}

export const SITE_DOMAIN = process.env.SITE_DOMAIN?.trim().toLowerCase() || undefined;
```

- [ ] **Step 4: Run it**: same command. Expected: PASS.

- [ ] **Step 5: Failing backend test** `backend/test/origin.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { originAllowed } from '../src/platform/http/origin.js';

describe('originAllowed', () => {
  const list = ['https://edura.ai'];
  it('allows the listed origins and https school addresses', () => {
    expect(originAllowed('https://edura.ai', list, 'edura.ai')).toBe(true);
    expect(originAllowed('https://beacon.edura.ai', list, 'edura.ai')).toBe(true);
  });
  it('refuses look-alikes, http, deeper names and everything when off', () => {
    for (const o of [
      'http://beacon.edura.ai',
      'https://a.b.edura.ai',
      'https://beacon.edura.ai.evil.com',
      'https://evil-edura.ai',
      'https://bad_code.edura.ai',
      'https://beacon.edura.ai:8443',
    ])
      expect(originAllowed(o, list, 'edura.ai'), o).toBe(false);
    expect(originAllowed('https://beacon.edura.ai', list, undefined)).toBe(false);
  });
});
```

- [ ] **Step 6: Implement** `backend/src/platform/http/origin.ts`:

```ts
const CODE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/** Own origins only: the listed ones, plus https://<school-code>.<SITE_DOMAIN> (school addresses). */
export function originAllowed(origin: string, list: string[], siteDomain: string | undefined) {
  if (list.includes(origin)) return true;
  if (!siteDomain) return false;
  const suffix = `.${siteDomain}`;
  if (!origin.startsWith('https://') || !origin.endsWith(suffix)) return false;
  return CODE.test(origin.slice('https://'.length, -suffix.length));
}
```

In `env.ts` schema add (next to `WEB_ORIGINS`):

```ts
  // The product domain (edura.com, edura.ai, ...): <school-code>.<SITE_DOMAIN> is a school's own
  // address. Empty = school addresses off. Filled by up.sh from /edura/site-url on Domain day.
  SITE_DOMAIN: z.preprocess(
    blank,
    z
      .string()
      .regex(/^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$|^localhost$/)
      .optional(),
  ),
```

In `app.ts` replace `!env.WEB_ORIGINS.includes(origin)` with `!originAllowed(origin, env.WEB_ORIGINS, env.SITE_DOMAIN)` (import from `./platform/http/origin.js`). Leave `portal-main.ts` alone: the portal lives only on the main host.

- [ ] **Step 7: Reserve infrastructure names.** Add to `RESERVED` in `signup.controller.ts` (alphabetical, one per line): `'assets'`, `'blog'`, `'cdn'`, `'dev'`, `'docs'`, `'ftp'`, `'imap'`, `'ns1'`, `'ns2'`, `'pop'`, `'portal'`, `'smtp'`, `'staging'`, `'static'`, `'test'`. Then, as owner action listed in the hand-over, run once on production: `select slug from institutions where slug in ('assets','blog','cdn','dev','docs','ftp','imap','ns1','ns2','pop','portal','smtp','staging','static','test','www','mail','api','app');` (expect none).

- [ ] **Step 8: Run, lint, commit**

```bash
cd backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/origin.test.ts && corepack pnpm run typecheck
corepack pnpm exec biome check --write src/platform/http/origin.ts src/platform/config/env.ts src/app.ts src/modules/tenancy/http/signup.controller.ts test/origin.test.ts
cd ../frontend/web && corepack pnpm exec biome check --write lib/school-host.ts test/school-host.test.ts
cd ../.. && git add -A backend frontend/web && git commit -m "feat(branding): school addresses: host parsing, origin check, reserved codes"
```

---

### Task 3: Proxy: school address behaviour

**Files:**
- Modify: `frontend/web/proxy.ts`
- Test: `frontend/web/test/proxy-school.test.ts`

**Interfaces:**
- Consumes: `schoolFromHost`, `SITE_DOMAIN` (Task 2).
- Produces: request header `x-edura-school: <code>` on every page request that came in on a school address (pages read it with `headers()`); visitors never set it (deleted first).

Behaviour on a school address (`schoolFromHost(host) !== null`), everything else unchanged:
1. Owner portal path → 404 (plain `new NextResponse(null, { status: 404 })`).
2. The mask is `/` (the address already names the school), not `/<slug>`.
3. Signed out, the default view is `/login` instead of `/` (the public home page belongs to the main domain); `/signup`, `/pricing`, `/how-it-works` and `/home` redirect to `https://<SITE_DOMAIN><same path>`.
4. Every page request gets `x-edura-school`.

- [ ] **Step 1: Failing test** `frontend/web/test/proxy-school.test.ts`:

```ts
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('SITE_DOMAIN', 'edura.ai');
  vi.stubEnv('PORTAL_PATH', '_hidden-portal-xyz'); // must match /^_[a-z0-9-]{12,}$/ (lib/portal-path.ts)
  // Signed out: the proxy's /auth/me lookup is never reached without a cookie.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const page = (url: string, headers: Record<string, string> = {}) =>
  new NextRequest(url, { headers: { 'sec-fetch-dest': 'document', ...headers } });

describe('proxy on a school address', () => {
  it('hides the owner portal', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://beacon.edura.ai/_hidden-portal-xyz/login'));
    expect(r.status).toBe(404);
  });

  it('masks to / and opens the sign-in page for a signed-out visitor', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://beacon.edura.ai/'));
    expect(r.headers.get('x-middleware-rewrite')).toMatch(/\/login$/);
  });

  it('sends sign-up to the main domain', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://beacon.edura.ai/signup'));
    expect(r.headers.get('location')).toBe('https://edura.ai/signup');
  });

  it('ignores a visitor-sent x-edura-school on the main domain', async () => {
    const { proxy } = await import('../proxy');
    const r = await proxy(page('https://edura.ai/', { 'x-edura-school': 'beacon' }));
    expect(r.headers.get('x-middleware-request-x-edura-school')).toBeNull();
  });
});
```

If Next's test helpers expose the rewrite target under a different header in this Next version, read it from the response the same way any existing web test does, or assert on `r.headers.get('x-middleware-rewrite')` after a `console.log([...r.headers])` once to see the name.

- [ ] **Step 2: Run it to see it fail**

Run: `cd frontend/web && corepack pnpm exec vitest run test/proxy-school.test.ts`
Expected: FAIL (portal path passes through; mask is `/` but the view is `/`).

- [ ] **Step 3: Implement in `proxy.ts`.**

Imports: `import { SITE_DOMAIN, schoolFromHost } from './lib/school-host';`

At the top of `proxy()` after `const ip = ...`:

```ts
  // A school's own address: <code>.<SITE_DOMAIN> (null on the main domain or when SITE_DOMAIN is unset).
  const school = schoolFromHost(req.headers.get('host'), SITE_DOMAIN);
  // ENTERPRISE_ONLY_ADDRESS: to limit addresses to Enterprise, look the plan up here and treat
  // `school` as null otherwise. Owner decision 2026-12-09: every plan (it costs nothing to run).
```

Before the `isPortalPath` branch:

```ts
  // Cloudflare Access guards the owner portal on the main host only: never serve it elsewhere.
  if (school && isPortalPath(req.nextUrl.pathname)) return new NextResponse(null, { status: 404 });
```

Main-site pages on a school address, right after the rate-limit/`rewritten` early returns:

```ts
  if (school && /^\/(signup|pricing|how-it-works|home)$/.test(req.nextUrl.pathname))
    return NextResponse.redirect(`https://${SITE_DOMAIN}${req.nextUrl.pathname}${req.nextUrl.search}`);
```

Mask and default view:

```ts
  const mask = school ? '/' : me?.institutionSlug ? `/${me.institutionSlug}` : '/';
```

and in the `pathname === mask` branch:

```ts
    let view = allowed(req.cookies.get(VIEW)?.value, me) ?? (me ? '/dashboard' : school ? '/login' : '/');
```

(The `pageLoad` branch already defaults signed-out visitors to `/login`: no change there.)

In `withView` and in the final `NextResponse.next(...)` path, set or clear the header:

```ts
    headers.delete('x-edura-school');
    if (school) headers.set('x-edura-school', school);
```

(Put these two lines inside `withView` after `const headers = new Headers(req.headers);`, and also in the `/api/` branch only the `delete`, so a visitor can never send it to the API.)

- [ ] **Step 4: Run it**: same command, plus the existing proxy-adjacent tests: `corepack pnpm exec vitest run test/proxy-school.test.ts test/client-ip.test.ts`. Expected: PASS.

- [ ] **Step 5: Lint, commit**

```bash
cd frontend/web && corepack pnpm exec biome check --write proxy.ts test/proxy-school.test.ts
git add proxy.ts test/proxy-school.test.ts && git commit -m "feat(branding): school addresses in the proxy: mask /, sign-in first, portal hidden"
```

---

### Task 4: Sign-in page on a school address

**Files:**
- Create: `frontend/web/lib/school-brand.ts`
- Modify: `frontend/web/app/login/page.tsx`
- Modify: `frontend/web/app/login/[role]/page.tsx`
- Modify: `frontend/web/app/login/login-form.tsx`
- Modify: `frontend/web/app/globals.css` (one `.brand-band` rule)
- Test: `frontend/web/test/login-school.test.tsx`

**Interfaces:**
- Consumes: `x-edura-school` header (Task 3), `GET /v1/branding/:code` (Task 1).
- Produces: `schoolBrand(): Promise<{ code: string; name: string; brandColor: string | null; hasLogo: boolean } | null>` (server-only; null on the main domain), and `LoginForm` prop `school?: { code: string; name: string }`.

- [ ] **Step 1: Failing test** `frontend/web/test/login-school.test.tsx`: render `LoginForm` with `school={{ code: 'beacon', name: 'Beacon School' }}` for the student door, assert there is no school-code input, submit with username `ali` and password `x`, and assert the mocked `fetch('/api/auth/login', ...)` body is `{ school: 'beacon', username: 'ali', password: 'x', ... }`. Then render the email door (`door="teacher"`) and assert the body contains `institutionSlug: 'beacon'`. Then make the mocked fetch answer `403` with `{ code: 'TENANT_NOT_A_MEMBER' }` and assert the text `This account is not part of Beacon School.` is shown. Copy the render/fetch-mock setup from `test/letters-panel.test.tsx` (same testing-library and `vi.stubGlobal('fetch', ...)` pattern).

- [ ] **Step 2: Run it to see it fail**

Run: `cd frontend/web && corepack pnpm exec vitest run test/login-school.test.tsx`
Expected: FAIL (school field still rendered; no `institutionSlug`).

- [ ] **Step 3: `lib/school-brand.ts`:**

```ts
import { headers } from 'next/headers';
import { cache } from 'react';
import { API_ORIGIN } from './api-origin';

export interface SchoolBrand {
  code: string;
  name: string;
  brandColor: string | null;
  hasLogo: boolean;
}

/** The school whose own address this page was opened on, or null (main domain, unknown code). */
export const schoolBrand = cache(async (): Promise<SchoolBrand | null> => {
  const code = (await headers()).get('x-edura-school');
  if (!code) return null;
  const r = await fetch(`${API_ORIGIN}/v1/branding/${encodeURIComponent(code)}`, {
    next: { revalidate: 300 },
  }).catch(() => null);
  return r?.ok ? ((await r.json()) as SchoolBrand) : null;
});
```

- [ ] **Step 4: Pages.** In `app/login/page.tsx` and `app/login/[role]/page.tsx`: `const brand = await schoolBrand();` If the request came in on a school address (`(await headers()).get('x-edura-school')`) but `brand` is null (unknown or not active), `redirect(\`https://${SITE_DOMAIN}/login\`)`. When `brand` is set, above the heading render:

```tsx
<div className="brand-band" style={{ background: brand.brandColor ?? undefined }} />
{brand.hasLogo && (
  // biome-ignore lint/performance/noImgElement: tiny school logo from our own API
  <img className="school-logo" src={`/api/branding/${brand.code}/logo`} alt="" height={56} />
)}
<h1>Sign in to {brand.name}</h1>
```

Hide the "Register your organization" line on a school address. Pass `school={{ code: brand.code, name: brand.name }}` to `LoginForm`.

- [ ] **Step 5: `login-form.tsx`.** Accept `school?: { code: string; name: string }`. For the username door, when `school` is set, do not render the school input and send `school: school.code`. For the email doors, add `...(school ? { institutionSlug: school.code } : {})` to the body. Where the form maps error codes to text, add: `TENANT_NOT_A_MEMBER` → ``This account is not part of ${school?.name ?? 'that school'}. Sign in at ${location.host.split('.').slice(1).join('.')} instead.``

- [ ] **Step 6: CSS** in `globals.css` (next to the other card rules):

```css
/* A school's own colour as a thin band (school addresses, app bar, report cards). Accent only. */
.brand-band { height: 4px; border-radius: 2px; background: var(--primary); margin-bottom: 16px; }
.school-logo { display: block; margin: 0 auto 12px; max-height: 56px; width: auto; }
```

(Check the real name of the primary colour variable at the top of `globals.css`; use it.)

- [ ] **Step 7: Run, lint, commit**

```bash
cd frontend/web && corepack pnpm exec vitest run test/login-school.test.tsx && corepack pnpm exec tsc --noEmit
corepack pnpm exec biome check --write lib/school-brand.ts app/login/page.tsx "app/login/[role]/page.tsx" app/login/login-form.tsx test/login-school.test.tsx
git add -A lib app/login app/globals.css test && git commit -m "feat(branding): a school's own sign-in page on its address"
```

---

### Task 5: Logo and colour inside the web app; address in Settings

**Files:**
- Modify: `frontend/web/lib/session.ts` (`Session` gains `brandColor: string | null; hasLogo: boolean`)
- Modify: `frontend/web/app/(app)/layout.tsx` (pass to `Topbar`)
- Modify: `frontend/web/app/(app)/topbar.tsx`
- Modify: `frontend/web/app/(app)/results/report-card.tsx` and the two pages that render it (`results/exams/[id]/report-card/[studentId]/page.tsx`, `results/my/page.tsx`)
- Modify: `frontend/web/app/(app)/admin/settings/page.tsx`
- Test: `frontend/web/test/report-card-brand.test.tsx`

**Interfaces:**
- Consumes: `/auth/me` `brandColor`, `hasLogo` (Task 1); `/api/branding/:code/logo` (Task 1); `SITE_DOMAIN` (Task 2).
- Produces: `ReportCard` prop `brand?: { code: string; brandColor: string | null; hasLogo: boolean }`.

- [ ] **Step 1: Failing test** `frontend/web/test/report-card-brand.test.tsx`: render `ReportCard` with a minimal `Card` fixture and `brand={{ code: 'beacon', brandColor: '#aa3366', hasLogo: true }}`; assert an `img` with `src="/api/branding/beacon/logo"` exists and the `.brand-band` element has `style.background` `rgb(170, 51, 102)`. Render again with `hasLogo: false` and assert no `img`. Fire `error` on the image and assert it is hidden (`style.display === 'none'`).

- [ ] **Step 2: Run to see it fail**: `corepack pnpm exec vitest run test/report-card-brand.test.tsx` → FAIL.

- [ ] **Step 3: Report card.** At the top of the `<section>`:

```tsx
{brand && <div className="brand-band" style={{ background: brand.brandColor ?? undefined }} />}
{brand?.hasLogo && (
  // biome-ignore lint/performance/noImgElement: tiny school logo from our own API, printed
  <img
    className="school-logo"
    src={`/api/branding/${brand.code}/logo`}
    alt=""
    height={56}
    onError={(e) => {
      e.currentTarget.style.display = 'none';
    }}
  />
)}
```

The two pages pass `brand={session.institutionSlug ? { code: session.institutionSlug, brandColor: session.brandColor, hasLogo: session.hasLogo } : undefined}` (they already call `requireSession()`; if one does not, add it). If `report-card.tsx` has no `'use client'`, the `onError` handler needs it: move only the `<img>` into a tiny client component `SchoolLogo` in the same folder rather than marking the whole card client.

- [ ] **Step 4: App bar.** In `topbar.tsx` accept `brand: { code: string; brandColor: string | null; hasLogo: boolean } | null`; render the same `SchoolLogo` (height 28) left of the institution name, and a 3px band under the bar with the school colour (`<div className="brand-band topbar-band" .../>`, CSS `.topbar-band { height: 3px; margin: 0; border-radius: 0; }`). `layout.tsx` passes it from the session.

- [ ] **Step 5: Settings.** In `admin/settings/page.tsx`: relabel the colour field "School colour (sign-in page, menu bar, report cards, vouchers, letters)". When `process.env.SITE_DOMAIN` is set, add a read-only line under the school code: "Your school's web address: https://<slug>.<SITE_DOMAIN>" with a copy button (reuse the copy button the MCP setup page uses, `lib/mcp-setup.ts` neighbours; if none is reusable, plain text is fine).

- [ ] **Step 6: Run, typecheck, lint, commit**

```bash
cd frontend/web && corepack pnpm exec vitest run && corepack pnpm exec tsc --noEmit
corepack pnpm exec biome check --write <each changed file>
git add -A && git commit -m "feat(branding): school logo and colour in the app bar and report cards; address in Settings"
```

Then look at it: `run` skill or the local stack, signed in as a seeded owner (no browser sign-in to real accounts: see the no-browser-sign-in rule; use the local dev seed only). Set `SITE_DOMAIN=localhost` for api and web locally and open `http://<seed-code>.localhost:3000` (Chrome resolves `*.localhost` to this machine). Check: sign-in page shows logo, name, band; signing in lands on the dashboard with `/` in the address bar; logo and band in the app bar; a report card prints with logo.

---

### Task 6: Flutter app

**Files:**
- Modify: `frontend/mobile/lib/features/auth/session.dart` (new fields `brandColor`, `hasLogo`, `slug` from `institutionSlug`)
- Modify: `frontend/mobile/lib/core/shell.dart:190-210` (drawer header)
- Test: `frontend/mobile/test/app_test.dart` (+ `fake_api.dart` `/auth/me` gains the fields)

**Interfaces:**
- Consumes: `/auth/me` `brandColor`, `hasLogo`, `institutionSlug`; `GET /v1/branding/:code/logo` (Task 1). The app talks to the main API address only; school addresses do not affect it.

- [ ] **Step 1: Failing widget test** in `app_test.dart`: with the fake `/auth/me` returning `brandColor: '#AA3366'`, `hasLogo: true`, `institutionSlug: 'demo'`, open the drawer and expect a `Container` keyed `Key('brand-band')` whose `color` is `Color(0xFFAA3366)` and an `Image` keyed `Key('school-logo')`. With `brandColor: 'red'` expect the band colour to be `Edu.primary`. With `hasLogo: false` expect no `Key('school-logo')`.

- [ ] **Step 2: Run to see it fail**: `cd frontend/mobile && /opt/flutter/bin/flutter test test/app_test.dart` → FAIL.

- [ ] **Step 3: Session** parses `brandColor` (`String?`), `hasLogo` (`bool`, default false) and `slug` (`String?`, from `institutionSlug`). Helper in `session.dart`:

```dart
/// The school colour as a Color, or Edura's own when unset or not #rrggbb.
Color brandOf(Session s) {
  final c = s.brandColor;
  if (c == null || !RegExp(r'^#[0-9a-fA-F]{6}$').hasMatch(c)) return Edu.primary;
  return Color(int.parse('FF${c.substring(1)}', radix: 16));
}
```

- [ ] **Step 4: Drawer header** (`shell.dart` around the institution name): a 3px `Container(key: const Key('brand-band'), height: 3, color: brandOf(s))` above the header, and when `s.hasLogo && s.slug != null`, `Image.network('${api.base}/v1/branding/${s.slug}/logo', key: const Key('school-logo'), height: 32, errorBuilder: (_, _, _) => const SizedBox.shrink())` left of the name. Use the app's existing API base getter (read `lib/core/api.dart` for its name).

- [ ] **Step 5: Run**: `/opt/flutter/bin/flutter test` → PASS (the known pre-existing "Yesterday" failure may remain: note it, do not fix here). `/opt/flutter/bin/flutter analyze` → no new issues.

- [ ] **Step 6: Commit** `git add -A frontend/mobile && git commit -m "feat(mobile): school logo and colour in the menu"`

---

### Task 7: Infrastructure: wildcard address on Domain day

**Files:**
- Modify: `infra/cloudflare/edge.tf`
- Modify: `infra/aws/host/up.sh:161-175`
- Modify: `infra/aws/host/compose.yml` (web reads `run/origin.env`)
- Modify: `infra-architecture.md` (Domain day section and the "No domain yet" row)

- [ ] **Step 1: `edge.tf`.** Tunnel ingress gains the wildcard before the 404 catch-all:

```hcl
      { hostname = var.domain, service = "http://api:8080" }, # web listens on api's network namespace
      # Every school's own address, <school-code>.<domain>: the web app reads the code from the host.
      { hostname = "*.${var.domain}", service = "http://api:8080" },
      { service = "http_status:404" },
```

New record:

```hcl
# Every school's own address. Cloudflare's free Universal SSL certificate covers *.<domain> (one level).
resource "cloudflare_dns_record" "schools" {
  count   = local.edge
  zone_id = cloudflare_zone.site[0].id
  name    = "*.${var.domain}"
  type    = "CNAME"
  content = "${cloudflare_zero_trust_tunnel_cloudflared.site[0].id}.cfargotunnel.com"
  proxied = true
  ttl     = 1
}
```

Turnstile: read the current Cloudflare docs for `cloudflare_turnstile_widget` `domains` (use the `cloudflare` skill / developers.cloudflare.com, not memory). If a listed domain already covers its subdomains, leave it; if not, add `"*.${var.domain}"` or the documented form.

The rate-limit rule matches paths on every host of the zone, so it already covers school addresses: no change. The Access application stays on the main host only; the proxy 404s the portal path elsewhere (Task 3).

- [ ] **Step 2: `up.sh`.** After `PUBLIC_URL` is known:

```bash
if [ -n "$TOKEN" ]; then
  # School addresses <code>.<domain> exist only with the real domain (never on a quick tunnel).
  SITE_DOMAIN=$(printf '%s' "$PUBLIC_URL" | sed -E 's#^https://##; s#/.*$##')
else
  SITE_DOMAIN=""
fi
printf 'WEB_ORIGINS=%s\nSITE_DOMAIN=%s\n' "$PUBLIC_URL" "$SITE_DOMAIN" >"$R/origin.env"
```

(replacing the single `echo "WEB_ORIGINS=..."` line).

- [ ] **Step 3: `compose.yml`** web service: add `env_file: [run/origin.env]` (it holds only the public address and domain, no secrets).

- [ ] **Step 4: Validate**: `cd infra/cloudflare && terraform init -backend=false >/dev/null && terraform validate` → `Success!`. `bash -n infra/aws/host/up.sh` → no output.

- [ ] **Step 5: Docs.** In `infra-architecture.md` Domain day, add a step: "School addresses: nothing to do. The same apply creates `*.<domain>`; every school then also opens at `https://<school-code>.<domain>`. If you later buy a second extension (for example `.ai` after `.com`), add it as its own zone with a redirect rule to the primary domain; the app uses one domain." Update the "No domain yet" row: school addresses start on Domain day.

- [ ] **Step 6: Commit** `git add -A infra infra-architecture.md && git commit -m "infra(branding): wildcard school addresses on Domain day"`

---

### Task 8: User guide

**Files:**
- Modify: `docs/user-guide/build.py`
- Modify: `docs/user-guide/export-assistant.py` (`GATE`, if numbering moves)
- Regenerated: `docs/user-guide/Edura-User-Guide.pdf`, its HTML, `backend/src/modules/assistant/content/manual.ts`, `frontend/web/app/(app)/features.ts`

- [ ] **Step 1: Content in `build.py`.** Rewrite the School settings / logo entry: the logo and school colour now show on the sign-in page, menu bar, report cards, fee vouchers, letters and certificates, and in the mobile app menu. New `F(...)` entry "Your school's web address": every school opens at `https://<school-code>.<Edura domain>` (shown in Admin → Settings once the domain is live); it shows the school's logo and name on the sign-in page; students sign in there without typing the school code; a person from another school is told to use the main address; signing in on one address does not sign you in on the other. Add a FAQ row ("Can we have our own address?" → yes, the school code; own domain like portal.yourschool.edu.pk is not available yet) and a glossary row "School address". Add a `LINKS` entry for "Your school's web address" → `/admin/settings`.

- [ ] **Step 2: GATE.** The settings sections are already gated by `settings:read`/`settings:manage`; gate the new section the same as the settings section it sits in. Re-check every section number after the inserted one.

- [ ] **Step 3: Rebuild** `python3 docs/user-guide/build.py` (prints the feature count and how many were located in the PDF: all must be located) and `python3 docs/user-guide/export-assistant.py`. Open the changed PDF pages.

- [ ] **Step 4: Assistant check**: `cd backend && TMPDIR=/var/tmp corepack pnpm exec vitest run test/assistant.test.ts` → PASS (positional ids: if a case now points at a moved section, update `accuracy.cases.ts` ids, not the answers).

- [ ] **Step 5: Commit** `git add -A docs backend/src/modules/assistant/content/manual.ts "frontend/web/app/(app)/features.ts" && git commit -m "docs(guide): school branding and school web addresses"`

---

### Task 9: Whole-branch check

- [ ] `cd backend && TMPDIR=/var/tmp corepack pnpm exec vitest run` → PASS (or only failures already on main: compare by running the same file on main in a separate worktree).
- [ ] `cd frontend/web && corepack pnpm exec vitest run && corepack pnpm exec tsc --noEmit` → PASS.
- [ ] `cd frontend/mobile && /opt/flutter/bin/flutter test` → PASS except the known pre-existing failure.
- [ ] Push `feat/school-branding`, open a PR (never merge). Hand-over lists the owner actions: the reserved-code query on production (Task 2 step 7), and that school addresses switch on by themselves on Domain day.
