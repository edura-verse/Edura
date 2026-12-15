import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PublicEnquiryService } from '../src/modules/admissions/application/public.service.js';
import { ipKey } from '../src/platform/http/rate-limit.js';
import { addCampus, PASSWORD, seedTenant } from './fixtures.js';
import { harness, uniq } from './harness.js';

// biome-ignore lint/suspicious/noExplicitAny: JSON from the API under test, asserted field by field
type Json = any;

type H = Awaited<ReturnType<typeof harness>>;
const P = { actor: 'test-suite', action: 'test.fixture', reason: 'fixture' };
const JSON_H = { origin: 'http://localhost:3000', 'content-type': 'application/json' };
const phoneOf = () => `0301${String(1_000_000 + Math.floor(Math.random() * 8_999_999))}`;
const code = (r: { json(): unknown }) => (r.json() as { code?: string }).code;

const form = (over: Record<string, unknown> = {}) => ({
  childName: `Public Child ${uniq()}`,
  guardianName: 'Public Parent',
  guardianPhone: phoneOf(),
  idempotencyKey: crypto.randomUUID(),
  ...over,
});
const post = (h: H, slug: string, payload: unknown) =>
  h.app.inject({
    method: 'POST',
    url: `/v1/enquire/${slug}`,
    headers: JSON_H,
    payload: payload as object,
  });
const getForm = (h: H, slug: string) =>
  h.app.inject({
    method: 'GET',
    url: `/v1/enquire/${slug}`,
    headers: { origin: 'http://localhost:3000' },
  });
const count = async (h: H, sqlText: ReturnType<typeof sql>) =>
  (await h.db.withPlatform(P, (tx) => tx.execute<{ n: number }>(sqlText))).rows[0]?.n as number;
const resetLimits = (h: H) => {
  const svc = h.app.get(PublicEnquiryService);
  svc.perIp.reset(ipKey('127.0.0.1'));
};

let h: H;
beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
  });
}, 240_000);
afterAll(() => h.close());
afterEach(() => resetLimits(h));

describe('public enquiry form', () => {
  it('is closed until the organization opens it, and a closed one looks like a code that does not exist', async () => {
    const closed = await getForm(h, h.A.slug);
    const missing = await getForm(h, 'no-such-school');
    expect(closed.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    expect(closed.json()).toEqual({
      ...missing.json(),
      requestId: (closed.json() as Json).requestId,
    });
    expect((await post(h, h.A.slug, form())).statusCode).toBe(404);
    expect((await getForm(h, 'X')).statusCode).toBe(404); // not even a valid code
  });

  it('a plan without admissions is refused even when the switch was turned on earlier', async () => {
    const basic = await seedTenant(h.db, 'basicpub', { plan: 'basic' });
    await h.db.withPlatform(P, (tx) =>
      tx.execute(
        sql`insert into admission_settings (institution_id, public_form_enabled) values (${basic.institutionId}, true)`,
      ),
    );
    expect((await getForm(h, basic.slug)).statusCode).toBe(404);
    expect((await post(h, basic.slug, form())).statusCode).toBe(404);
  });

  it('shows only what a visitor needs, and writes one enquiry and no account', async () => {
    await h.ok(h.call('PUT', '/admissions/settings', h.adminA, { publicFormEnabled: true }), 200);
    const f = await getForm(h, h.A.slug);
    expect(f.statusCode).toBe(200);
    expect(Object.keys(f.json() as object).sort()).toEqual([
      'brandColor',
      'campuses',
      'code',
      'name',
      'turnstileSiteKey',
    ]);
    expect((f.json() as Json).campuses).toEqual([{ id: h.A.campusId, name: expect.any(String) }]);

    const users = await count(h, sql`select count(*)::int as n from users`);
    const members = await count(h, sql`select count(*)::int as n from memberships`);
    const key = crypto.randomUUID();
    const name = `XSS <img src=x onerror=alert(1)> ${uniq()}`;
    const r = await post(
      h,
      h.A.slug,
      form({
        childName: name,
        idempotencyKey: key,
        message: '<script>alert(2)</script>',
        guardianEmail: 'Mum@Example.test',
        dateOfBirth: '2018-01-02',
        gender: 'male',
        desiredClass: 'KG',
      }),
    );
    expect(r.statusCode, r.body).toBe(201);
    expect(r.headers['cache-control']).toBe('no-store');
    const out = r.json() as { ok: boolean; ref: string };
    expect(out.ok).toBe(true);
    expect(out.ref).toMatch(/^ENQ-[0-9A-F]{6}$/);

    expect(await count(h, sql`select count(*)::int as n from users`)).toBe(users);
    expect(await count(h, sql`select count(*)::int as n from memberships`)).toBe(members);
    const row = (
      await h.db.withPlatform(P, (tx) =>
        tx.execute<Json>(
          sql`select e.*, s.kind from enquiries e join admission_stages s on s.id = e.stage_id where e.idempotency_key = ${key}`,
        ),
      )
    ).rows[0];
    expect(row).toMatchObject({
      submitted_via: 'public',
      source: 'Website form',
      owner_user_id: null,
      created_by: null,
      kind: 'open',
      guardian_email: 'mum@example.test',
      child_name: name,
    });

    // the same submission twice (a double click, a retry) is one enquiry with the same reference
    const again = await post(h, h.A.slug, form({ childName: name, idempotencyKey: key }));
    expect(again.statusCode).toBe(201);
    expect((again.json() as Json).ref).toBe(out.ref);
    expect(
      await count(h, sql`select count(*)::int as n from enquiries where idempotency_key = ${key}`),
    ).toBe(1);

    // staff see it, text unchanged (the web escapes it; the API only ever returns JSON strings)
    const list = (await h.ok(
      h.call('GET', `/admissions/enquiries?q=${encodeURIComponent('onerror')}`, h.adminA),
    )) as Json;
    expect(list.rows[0].childName).toBe(name);
    const d = (await h.ok(
      h.call('GET', `/admissions/enquiries/${list.rows[0].id}`, h.adminA),
    )) as Json;
    expect(d.activities.map((a: Json) => a.kind)).toEqual(['note', 'created']);
    expect(d.activities[0].body).toContain('<script>alert(2)</script>');
    const audit = await count(
      h,
      sql`select count(*)::int as n from audit_log where action = 'admissions.enquiry_submitted_public' and entity_id = ${list.rows[0].id}`,
    );
    expect(audit).toBe(1);
  });

  it('refuses fields that are not on the form and bad values', async () => {
    for (const extra of [
      { role: 'owner' },
      { stageId: crypto.randomUUID() },
      { institutionId: crypto.randomUUID() },
      { studentId: crypto.randomUUID() },
      { source: 'Referral' },
    ]) {
      const r = await post(h, h.A.slug, { ...form(), ...extra });
      expect(r.statusCode, JSON.stringify(extra)).toBe(400);
    }
    expect((await post(h, h.A.slug, form({ guardianPhone: 'call me' }))).statusCode).toBe(400);
    expect((await post(h, h.A.slug, form({ childName: 'A' }))).statusCode).toBe(400);
    expect((await post(h, h.A.slug, form({ dateOfBirth: '2999-01-01' }))).statusCode).toBe(400);
    expect((await post(h, h.A.slug, form({ idempotencyKey: 'abc' }))).statusCode).toBe(400);
    expect((await post(h, h.A.slug, form({ message: 'x'.repeat(1001) }))).statusCode).toBe(400);
    expect((await post(h, h.A.slug, '{"not":"closed"')).statusCode).toBe(400);
  });

  it('a filled honeypot looks like success and writes nothing', async () => {
    const name = `Bot Child ${uniq()}`;
    const r = await post(h, h.A.slug, form({ childName: name, website: 'http://spam.example' }));
    expect(r.statusCode).toBe(201);
    expect((r.json() as Json).ok).toBe(true);
    expect(
      await count(h, sql`select count(*)::int as n from enquiries where child_name = ${name}`),
    ).toBe(0);
  });

  it('is rate limited per address', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push((await post(h, h.A.slug, form())).statusCode);
    expect(codes).toEqual([201, 201, 201, 201, 201, 429, 429]);
    const last = await post(h, h.A.slug, form());
    expect(code(last)).toBe('RATE_LIMITED');
    expect(Number(last.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('with several campuses the visitor must choose one of this organization', async () => {
    const t = await seedTenant(h.db, 'twocampus');
    const second = await addCampus(h.db, t, 'Second Campus');
    const other = await addCampus(h.db, h.A, 'Not Theirs');
    const owner = (await h.login({ email: t.ownerEmail, password: PASSWORD })).cookie;
    await h.ok(h.call('PUT', '/admissions/settings', owner, { publicFormEnabled: true }), 200);
    const f = (await getForm(h, t.slug)).json() as Json;
    expect(f.campuses).toHaveLength(2);
    expect((await post(h, t.slug, form())).statusCode).toBe(400);
    expect((await post(h, t.slug, form({ campusId: other }))).statusCode).toBe(400); // another organization's campus
    const ok = await post(h, t.slug, form({ campusId: second }));
    expect(ok.statusCode, ok.body).toBe(201);
    const row = (
      await h.db.withPlatform(P, (tx) =>
        tx.execute<{ campus_id: string }>(
          sql`select campus_id from enquiries where institution_id = ${t.institutionId}`,
        ),
      )
    ).rows[0];
    expect(row?.campus_id).toBe(second);
  });

  it('an enquiry made through one organization is invisible to another', async () => {
    const name = `Tenant Check ${uniq()}`;
    expect(
      (await post(h, h.A.slug, form({ childName: name, campusId: h.A.campusId }))).statusCode,
    ).toBe(201);
    const seen = (await h.ok(
      h.call('GET', `/admissions/enquiries?view=all&q=${encodeURIComponent(name)}`, h.adminB),
    )) as Json;
    expect(seen.total).toBe(0);
  });
});

describe('Turnstile', () => {
  let t: H;
  beforeAll(async () => {
    t = await harness({
      TURNSTILE_SITE_KEY: 'site-key-123',
      TURNSTILE_SECRET_KEY: 'secret-key-456',
    });
    await t.ok(t.call('PUT', '/admissions/settings', t.adminA, { publicFormEnabled: true }), 200);
  }, 240_000);
  afterAll(() => t.close());
  afterEach(() => {
    vi.unstubAllGlobals();
    t.app.get(PublicEnquiryService).perIp.reset(ipKey('127.0.0.1'));
  });

  it('shows the site key (never the secret) and fails closed', async () => {
    const f = (await getForm(t, t.A.slug)).json() as Json;
    expect(f.turnstileSiteKey).toBe('site-key-123');
    expect(JSON.stringify(f)).not.toContain('secret-key-456');
    const none = await post(t, t.A.slug, form());
    expect(none.statusCode).toBe(400);
    expect(code(none)).toBe('ADMISSIONS_BOT_CHECK_FAILED');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const down = await post(t, t.A.slug, form({ turnstileToken: 'tok' }));
    expect(code(down)).toBe('ADMISSIONS_BOT_CHECK_FAILED');
  });

  it('accepts a token Cloudflare confirms, and refuses one it does not', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    vi.stubGlobal('fetch', fetchMock);
    const ok = await post(t, t.A.slug, form({ turnstileToken: 'good-token' }));
    expect(ok.statusCode, ok.body).toBe(201);
    const [url, init] = fetchMock.mock.calls[0] as [string, { body: URLSearchParams }];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(init.body.get('secret')).toBe('secret-key-456');
    expect(init.body.get('response')).toBe('good-token');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: false }) }),
    );
    const bad = await post(t, t.A.slug, form({ turnstileToken: 'bad-token' }));
    expect(code(bad)).toBe('ADMISSIONS_BOT_CHECK_FAILED');
  });
});

describe('a guardian sees their child application status', () => {
  it('shows a plain status to the right guardian only', async () => {
    const email = `fam.${uniq()}@example.test`;
    const kid = await h.student(h.adminA, { guardianEmail: email });
    const gCookie = await h.signIn({ email }, kid.guardianTemp as string);
    const stranger = await h.student(h.adminA);
    const sCookie = await h.signIn(
      { email: stranger.guardianEmail },
      stranger.guardianTemp as string,
    );

    const name = `Family Child ${uniq()}`;
    const e = (await h.ok(
      h.call('POST', '/admissions/enquiries', h.adminA, {
        childName: name,
        source: 'Walk-in',
        guardianName: 'Fam',
        guardianPhone: phoneOf(),
        guardianEmail: email.toUpperCase(),
        desiredClass: 'Grade 1',
      }),
      201,
    )) as Json;
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/activities`, h.adminA, {
        kind: 'note',
        body: 'INTERNAL: difficult family',
      }),
      204,
    );

    let mine = (await h.ok(h.call('GET', '/me/admissions', gCookie))) as Json[];
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      ref: e.ref,
      childName: name,
      desiredClass: 'Grade 1',
      status: 'Received: under review',
    });
    expect(Object.keys(mine[0]).sort()).toEqual([
      'assessmentOn',
      'campusName',
      'childName',
      'createdAt',
      'desiredClass',
      'ref',
      'status',
      'updatedAt',
    ]);
    expect(JSON.stringify(mine)).not.toContain('INTERNAL');
    expect(
      ((await h.ok(h.call('GET', '/me/admissions', sCookie))) as Json[]).filter(
        (x) => x.childName === name,
      ),
    ).toHaveLength(0);

    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/assessments`, h.adminA, {
        heldOn: '2999-01-01',
        result: 'pending',
      }),
      201,
    );
    mine = (await h.ok(h.call('GET', '/me/admissions', gCookie))) as Json[];
    expect(mine[0]).toMatchObject({ status: 'Assessment', assessmentOn: '2999-01-01' });
    await h.ok(
      h.call('POST', `/admissions/enquiries/${e.id}/decision`, h.adminA, { decision: 'approve' }),
      201,
    );
    mine = (await h.ok(h.call('GET', '/me/admissions', gCookie))) as Json[];
    expect(mine[0].status).toMatch(/^Approved/);

    // staff and students have no family view
    expect((await h.call('GET', '/me/admissions', h.adminA)).statusCode).toBe(403);
    const studentCookie = await h.signIn(
      { school: h.A.slug, username: kid.username },
      kid.tempPassword,
    );
    expect((await h.call('GET', '/me/admissions', studentCookie)).statusCode).toBe(403);
    expect(
      (
        await h.app.inject({
          method: 'GET',
          url: '/v1/me/admissions',
          headers: { origin: 'http://localhost:3000' },
        })
      ).statusCode,
    ).toBe(401);
  });
});
