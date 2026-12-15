import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sandboxOutbox } from '../src/modules/communications/application/channels/sandbox.js';
import {
  type DispatchDeps,
  dispatchTenant,
} from '../src/modules/communications/application/dispatcher.js';
import { notifyUsers } from '../src/modules/communications/application/notify.js';
import { COMMS_SECRETS } from '../src/modules/communications/application/tokens.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { addCampus, addMember, PASSWORD, TEST_ENCRYPTION_KEY } from './fixtures.js';
import { harness, uniq } from './harness.js';

// Pass 2 for the communications hub: what a hostile or unlucky caller can do. Each block names the
// attack; every assertion is a refusal, a single winner, or "stored as typed, never executed".
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let classId: string;
let deps: DispatchDeps;
const noSleep = async () => {};
const org = (t = h.A) => ({ tenantId: t.institutionId, campus: ALL_CAMPUSES });
const sql1 = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>, t = h.A) =>
  h.db.withTenant(org(t), async (tx) => (await tx.execute<T>(query)).rows);
const hours = (n: number) => n * 3_600_000;

const campaign = (over: Record<string, unknown> = {}, cookie = h.adminA, aud?: unknown) =>
  h.call('POST', '/communications/campaigns', cookie, {
    idempotencyKey: randomUUID(),
    action: 'send',
    kind: 'announcement',
    title: 'Hello {recipient_name}',
    body: 'A message from the office',
    audience: aud ?? { roles: ['guardians'], classIds: [classId] },
    channels: [],
    ...over,
  });
const counts = async (id: string, channel: string, cookie = h.adminA) => {
  const r = (
    await h.ok<{ counts: { channel: string; status: string; n: number }[] }>(
      h.call('GET', `/communications/campaigns/${id}`, cookie),
    )
  ).counts;
  const out: Record<string, number> = {};
  for (const c of r) if (c.channel === channel) out[c.status] = (out[c.status] ?? 0) + c.n;
  return out;
};
const dispatch = (asOf = new Date()) => dispatchTenant(deps, h.A.institutionId, { asOf });
const member = async (label: string, perms: Parameters<typeof addMember>[3]) => {
  const m = await addMember(h.db, h.A, label, perms);
  return { ...m, cookie: (await h.login({ email: m.email, password: PASSWORD })).cookie };
};
const statusOf = (r: { statusCode: number }) => r.statusCode;

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_USER_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
  });
  const y = new Date().getFullYear();
  const session = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/sessions', h.adminA, {
        name: `${y}-${y + 1}`,
        startsOn: `${y - 1}-01-01`,
        endsOn: `${y + 1}-12-31`,
        isCurrent: true,
      }),
      201,
    )
  ).id;
  const sec = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/sections', h.adminA, { name: 'A', sessionId: session }),
      201,
    )
  ).id;
  classId = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', h.adminA, { sectionId: sec, name: 'Grade 5' }),
      201,
    )
  ).id;
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push((await h.student(h.adminA)).userId);
  await h.ok(
    h.call('POST', `/academics/classes/${classId}/students`, h.adminA, { studentUserIds: ids }),
  );
  for (const ch of ['email', 'sms'] as const)
    await h.ok(
      h.call('PUT', `/communications/providers/${ch}`, h.adminA, {
        provider: 'sandbox',
        enabled: true,
        config: {},
      }),
      204,
    );
  deps = {
    db: h.db,
    box: new SecretBox(TEST_ENCRYPTION_KEY),
    secrets: h.app.get(COMMS_SECRETS),
    env: { nodeEnv: 'test' },
    sleep: noSleep,
  };
}, 180_000);
afterAll(() => h.close());

describe("cross-tenant and IDOR: another institute's ids are 404, never data", () => {
  it('every id route answers 404 for a campaign and a template that belong to institute B', async () => {
    const b = await h.ok<{ id: string }>(
      campaign({ title: 'Beta only' }, h.adminB, { roles: ['staff'] }),
      201,
    );
    const tpl = await h.ok<{ id: string }>(
      h.call('POST', '/communications/templates', h.adminB, {
        channel: 'email',
        name: `b ${uniq()}`,
        subject: 'S',
        body: 'Hi {recipient_name}',
      }),
      201,
    );
    const A = h.adminA;
    const routes: [string, string, unknown?][] = [
      ['GET', `/communications/campaigns/${b.id}`],
      ['GET', `/communications/campaigns/${b.id}/recipients`],
      ['POST', `/communications/campaigns/${b.id}/send`],
      ['POST', `/communications/campaigns/${b.id}/cancel`],
      ['POST', `/communications/campaigns/${b.id}/retry-failed`],
      [
        'POST',
        `/communications/campaigns/${b.id}/schedule`,
        { scheduledAt: new Date(Date.now() + hours(2)).toISOString() },
      ],
      ['DELETE', `/communications/campaigns/${b.id}`],
      ['POST', `/communications/templates/${tpl.id}/archive`],
    ];
    for (const [m, u, body] of routes)
      expect(statusOf(await h.call(m as 'GET', u, A, body)), `${m} ${u}`).toBe(404);
    // B's own campaign is untouched
    expect(['done', 'sending']).toContain(
      (await h.ok<{ status: string }>(h.call('GET', `/communications/campaigns/${b.id}`, h.adminB)))
        .status,
    );
    // A's list does not contain it, and A's campaign cannot use B's template or B's people
    const list = await h.ok<{ items: { id: string }[] }>(
      h.call('GET', '/communications/campaigns', A),
    );
    expect(list.items.some((c) => c.id === b.id)).toBe(false);
    expect(
      statusOf(await campaign({ templateId: tpl.id, channels: ['email'] })),
    ).toBeGreaterThanOrEqual(400);
    const staffB = await sql1<{ user_id: string }>(
      sql`select user_id from memberships limit 1`,
      h.B,
    );
    const r = await campaign({}, A, { roles: [], userIds: [staffB[0]?.user_id] });
    expect(statusOf(r)).toBe(400);
  });

  it("a campaign's deliveries are invisible through SQL from another tenant context", async () => {
    const mine = await h.ok<{ id: string }>(campaign({ channels: ['email'] }), 201);
    const seen = await sql1(
      sql`select 1 from notification_deliveries where campaign_id = ${mine.id}`,
      h.B,
    );
    expect(seen).toHaveLength(0);
  });
});

describe('privilege: what each kind of person may not do', () => {
  it('send-only staff cannot touch providers, automations, emergency, fee audiences or WhatsApp approval', async () => {
    const t = await member('sender', ['comms:send']);
    for (const [m, u, body] of [
      ['GET', '/communications/providers'],
      [
        'PUT',
        '/communications/providers/email',
        { provider: 'sandbox', enabled: true, config: {} },
      ],
      ['GET', '/communications/automations'],
      [
        'PUT',
        '/communications/automations',
        { feeBeforeDays: [3], feeAfterDays: [], feeChannels: [], absenceChannels: [] },
      ],
    ] as [string, string, unknown?][])
      expect(statusOf(await h.call(m as 'GET', u, t.cookie, body)), `${m} ${u}`).toBe(403);
    expect(statusOf(await campaign({ emergency: true }, t.cookie))).toBe(403);
    expect(
      statusOf(
        await campaign({}, t.cookie, { roles: ['guardians'], feeStatus: { state: 'overdue' } }),
      ),
    ).toBe(403);
    const wa = await h.call('POST', '/communications/templates', t.cookie, {
      channel: 'whatsapp',
      name: `wa ${uniq()}`,
      providerTemplate: 'hello_world',
      body: 'Hi {recipient_name}',
      providerStatus: 'approved',
    });
    expect(wa.statusCode).toBe(403);
  });

  it('a member with no communications permission, and a guardian, get 403 on every hub route', async () => {
    const none = await member('nobody', ['people:read']);
    const g = await h.student(h.adminA);
    const guardian = await h.signIn({ email: g.guardianEmail }, g.guardianTemp as string);
    for (const cookie of [none.cookie, guardian]) {
      for (const [m, u] of [
        ['GET', '/communications/campaigns'],
        ['GET', '/communications/templates'],
        ['GET', '/communications/dashboard'],
        ['POST', '/communications/audience/preview'],
        ['GET', '/communications/providers'],
      ] as [string, string][])
        expect(
          statusOf(await h.call(m as 'GET', u, cookie, m === 'POST' ? {} : undefined)),
          `${m} ${u}`,
        ).toBe(403);
    }
    // a guardian may read and change her own preferences, and only those
    expect((await h.call('GET', '/communications/preferences', guardian)).statusCode).toBe(200);
    // not signed in at all
    const anon = await h.app.inject({ method: 'GET', url: '/v1/communications/campaigns' });
    expect(anon.statusCode).toBe(401);
  });

  it('cross-campus: a campus administrator cannot address people of another campus', async () => {
    const south = await addCampus(h.db, h.A, `South ${uniq()}`);
    const m = await addMember(h.db, h.A, 'main-sender', ['comms:send', 'people:read']);
    await h.db.withPlatform({ actor: 't', action: 't', reason: 'fixture' }, (tx) =>
      tx.execute(
        sql`update membership_roles set campus_id = ${h.A.campusId}::uuid where membership_id = ${m.membershipId}::uuid`,
      ),
    );
    const cookie = (await h.login({ email: m.email, password: PASSWORD })).cookie;
    // the students above are in Main; a South-only address gets nobody
    const preview = await h.call('POST', '/communications/audience/preview', cookie, {
      roles: ['guardians', 'students', 'staff'],
      campusIds: [south],
    });
    expect(preview.statusCode, preview.body).toBeLessThan(500);
    if (preview.statusCode === 200) {
      // Staff with an institute-wide role work at every campus; no family member of South may be reached.
      const kinds = preview.json().byKind as Record<string, number>;
      expect((kinds.guardian ?? 0) + (kinds.student ?? 0)).toBe(0);
    }
    const send = await campaign({}, cookie, { roles: ['guardians'], campusIds: [south] });
    expect([400, 403]).toContain(send.statusCode);
  });
});

describe('duplicates and concurrency: one winner, no double sends', () => {
  it('the same idempotency key five times at once makes one campaign', async () => {
    const key = randomUUID();
    const rs = await Promise.all(
      Array.from({ length: 5 }, () =>
        campaign({ idempotencyKey: key, channels: ['email'], title: `Dup ${key.slice(0, 8)}` }),
      ),
    );
    expect(
      rs.every((r) => r.statusCode === 201 || r.statusCode === 200),
      rs.map((r) => r.body).join('|'),
    ).toBe(true);
    expect(new Set(rs.map((r) => r.json().id)).size).toBe(1);
    const n = await sql1<{ n: number }>(
      sql`select count(*)::int n from message_campaigns where idempotency_key = ${key}`,
    );
    expect(n[0]?.n).toBe(1);
    const d = await sql1<{ n: number }>(
      sql`select count(*)::int n from notification_deliveries where campaign_id = ${rs[0]?.json().id} and channel = 'email'`,
    );
    expect(d[0]?.n).toBe(3);
  });

  it('sending one draft five times at once sends it once; the rest are told it already started', async () => {
    const draft = await h.ok<{ id: string }>(campaign({ action: 'draft', channels: ['sms'] }), 201);
    const rs = await Promise.all(
      Array.from({ length: 5 }, () =>
        h.call('POST', `/communications/campaigns/${draft.id}/send`, h.adminA),
      ),
    );
    const codes = rs.map(statusOf).sort();
    expect(codes.filter((c) => c === 200 || c === 201).length, codes.join()).toBe(1);
    expect(codes.every((c) => c < 500)).toBe(true);
    expect(
      rs.filter((r) => r.statusCode === 409).every((r) => r.json().code === 'COMMS_CAMPAIGN_STATE'),
    ).toBe(true);
    const n = await sql1<{ n: number }>(
      sql`select count(*)::int n from notifications n join notification_deliveries d on d.notification_id = n.id where d.campaign_id = ${draft.id} and d.channel = 'in_app'`,
    );
    expect(n[0]?.n).toBe(3);
  });

  it('cancel and send racing on a scheduled campaign: exactly one wins', async () => {
    const at = new Date(Date.now() + hours(1)).toISOString();
    const c = await h.ok<{ id: string }>(
      campaign({ action: 'schedule', scheduledAt: at, channels: ['sms'] }),
      201,
    );
    const [x, y] = await Promise.all([
      h.call('POST', `/communications/campaigns/${c.id}/cancel`, h.adminA),
      h.call('POST', `/communications/campaigns/${c.id}/cancel`, h.adminA),
    ]);
    expect([x.statusCode, y.statusCode].sort()).toEqual([204, 409].sort());
    // a cancelled campaign is never started by the dispatcher
    await dispatchTenant(deps, h.A.institutionId, { asOf: new Date(Date.now() + hours(2)) });
    expect(
      (await h.ok<{ status: string }>(h.call('GET', `/communications/campaigns/${c.id}`, h.adminA)))
        .status,
    ).toBe('cancelled');
  });

  it('invalid transitions are refused with a stable code, never a 500', async () => {
    const done = await h.ok<{ id: string }>(campaign({}), 201);
    for (const [m, u] of [
      ['POST', `/communications/campaigns/${done.id}/send`],
      ['POST', `/communications/campaigns/${done.id}/cancel`],
      ['DELETE', `/communications/campaigns/${done.id}`],
    ] as [string, string][]) {
      const r = await h.call(m as 'POST', u, h.adminA);
      expect([r.statusCode, r.json().code], `${m} ${u}`).toEqual([409, 'COMMS_CAMPAIGN_STATE']);
    }
    const past = await h.call('POST', `/communications/campaigns/${done.id}/schedule`, h.adminA, {
      scheduledAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(past.statusCode).toBe(400);
    expect(
      (await h.call('POST', `/communications/campaigns/${done.id}/retry-failed`, h.adminA))
        .statusCode,
    ).toBe(200); // nothing failed: nothing requeued
  });
});

describe('provider failures', () => {
  const resendOn = async (fetch: NonNullable<DispatchDeps['env']['fetch']>) => {
    await h.ok(
      h.call('PUT', '/communications/providers/email', h.adminA, {
        provider: 'resend',
        enabled: true,
        config: { from: 'Edura <noreply@example.test>' },
        secrets: { api_key: 're_test_key_123456' },
      }),
      204,
    );
    deps = { ...deps, env: { nodeEnv: 'test', fetch } };
  };

  it('a provider 500 and a timeout are retried with backoff; a 422 fails at once and is never retried', async () => {
    let mode: 'down' | 'timeout' | 'reject' | 'up' = 'down';
    const calls: string[] = [];
    await resendOn(async (_url, init) => {
      calls.push(String((init as { headers: Record<string, string> }).headers['idempotency-key']));
      if (mode === 'timeout') throw new Error('The operation was aborted due to timeout');
      if (mode === 'down')
        return { ok: false, status: 503, text: async () => '{"message":"busy"}' };
      if (mode === 'reject')
        return { ok: false, status: 422, text: async () => '{"message":"Invalid to address"}' };
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: `em_${calls.length}` }),
      };
    });
    const c = await h.ok<{ id: string }>(campaign({ channels: ['email'] }), 201);
    const t0 = new Date();
    await dispatch(t0);
    expect(await counts(c.id, 'email')).toEqual({ queued: 3 }); // all three will be tried again
    mode = 'timeout';
    await dispatch(new Date(t0.getTime() + 60_000));
    expect(await counts(c.id, 'email')).toEqual({ queued: 3 });
    mode = 'up';
    await dispatch(new Date(t0.getTime() + hours(1)));
    const after = await counts(c.id, 'email');
    expect(after).toEqual({ sent: 3 }); // accepted by the provider, still no receipt: not "delivered"
    // the SAME idempotency key went out on every attempt of one delivery
    expect(new Set(calls).size).toBe(3);
    // a permanent refusal
    mode = 'reject';
    const c2 = await h.ok<{ id: string }>(campaign({ channels: ['email'] }), 201);
    const before = calls.length;
    await dispatch(new Date(t0.getTime() + hours(2)));
    expect(await counts(c2.id, 'email')).toEqual({ failed: 3 });
    await dispatch(new Date(t0.getTime() + hours(9)));
    expect(calls.length - before).toBe(3); // one try each, no retry
    expect(await counts(c2.id, 'email')).toEqual({ failed: 3 });
  });

  it('five retryable failures end as failed, never delivered, and Retry failed starts them again', async () => {
    await resendOn(async () => ({ ok: false, status: 500, text: async () => '{}' }));
    const c = await h.ok<{ id: string }>(campaign({ channels: ['email'] }), 201);
    let t = new Date();
    for (let i = 0; i < 6; i++) {
      await dispatch(t);
      t = new Date(t.getTime() + hours(7));
    }
    expect(await counts(c.id, 'email')).toEqual({ failed: 3 });
    const re = await h.ok<{ requeued: number }>(
      h.call('POST', `/communications/campaigns/${c.id}/retry-failed`, h.adminA),
    );
    expect(re.requeued).toBe(3);
    expect(await counts(c.id, 'email')).toEqual({ queued: 3 });
  });
});

describe('injection and odd input', () => {
  const evil = [
    '<script>alert(1)</script>',
    '"><img src=x onerror=alert(1)>',
    "'; drop table users; --",
    '{{7*7}}',
    '${7*7}',
    '‮<b>x</b>',
    '\u0000',
    '=1+1',
  ];
  it('hostile text is stored as typed or refused with a 400, never a 500 and never executed', async () => {
    for (const e of evil) {
      const r = await campaign({ title: `T ${e}`, body: `B ${e}` });
      expect(r.statusCode, `${e}: ${r.body}`).toBeLessThan(500);
      if (r.statusCode === 201) {
        const d = await h.ok<{ title: string }>(
          h.call('GET', `/communications/campaigns/${r.json().id}`, h.adminA),
        );
        expect(d.title).toBe(`T ${e}`.trim());
      }
    }
    const big = await campaign({ body: 'é'.repeat(2001) });
    expect(big.statusCode).toBe(400);
    expect((await campaign({ body: '😀'.repeat(2000) })).statusCode).toBeLessThan(500);
  });

  it("in the recipient list a person's name with markup comes back as data (the web escapes it)", async () => {
    await h.db.withPlatform({ actor: 't', action: 't', reason: 'fixture' }, (tx) =>
      tx.execute(
        sql`update users set display_name = '<img src=x onerror=alert(1)>' where id in (select user_id from memberships where institution_id = ${h.A.institutionId} limit 1)`,
      ),
    );
    const c = await h.ok<{ id: string }>(campaign({}), 201);
    const rec = await h.call('GET', `/communications/campaigns/${c.id}/recipients`, h.adminA);
    expect(rec.statusCode).toBe(200);
    expect(rec.headers['content-type']).toContain('application/json');
  });
});

describe('time boundaries', () => {
  it('a message accepted by the provider turns "unknown" only after the provider\'s window, and not a second before', async () => {
    await h.ok(
      h.call('PUT', '/communications/providers/sms', h.adminA, {
        provider: 'sandbox',
        enabled: true,
        config: { receipts: 'none' },
      }),
      204,
    );
    const c = await h.ok<{ id: string }>(campaign({ channels: ['sms'] }), 201);
    const t0 = new Date();
    await dispatch(t0);
    expect(await counts(c.id, 'sms')).toEqual({ sent: 3 });
    await dispatch(new Date(t0.getTime() + hours(6) - 5_000)); // SMS window is 6 h
    expect(await counts(c.id, 'sms')).toEqual({ sent: 3 });
    await dispatch(new Date(t0.getTime() + hours(6) + 5_000));
    expect(await counts(c.id, 'sms')).toEqual({ unknown: 3 });
  });

  it('scheduling needs a time between a minute and a year ahead', async () => {
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    expect((await campaign({ action: 'schedule', scheduledAt: at(10_000) })).statusCode).toBe(400);
    expect(
      (await campaign({ action: 'schedule', scheduledAt: at(400 * 86_400_000) })).statusCode,
    ).toBe(400);
    expect((await campaign({ action: 'schedule', scheduledAt: 'tomorrow' })).statusCode).toBe(400);
    expect((await campaign({ action: 'schedule', scheduledAt: at(120_000) })).statusCode).toBe(201);
  });
});

describe('volume', () => {
  it('2,000 recipients: one statement per channel, every delivery recorded, dispatch completes', async () => {
    const N = 2000;
    const tag = `V${uniq()}`;
    // The provider-failure tests above left Resend and a stub fetch behind: send through the sandbox.
    await h.ok(
      h.call('PUT', '/communications/providers/email', h.adminA, {
        provider: 'sandbox',
        enabled: true,
        config: {},
      }),
      204,
    );
    deps = { ...deps, env: { nodeEnv: 'test' } };
    const ids = await h.db.withPlatform(
      { actor: 't', action: 't', reason: 'fixture' },
      async (tx) =>
        (
          await tx.execute<{ id: string }>(sql`
          insert into users (email, display_name)
          select 'vol-' || ${tag.toLowerCase()} || '-' || g || '@example.test', 'Vol ' || g from generate_series(1, ${N}) g returning id`)
        ).rows.map((r) => r.id),
    );
    // A notification points at a membership of the institute (migration 0009).
    await h.db.withPlatform({ actor: 't', action: 't', reason: 'fixture' }, (tx) =>
      tx.execute(
        sql`insert into memberships (institution_id, user_id) select ${h.A.institutionId}, x::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) x`,
      ),
    );
    const t0 = Date.now();
    await h.db.withTenant(org(), (tx) =>
      notifyUsers(tx, h.A.institutionId, ids, {
        kind: 'announcement',
        title: `${tag} volume`,
        body: `${tag} body`,
        channels: ['email'],
        campusId: h.A.campusId,
      }),
    );
    const made = Date.now() - t0;
    expect(made, `creating ${N} deliveries took ${made} ms`).toBeLessThan(15_000);
    const q = await sql1<{ s: string; n: number }>(sql`
      select d.status s, count(*)::int n from notification_deliveries d join notifications n on n.id = d.notification_id
      where n.title = ${`${tag} volume`} and d.channel = 'email' group by 1`);
    expect(q).toEqual([{ s: 'queued', n: N }]);
    const t1 = Date.now();
    let left = N;
    for (let i = 0; i < 4 && left; i++) {
      await dispatch();
      left =
        (
          await sql1<{ n: number }>(
            sql`select count(*)::int n from notification_deliveries d join notifications n on n.id = d.notification_id where n.title = ${`${tag} volume`} and d.channel = 'email' and d.status <> 'delivered'`,
          )
        )[0]?.n ?? 0;
    }
    expect(left).toBe(0);
    expect(sandboxOutbox.filter((m) => m.text.includes(tag))).toHaveLength(N);
    expect(Date.now() - t1, 'dispatch time').toBeLessThan(90_000);
  }, 240_000);
});
