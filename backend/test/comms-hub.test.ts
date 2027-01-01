import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  absenceAlerts,
  runFeeReminders,
} from '../src/modules/communications/application/automations.js';
import { sandboxOutbox } from '../src/modules/communications/application/channels/sandbox.js';
import {
  applyReceipt,
  type DispatchDeps,
  dispatchTenant,
} from '../src/modules/communications/application/dispatcher.js';
import type { SecretsPort } from '../src/modules/communications/application/ports.js';
import { ProvidersService } from '../src/modules/communications/application/providers.service.js';
import { COMMS_SECRETS } from '../src/modules/communications/application/tokens.js';
import { users } from '../src/modules/identity/infrastructure/schema.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { auditLog } from '../src/platform/audit/schema.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { AppError } from '../src/platform/errors/app-error.js';
import { addMember, PASSWORD, seedTenant, TEST_ENCRYPTION_KEY, testEnv } from './fixtures.js';
import { harness, uniq } from './harness.js';

type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let classId: string;
let deps: DispatchDeps;
const noSleep = async () => {};
const minutes = (n: number) => n * 60_000;
const hours = (n: number) => n * 3_600_000;
const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
const plusDays = (n: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(
    new Date(Date.now() + n * 86_400_000),
  );
const org = (inst: string) => ({ tenantId: inst, campus: ALL_CAMPUSES });

/** A stand-in for the one test that builds a service for a production environment. */
class MemorySecrets implements SecretsPort {
  private readonly m = new Map<string, string>();
  async get(_tx: unknown, i: string, p: string, n: string) {
    return this.m.get(`${i}|${p}|${n}`);
  }
  async put(_tx: unknown, i: string, p: string, n: string, v: string) {
    this.m.set(`${i}|${p}|${n}`, v);
  }
  async remove(_tx: unknown, i: string, p: string, n: string) {
    this.m.delete(`${i}|${p}|${n}`);
  }
  async status() {
    return [];
  }
}

interface Kid {
  userId: string;
  username: string;
  guardianEmail: string;
  guardianTemp: string | null;
  tempPassword: string;
}
let phoneSeq = 1000000;
/** An active student in `classId` with a guardian that has its own email and phone. */
async function kid(inClass = classId, opts: { phone?: string } = {}): Promise<Kid> {
  const username = `kid.${uniq()}`;
  const guardianEmail = `g-${uniq()}@example.test`;
  const phone = opts.phone ?? `0300 ${phoneSeq++}`;
  const res = await h.call('POST', '/people/students', h.adminA, {
    name: `Kid ${username}`,
    username,
    guardian: { name: 'Parent Name', email: guardianEmail, phone },
  });
  expect(res.statusCode, res.body).toBe(201);
  const body = res.json();
  const rows = (await h.call('GET', '/people/students', h.adminA)).json() as {
    userId: string;
    username: string;
    membershipId: string;
  }[];
  const row = rows.find((r) => r.username === username);
  if (!row) throw new Error('student row');
  const asPlatform = <T>(fn: Parameters<H['db']['withPlatform']>[1]) =>
    h.db.withPlatform({ actor: 't', action: 't', reason: 'fixture' }, fn) as Promise<T>;
  await asPlatform((tx) =>
    tx.update(memberships).set({ status: 'active' }).where(eq(memberships.id, row.membershipId)),
  );
  const [g] = await asPlatform<{ id: string }[]>((tx) =>
    tx
      .select({ id: memberships.id })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(users.email, guardianEmail)),
  );
  if (g)
    await asPlatform((tx) =>
      tx.update(memberships).set({ status: 'active' }).where(eq(memberships.id, g.id)),
    );
  await h.ok(
    h.call('POST', `/academics/classes/${inClass}/students`, h.adminA, {
      studentUserIds: [row.userId],
    }),
  );
  return {
    userId: row.userId,
    username,
    guardianEmail,
    guardianTemp: body.guardian.tempPassword,
    tempPassword: body.tempPassword,
  };
}

const setSandbox = (
  channel: 'email' | 'sms' | 'whatsapp',
  config: Record<string, unknown> = {},
  cookie = h.adminA,
) =>
  h.call('PUT', `/communications/providers/${channel}`, cookie, {
    provider: 'sandbox',
    enabled: true,
    config,
  });

let keyN = 0;
const key = () =>
  `00000000-0000-4000-8000-${String(Date.now()).slice(-8)}${String(keyN++).padStart(4, '0')}`;
const campaign = (over: Record<string, unknown> = {}, cookie = h.adminA) =>
  h.call('POST', '/communications/campaigns', cookie, {
    idempotencyKey: key(),
    action: 'send',
    kind: 'announcement',
    title: 'Hello {recipient_name}',
    body: 'A message from the office',
    audience: { roles: ['guardians'], classIds: [classId] },
    channels: [],
    ...over,
  });
const counts = async (id: string, channel?: string) => {
  const r = (
    await h.ok<{ counts: { channel: string; status: string; n: number }[] }>(
      h.call('GET', `/communications/campaigns/${id}`, h.adminA),
    )
  ).counts;
  const out: Record<string, number> = {};
  for (const c of r)
    if (!channel || c.channel === channel) out[c.status] = (out[c.status] ?? 0) + c.n;
  return out;
};
const dispatch = (asOf = new Date()) => dispatchTenant(deps, h.A.institutionId, { asOf });
const marker = (text: string) => sandboxOutbox.filter((m) => m.text.includes(text));

beforeAll(async () => {
  h = await harness({
    RATE_LIMIT_USER_PER_MINUTE: '100000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
  });
  const c = h.adminA;
  const y = new Date().getFullYear();
  const session = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/sessions', c, {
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
      h.call('POST', '/academics/sections', c, { name: 'A', sessionId: session }),
      201,
    )
  ).id;
  classId = (
    await h.ok<{ id: string }>(
      h.call('POST', '/academics/classes', c, { sectionId: sec, name: 'Grade 5' }),
      201,
    )
  ).id;
  deps = {
    db: h.db,
    box: new SecretBox(TEST_ENCRYPTION_KEY),
    secrets: h.app.get(COMMS_SECRETS),
    env: { nodeEnv: 'test' },
    sleep: noSleep,
  };
}, 120_000);
afterAll(() => h.close());

describe('templates', () => {
  const t = (over: Record<string, unknown> = {}) => ({
    channel: 'sms',
    name: `T ${uniq()}`,
    body: 'Dear {recipient_name}, hello from {institute_name}',
    ...over,
  });
  it('saves a valid template, with its placeholders in order', async () => {
    const r = await h.ok<{ id: string }>(
      h.call('POST', '/communications/templates', h.adminA, t()),
      201,
    );
    const list = await h.ok<{
      templates: { id: string; variables: string[] }[];
      builtin: { key: string }[];
      placeholders: { name: string }[];
    }>(h.call('GET', '/communications/templates', h.adminA));
    expect(list.templates.find((x) => x.id === r.id)?.variables).toEqual([
      'recipient_name',
      'institute_name',
    ]);
    expect(list.builtin.map((b) => b.key)).toContain('fee_overdue');
    expect(list.placeholders.map((p) => p.name)).toContain('amount_due');
  });
  it('refuses an unknown placeholder, a stray brace, and an email without a subject', async () => {
    for (const body of [
      { body: 'Hi {nope}' },
      { body: 'Hi {recipient_name' },
      { channel: 'email', body: 'Hi' },
    ]) {
      const r = await h.call('POST', '/communications/templates', h.adminA, t(body));
      expect(r.statusCode).toBe(400);
      expect(r.json().code).toBe('COMMS_TEMPLATE_INVALID');
    }
  });
  it('WhatsApp: needs the Meta template name; shape rules; a non-administrator cannot mark it approved', async () => {
    const wa = (over: Record<string, unknown> = {}) =>
      t({
        channel: 'whatsapp',
        providerTemplate: `fee_${uniq()}`.replace(/[^a-z0-9_]/g, ''),
        body: 'Hello {recipient_name}, fees are due.',
        ...over,
      });
    expect(
      (
        await h.call('POST', '/communications/templates', h.adminA, wa({ providerTemplate: null }))
      ).json().code,
    ).toBe('COMMS_TEMPLATE_INVALID');
    expect(
      (
        await h.call(
          'POST',
          '/communications/templates',
          h.adminA,
          wa({ body: '{recipient_name} hello' }),
        )
      ).json().code,
    ).toBe('COMMS_TEMPLATE_INVALID');
    const teacher = await h.teacher(h.adminA);
    expect(
      (
        await h.call(
          'POST',
          '/communications/templates',
          teacher.cookie,
          wa({ providerStatus: 'approved' }),
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (await h.call('POST', '/communications/templates', teacher.cookie, wa())).statusCode,
    ).toBe(201);
    expect(
      (
        await h.call(
          'POST',
          '/communications/templates',
          h.adminA,
          wa({ providerStatus: 'approved' }),
        )
      ).statusCode,
    ).toBe(201);
  });
  it('duplicate name in the same channel and language conflicts; archive hides it', async () => {
    const body = t();
    const a = await h.ok<{ id: string }>(
      h.call('POST', '/communications/templates', h.adminA, body),
      201,
    );
    expect((await h.call('POST', '/communications/templates', h.adminA, body)).statusCode).toBe(
      409,
    );
    expect(
      (await h.call('POST', `/communications/templates/${a.id}/archive`, h.adminA, {})).statusCode,
    ).toBe(204);
    const list = await h.ok<{ templates: { id: string }[] }>(
      h.call('GET', '/communications/templates', h.adminA),
    );
    expect(list.templates.find((x) => x.id === a.id)).toBeUndefined();
  });
});

describe('audience builder and preview', () => {
  it('counts guardians of a class, and who is reachable on each channel', async () => {
    const c2 = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: (
            await h.ok<{ id: string }[]>(h.call('GET', '/academics/sections', h.adminA))
          )[0]?.id,
          name: `Grade P${uniq()}`,
        }),
        201,
      )
    ).id;
    const kids = [await kid(c2), await kid(c2), await kid(c2)];
    await setSandbox('email');
    // The second guardian opts out of email.
    const g = await h.signIn({ email: kids[1]?.guardianEmail }, kids[1]?.guardianTemp as string);
    expect(
      (await h.call('PUT', '/communications/preferences/email', g, { optedOut: true })).statusCode,
    ).toBe(204);
    const p = await h.ok<{
      total: number;
      byKind: Record<string, number>;
      reach: Record<string, { reachable: number; optedOut: number; noContact: number }>;
    }>(
      h.call('POST', '/communications/audience/preview', h.adminA, {
        roles: ['guardians', 'students'],
        classIds: [c2],
      }),
      200,
    );
    expect(p.total).toBe(6);
    expect(p.byKind).toMatchObject({ guardian: 3, student: 3 });
    const { email, sms } = p.reach as Record<'email' | 'sms', Record<string, number>>;
    expect(email.optedOut).toBe(1);
    expect((email.reachable ?? 0) + (email.optedOut ?? 0) + (email.noContact ?? 0)).toBe(6);
    expect(sms.reachable).toBe(3); // guardians have phones; the new students have none
    expect(sms.noContact).toBe(3);
  });
  it('a fee condition narrows guardians to those who owe, and needs fees:read', async () => {
    const c3 = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: (
            await h.ok<{ id: string }[]>(h.call('GET', '/academics/sections', h.adminA))
          )[0]?.id,
          name: `Grade F${uniq()}`,
        }),
        201,
      )
    ).id;
    const owes = await kid(c3);
    const clear = await kid(c3);
    await h.ok(
      h.call('POST', '/fees/vouchers', h.adminA, {
        studentUserIds: [owes.userId],
        title: 'Tuition',
        amountPkr: 5000,
        dueOn: plusDays(-5),
      }),
      201,
    );
    await h.ok(
      h.call('POST', '/fees/vouchers', h.adminA, {
        studentUserIds: [clear.userId],
        title: 'Tuition',
        amountPkr: 5000,
        dueOn: plusDays(10),
      }),
      201,
    );
    const count = async (feeStatus: unknown) =>
      (
        await h.ok<{ total: number }>(
          h.call('POST', '/communications/audience/preview', h.adminA, {
            roles: ['guardians'],
            classIds: [c3],
            feeStatus,
          }),
          200,
        )
      ).total;
    expect(await count({ state: 'overdue' })).toBe(1);
    expect(await count({ state: 'outstanding' })).toBe(2);
    expect(await count({ state: 'due_in', days: 10 })).toBe(1);
    expect(await count({ state: 'overdue_by', days: 5 })).toBe(1);
    expect(await count({ state: 'paid_up' })).toBe(0);
    const teacher = await h.teacher(h.adminA);
    const r = await h.call('POST', '/communications/audience/preview', teacher.cookie, {
      roles: ['guardians'],
      classIds: [c3],
      feeStatus: { state: 'overdue' },
    });
    expect(r.statusCode).toBe(403);
    // Staff with a fee condition makes no sense.
    expect(
      (
        await h.call('POST', '/communications/audience/preview', h.adminA, {
          roles: ['staff'],
          feeStatus: { state: 'overdue' },
        })
      ).statusCode,
    ).toBe(400);
    // Another institute's class id reaches nobody.
    expect(
      (
        await h.ok<{ total: number }>(
          h.call('POST', '/communications/audience/preview', h.adminB, {
            roles: ['guardians'],
            classIds: [c3],
          }),
          200,
        )
      ).total,
    ).toBe(0);
  });
  it('individual picks are added on top and must belong to this institute', async () => {
    const k = await kid();
    const p = await h.ok<{ total: number }>(
      h.call('POST', '/communications/audience/preview', h.adminA, {
        roles: [],
        userIds: [k.userId, h.B.ownerUserId],
      }),
      200,
    );
    expect(p.total).toBe(1);
  });
});

describe('sending: states, retries, receipts', () => {
  it('sandbox forced to fail 2 of 10: those 2 retry, then show failed, and are never counted delivered', async () => {
    const c = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: (
            await h.ok<{ id: string }[]>(h.call('GET', '/academics/sections', h.adminA))
          )[0]?.id,
          name: `Grade T${uniq()}`,
        }),
        201,
      )
    ).id;
    const kids: Kid[] = [];
    for (let i = 0; i < 10; i++) kids.push(await kid(c));
    const bad = [kids[3]?.guardianEmail as string, kids[7]?.guardianEmail as string];
    await h.ok(setSandbox('email', { failTo: bad }), 204);
    const tag = `T${uniq()}`;
    const res = await h.ok<{ id: string; recipients: number }>(
      campaign({
        audience: { roles: ['guardians'], classIds: [c] },
        channels: ['email'],
        body: `${tag} for {student_name}`,
      }),
      201,
    );
    expect(res.recipients).toBe(10);
    expect(await counts(res.id, 'email')).toEqual({ queued: 10 });
    // Pass 1: 8 sent and delivered (sandbox receipt), 2 will retry.
    const t0 = new Date();
    const first = await dispatch(t0);
    expect(first).toMatchObject({ claimed: 10, sent: 8, delivered: 8, retrying: 2, failed: 0 });
    expect(await counts(res.id, 'email')).toEqual({ delivered: 8, queued: 2 });
    // Nothing is due yet 10 seconds later (backoff is 30 s).
    expect((await dispatch(new Date(t0.getTime() + 10_000))).claimed).toBe(0);
    // Four more passes, spaced beyond each backoff: attempts 2..5, all failing.
    for (let k = 1; k <= 4; k++) await dispatch(new Date(t0.getTime() + hours(2 * k)));
    expect(await counts(res.id, 'email')).toEqual({ delivered: 8, failed: 2 });
    // Exactly the 8 good recipients got an email, once each.
    const got = marker(tag);
    expect(got).toHaveLength(8);
    expect(new Set(got.map((m) => m.to)).size).toBe(8);
    expect(got.some((m) => bad.includes(m.to))).toBe(false);
    // The report names who failed and how many attempts were made.
    const rep = await h.ok<{
      items: { status: string; attempts: number; reason: string | null; channel: string }[];
    }>(
      h.call(
        'GET',
        `/communications/campaigns/${res.id}/recipients?channel=email&status=failed`,
        h.adminA,
      ),
    );
    expect(rep.items).toHaveLength(2);
    expect(rep.items.every((r) => r.attempts === 5 && r.reason?.includes('forced'))).toBe(true);
    expect(
      (
        await h.ok<{ status: string }>(
          h.call('GET', `/communications/campaigns/${res.id}`, h.adminA),
        )
      ).status,
    ).toBe('done');
    // A person can retry the failed ones once the provider is fine again.
    await h.ok(setSandbox('email', {}), 204);
    const retry = await h.ok<{ requeued: number }>(
      h.call('POST', `/communications/campaigns/${res.id}/retry-failed`, h.adminA, {}),
      200,
    );
    expect(retry.requeued).toBe(2);
    await dispatch(new Date(t0.getTime() + hours(20)));
    expect(await counts(res.id, 'email')).toEqual({ delivered: 10 });
    expect(marker(tag)).toHaveLength(10);
  });

  it('two workers at once send every message exactly once', async () => {
    const c = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: (
            await h.ok<{ id: string }[]>(h.call('GET', '/academics/sections', h.adminA))
          )[0]?.id,
          name: `Grade W${uniq()}`,
        }),
        201,
      )
    ).id;
    for (let i = 0; i < 12; i++) await kid(c);
    await h.ok(setSandbox('sms'), 204);
    const tag = `W${uniq()}`;
    const res = await h.ok<{ id: string }>(
      campaign({
        audience: { roles: ['guardians'], classIds: [c] },
        channels: ['sms'],
        body: `${tag} hi`,
      }),
      201,
    );
    const now = new Date();
    await Promise.all([dispatch(now), dispatch(now), dispatch(now)]);
    expect(await counts(res.id, 'sms')).toEqual({ delivered: 12 });
    expect(marker(tag)).toHaveLength(12);
    expect(new Set(marker(tag).map((m) => m.to)).size).toBe(12);
  });

  it('a scheduled campaign sends once even when two workers run', async () => {
    const c = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: (
            await h.ok<{ id: string }[]>(h.call('GET', '/academics/sections', h.adminA))
          )[0]?.id,
          name: `Grade S${uniq()}`,
        }),
        201,
      )
    ).id;
    for (let i = 0; i < 6; i++) await kid(c);
    await h.ok(setSandbox('sms'), 204);
    const tag = `S${uniq()}`;
    const at = new Date(Date.now() + minutes(10));
    const res = await h.ok<{ id: string; status: string }>(
      campaign({
        audience: { roles: ['guardians'], classIds: [c] },
        channels: ['sms'],
        body: `${tag} hi`,
        action: 'schedule',
        scheduledAt: at.toISOString(),
      }),
      201,
    );
    expect(res.status).toBe('scheduled');
    // Not yet due: nothing starts.
    await Promise.all([dispatch(new Date()), dispatch(new Date())]);
    expect(
      (
        await h.ok<{ status: string; recipients: number | null }>(
          h.call('GET', `/communications/campaigns/${res.id}`, h.adminA),
        )
      ).status,
    ).toBe('scheduled');
    expect(marker(tag)).toHaveLength(0);
    // Due: two workers race.
    const due = new Date(at.getTime() + 1000);
    const [a, b] = await Promise.all([dispatch(due), dispatch(due)]);
    expect(a.started + b.started).toBe(1);
    const detail = await h.ok<{ status: string; recipients: number }>(
      h.call('GET', `/communications/campaigns/${res.id}`, h.adminA),
    );
    expect(detail).toMatchObject({ status: 'done', recipients: 6 });
    expect(marker(tag)).toHaveLength(6);
    const n = await h.db.withTenant(
      org(h.A.institutionId),
      async (tx) =>
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from notifications where announcement_id = (select announcement_id from message_campaigns where id = ${res.id})`,
          )
        ).rows[0]?.n,
    );
    expect(n).toBe(6);
    // A third pass later changes nothing.
    await dispatch(new Date(due.getTime() + hours(1)));
    expect(marker(tag)).toHaveLength(6);
  });

  it('a campaign can be cancelled while scheduled, but not after it started', async () => {
    await h.ok(setSandbox('sms'), 204);
    const k = await kid();
    const aud = { roles: [], userIds: [k.userId] };
    const s = await h.ok<{ id: string }>(
      campaign({
        audience: aud,
        action: 'schedule',
        scheduledAt: new Date(Date.now() + minutes(30)).toISOString(),
      }),
      201,
    );
    expect(
      (await h.call('POST', `/communications/campaigns/${s.id}/cancel`, h.adminA, {})).statusCode,
    ).toBe(204);
    expect(
      (await h.call('POST', `/communications/campaigns/${s.id}/cancel`, h.adminA, {})).json().code,
    ).toBe('COMMS_CAMPAIGN_STATE');
    await dispatch(new Date(Date.now() + hours(1)));
    expect(
      (await h.ok<{ status: string }>(h.call('GET', `/communications/campaigns/${s.id}`, h.adminA)))
        .status,
    ).toBe('cancelled');
    const sent = await h.ok<{ id: string }>(campaign({ audience: aud }), 201);
    expect(
      (await h.call('POST', `/communications/campaigns/${sent.id}/cancel`, h.adminA, {}))
        .statusCode,
    ).toBe(409);
    expect(
      (await h.call('POST', `/communications/campaigns/${sent.id}/send`, h.adminA, {})).statusCode,
    ).toBe(409);
    expect(
      (await h.call('DELETE', `/communications/campaigns/${sent.id}`, h.adminA)).statusCode,
    ).toBe(409);
    // A draft can be saved, sent later, and a draft can be deleted.
    const d = await h.ok<{ id: string; status: string }>(
      campaign({ audience: aud, action: 'draft' }),
      201,
    );
    expect(d.status).toBe('draft');
    expect(
      (
        await h.ok<{ recipients: number }>(
          h.call('POST', `/communications/campaigns/${d.id}/send`, h.adminA, {}),
          200,
        )
      ).recipients,
    ).toBe(1);
    const d2 = await h.ok<{ id: string }>(campaign({ audience: aud, action: 'draft' }), 201);
    expect(
      (await h.call('DELETE', `/communications/campaigns/${d2.id}`, h.adminA)).statusCode,
    ).toBe(204);
  });

  it('pressing Send twice (same key) makes one campaign and one set of messages', async () => {
    const k = await kid();
    const body = {
      idempotencyKey: key(),
      action: 'send',
      kind: 'notice',
      title: 'Once',
      body: 'only once',
      audience: { roles: [], userIds: [k.userId] },
      channels: [],
    };
    const [a, b] = await Promise.all([
      h.call('POST', '/communications/campaigns', h.adminA, body),
      h.call('POST', '/communications/campaigns', h.adminA, body),
    ]);
    const ids = [a, b].map((r) => (r.statusCode < 300 ? r.json().id : null));
    expect(new Set(ids.filter(Boolean)).size).toBe(1);
    const n = await h.db.withTenant(
      org(h.A.institutionId),
      async (tx) =>
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from message_campaigns where idempotency_key = ${body.idempotencyKey}`,
          )
        ).rows[0]?.n,
    );
    expect(n).toBe(1);
  });

  it('"sent" is not "delivered": without a receipt it stays sent, then becomes unknown; a late receipt settles it', async () => {
    await h.ok(setSandbox('whatsapp', { receipts: 'none' }), 204);
    // A WhatsApp template Meta approved.
    const tpl = await h.ok<{ id: string }>(
      h.call('POST', '/communications/templates', h.adminA, {
        channel: 'whatsapp',
        name: `wa ${uniq()}`,
        providerTemplate: `hello_${uniq()}`.replace(/[^a-z0-9_]/g, ''),
        body: 'Hello {recipient_name}, news from {institute_name}.',
        providerStatus: 'approved',
      }),
      201,
    );
    await kid();
    const res = await h
      .ok<{ id: string }>(
        campaign({
          audience: { roles: [], userIds: [] },
          channels: ['whatsapp'],
          whatsappTemplateId: tpl.id,
        }).then((r) => r),
        201,
      )
      .catch(() => null);
    expect(res).toBeNull(); // no userIds: roles empty and userIds empty is refused
    const r2 = await h.ok<{ id: string }>(
      campaign({
        audience: { roles: ['guardians'], userIds: [], studentIds: undefined, classIds: [classId] },
        channels: ['whatsapp'],
        whatsappTemplateId: tpl.id,
      }),
      201,
    );
    const t0 = new Date();
    await dispatch(t0);
    const c1 = await counts(r2.id, 'whatsapp');
    expect(c1.delivered ?? 0).toBe(0);
    expect(c1.sent).toBeGreaterThan(0);
    await dispatch(new Date(t0.getTime() + hours(25)));
    const c2 = await counts(r2.id, 'whatsapp');
    expect(c2.sent ?? 0).toBe(0);
    expect(c2.unknown).toBe(c1.sent);
    // A delivery receipt arrives late: unknown becomes delivered, once.
    const ref = await h.db.withTenant(
      org(h.A.institutionId),
      async (tx) =>
        (
          await tx.execute<{ provider_ref: string }>(
            sql`select provider_ref from notification_deliveries where campaign_id = ${r2.id} and channel = 'whatsapp' limit 1`,
          )
        ).rows[0]?.provider_ref as string,
    );
    const apply = (status: 'delivered' | 'failed', r = ref) =>
      h.db.withTenant(org(h.A.institutionId), (tx) =>
        applyReceipt(tx, { provider: 'sandbox', ref: r, status, at: new Date() }),
      );
    expect(await apply('delivered')).toBe(true);
    expect(await apply('delivered')).toBe(true); // a repeat is harmless
    expect(await apply('delivered', 'wamid.nobody')).toBe(false); // unknown reference: the provider should retry
    const c3 = await counts(r2.id, 'whatsapp');
    expect(c3.delivered).toBe(1);
    expect(c3.unknown).toBe((c1.sent ?? 0) - 1);
    // A delivered message cannot be failed afterwards.
    expect(await apply('failed')).toBe(true);
    expect((await counts(r2.id, 'whatsapp')).delivered).toBe(1);
  });

  it('a crashed worker: a provider that honours idempotency keys is asked again, one that does not is never re-sent', async () => {
    const c = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: (
            await h.ok<{ id: string }[]>(h.call('GET', '/academics/sections', h.adminA))
          )[0]?.id,
          name: `Grade C${uniq()}`,
        }),
        201,
      )
    ).id;
    await kid(c);
    await h.ok(setSandbox('email'), 204);
    await h.ok(setSandbox('sms'), 204);
    const tag = `C${uniq()}`;
    const res = await h.ok<{ id: string }>(
      campaign({
        audience: { roles: ['guardians'], classIds: [c] },
        channels: ['email', 'sms'],
        body: `${tag} x`,
      }),
      201,
    );
    // Simulate: a worker claimed both deliveries, then died before recording anything.
    await h.db.withTenant(org(h.A.institutionId), (tx) =>
      tx.execute(
        sql`update notification_deliveries set locked_until = now() - interval '1 minute', attempts = 1 where campaign_id = ${res.id} and channel <> 'in_app'`,
      ),
    );
    await dispatch(new Date());
    expect(await counts(res.id, 'email')).toEqual({ delivered: 1 });
    expect(await counts(res.id, 'sms')).toEqual({ unknown: 1 });
    expect(marker(tag).map((m) => m.channel)).toEqual(['email']);
  });

  it('a recipient with no phone or a malformed one is skipped and the report says why', async () => {
    const c = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: (
            await h.ok<{ id: string }[]>(h.call('GET', '/academics/sections', h.adminA))
          )[0]?.id,
          name: `Grade N${uniq()}`,
        }),
        201,
      )
    ).id;
    await kid(c);
    await kid(c, { phone: '0300 5550000' });
    await h.ok(setSandbox('sms'), 204);
    // Break one guardian's phone so it is not a valid number.
    await h.db.withPlatform({ actor: 't', action: 't', reason: 'fixture' }, (tx) =>
      tx.execute(
        sql`update guardians set phone = 'not-a-number' where phone = (select phone from guardians g2 where g2.institution_id = ${h.A.institutionId} order by created_at desc limit 1) and institution_id = ${h.A.institutionId}`,
      ),
    );
    const res = await h.ok<{ id: string }>(
      campaign({
        audience: { roles: ['students', 'guardians'], classIds: [c] },
        channels: ['sms'],
        body: 'hello',
      }),
      201,
    );
    await dispatch(new Date());
    const rep = await h.ok<{ items: { status: string; reason: string | null }[] }>(
      h.call(
        'GET',
        `/communications/campaigns/${res.id}/recipients?channel=sms&pageSize=50`,
        h.adminA,
      ),
    );
    const reasons = rep.items.filter((r) => r.status === 'skipped').map((r) => r.reason);
    expect(reasons).toContain('No contact on file');
    expect(rep.items.some((r) => r.status === 'delivered')).toBe(true);
    expect(
      rep.items.some((r) => r.status === 'skipped' && r.reason === 'The phone number is not valid'),
    ).toBe(true);
  });
});

describe('opt-out and emergency notices', () => {
  it('opted-out guardians are skipped and the report says so; emergency notices bypass it, audited', async () => {
    const c = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: (
            await h.ok<{ id: string }[]>(h.call('GET', '/academics/sections', h.adminA))
          )[0]?.id,
          name: `Grade O${uniq()}`,
        }),
        201,
      )
    ).id;
    const kids = [await kid(c), await kid(c), await kid(c), await kid(c)];
    await h.ok(setSandbox('email'), 204);
    for (const k of kids.slice(0, 2)) {
      const g = await h.signIn({ email: k.guardianEmail }, k.guardianTemp as string);
      expect(
        (await h.call('PUT', '/communications/preferences/email', g, { optedOut: true }))
          .statusCode,
      ).toBe(204);
      const mine = await h.ok<{ channels: { channel: string; optedOut: boolean }[] }>(
        h.call('GET', '/communications/preferences', g),
      );
      expect(mine.channels.find((x) => x.channel === 'email')?.optedOut).toBe(true);
    }
    const tag = `O${uniq()}`;
    const res = await h.ok<{ id: string; recipients: number }>(
      campaign({
        audience: { roles: ['guardians'], classIds: [c] },
        channels: ['email'],
        body: `${tag} news`,
      }),
      201,
    );
    await dispatch(new Date());
    expect(await counts(res.id, 'email')).toEqual({ delivered: 2, skipped: 2 });
    expect(marker(tag)).toHaveLength(2);
    const skipped = await h.ok<{ items: { reason: string; status: string }[] }>(
      h.call(
        'GET',
        `/communications/campaigns/${res.id}/recipients?channel=email&status=skipped`,
        h.adminA,
      ),
    );
    expect(skipped.items.map((i) => i.reason)).toEqual([
      'Opted out of this channel',
      'Opted out of this channel',
    ]);
    // In-app still reaches everyone: opting out never hides the app inbox.
    expect((await counts(res.id, 'in_app')).delivered).toBe(4);

    // Emergency: administrators only; reaches the opted-out people too; marked and audited.
    const teacher = await h.teacher(h.adminA);
    expect(
      (
        await campaign(
          {
            emergency: true,
            audience: { roles: ['guardians'], classIds: [c] },
            channels: ['email'],
          },
          teacher.cookie,
        )
      ).statusCode,
    ).toBe(403);
    const tag2 = `E${uniq()}`;
    const em = await h.ok<{ id: string }>(
      campaign({
        emergency: true,
        kind: 'notice',
        title: 'URGENT',
        body: `${tag2} school closed`,
        audience: { roles: ['guardians'], classIds: [c] },
        channels: ['email'],
      }),
      201,
    );
    await dispatch(new Date());
    expect(await counts(em.id, 'email')).toEqual({ delivered: 4 });
    expect(marker(tag2)).toHaveLength(4);
    const rep = await h.ok<{ items: { bypassedOptOut: boolean }[] }>(
      h.call('GET', `/communications/campaigns/${em.id}/recipients?channel=email`, h.adminA),
    );
    expect(rep.items.filter((i) => i.bypassedOptOut)).toHaveLength(2);
    const audit = await h.db.withTenant(org(h.A.institutionId), (tx) =>
      tx
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.entityId, em.id), eq(auditLog.action, 'comms.emergency_sent'))),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.meta).toMatchObject({ emergency: true, optOutBypassed: 2, recipients: 4 });
    const inbox = await h.ok<{ title: string }[]>(
      h.call('GET', '/communications/notifications', h.adminA),
    );
    expect(Array.isArray(inbox)).toBe(true);
  });

  it('preferences cannot switch off in-app, and only the three outside channels exist', async () => {
    const t = await h.teacher(h.adminA);
    expect(
      (await h.call('PUT', '/communications/preferences/in_app', t.cookie, { optedOut: true }))
        .statusCode,
    ).toBe(400);
    expect(
      (await h.call('PUT', '/communications/preferences/sms', t.cookie, { optedOut: 'yes' }))
        .statusCode,
    ).toBe(400);
    const mine = await h.ok<{ inApp: string; channels: unknown[] }>(
      h.call('GET', '/communications/preferences', t.cookie),
    );
    expect(mine.inApp).toBe('always');
    expect(mine.channels).toHaveLength(3);
  });
});

describe('automations', () => {
  it('fee reminders: N days before and after, once per day and rule, with the real amounts', async () => {
    const c = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: (
            await h.ok<{ id: string }[]>(h.call('GET', '/academics/sections', h.adminA))
          )[0]?.id,
          name: `Grade R${uniq()}`,
        }),
        201,
      )
    ).id;
    const soon = await kid(c);
    const late = await kid(c);
    const none = await kid(c);
    await h.ok(
      h.call('POST', '/fees/vouchers', h.adminA, {
        studentUserIds: [soon.userId],
        title: 'March tuition',
        amountPkr: 4500,
        dueOn: plusDays(3),
      }),
      201,
    );
    await h.ok(
      h.call('POST', '/fees/vouchers', h.adminA, {
        studentUserIds: [late.userId],
        title: 'Feb tuition',
        amountPkr: 7000,
        dueOn: plusDays(-7),
      }),
      201,
    );
    await h.ok(
      h.call('POST', '/fees/vouchers', h.adminA, {
        studentUserIds: [none.userId],
        title: 'Later',
        amountPkr: 1000,
        dueOn: plusDays(20),
      }),
      201,
    );
    await h.ok(setSandbox('sms'), 204);
    expect(
      (
        await h.call('PUT', '/communications/automations', h.adminA, {
          feeBeforeDays: [3],
          feeAfterDays: [7],
          feeChannels: ['sms'],
          absenceChannels: [],
        })
      ).statusCode,
    ).toBe(204);
    const run = () =>
      h.db.withTenant(org(h.A.institutionId), (tx) =>
        runFeeReminders(tx, h.A.institutionId, today()),
      );
    expect(await run()).toBe(2);
    expect(await run()).toBe(0); // the same day again, or a second worker: nothing more
    const [soonG, lateG] = await Promise.all(
      [soon, late].map((k) =>
        h.db.withTenant(org(h.A.institutionId), async (tx) =>
          (
            await tx.execute<{ body: string }>(sql`
            select n.body from notifications n join users u on u.id = n.recipient_user_id where u.email = ${k.guardianEmail} and n.kind = 'fee_reminder'`)
          ).rows.map((r) => r.body),
        ),
      ),
    );
    expect(soonG).toHaveLength(1);
    expect(soonG?.[0]).toContain('PKR 4,500');
    expect(soonG?.[0]).toContain('March tuition');
    expect(lateG).toHaveLength(1);
    expect(lateG?.[0]).toContain('PKR 7,000');
    const n = await h.db.withTenant(
      org(h.A.institutionId),
      async (tx) =>
        (
          await tx.execute<{ n: number }>(
            sql`select count(*)::int as n from notifications n join users u on u.id = n.recipient_user_id where u.email = ${none.guardianEmail} and n.kind = 'fee_reminder'`,
          )
        ).rows[0]?.n,
    );
    expect(n).toBe(0);
    const t0 = new Date();
    await dispatch(t0);
    const sms = await h.db.withTenant(
      org(h.A.institutionId),
      async (tx) =>
        (
          await tx.execute<{ status: string; n: number }>(
            sql`select d.status, count(*)::int as n from notification_deliveries d join message_campaigns c on c.id = d.campaign_id where c.idempotency_key like ${`auto:fee:${today()}:%`} and d.channel = 'sms' group by 1`,
          )
        ).rows,
    );
    expect(sms).toEqual([{ status: 'delivered', n: 2 }]);
    // Bad settings are refused.
    expect(
      (await h.call('PUT', '/communications/automations', h.adminA, { feeBeforeDays: [99] }))
        .statusCode,
    ).toBe(400);
    expect(
      (await h.call('PUT', '/communications/automations', h.adminA, { feeChannels: ['pigeon'] }))
        .statusCode,
    ).toBe(400);
  });

  it('absence alerts: in-app as before, plus the chosen outside channel through the queue', async () => {
    const c = (
      await h.ok<{ id: string }>(
        h.call('POST', '/academics/classes', h.adminA, {
          sectionId: (
            await h.ok<{ id: string }[]>(h.call('GET', '/academics/sections', h.adminA))
          )[0]?.id,
          name: `Grade A${uniq()}`,
        }),
        201,
      )
    ).id;
    const k = await kid(c);
    await h.ok(setSandbox('sms'), 204);
    await h.ok(
      h.call('PUT', '/communications/automations', h.adminA, { absenceChannels: ['sms'] }),
      204,
    );
    await h.db.withTenant(
      {
        tenantId: h.A.institutionId,
        actorUserId: h.A.ownerUserId,
        campus: { campusId: h.A.campusId },
      },
      (tx) =>
        absenceAlerts(
          tx,
          h.A.institutionId,
          [{ studentId: k.userId, name: 'Kid Test' }],
          '2026-12-14',
          '/academics/attendance',
        ),
    );
    await dispatch(new Date());
    const rows = await h.db.withTenant(
      org(h.A.institutionId),
      async (tx) =>
        (
          await tx.execute<{ title: string; channel: string; status: string }>(sql`
        select n.title, d.channel, d.status from notifications n join notification_deliveries d on d.notification_id = n.id
        join users u on u.id = n.recipient_user_id where u.email = ${k.guardianEmail} and n.kind = 'attendance_alert' order by d.channel`)
        ).rows,
    );
    expect(rows).toEqual([
      { title: 'Kid Test was absent', channel: 'in_app', status: 'delivered' },
      { title: 'Kid Test was absent', channel: 'sms', status: 'delivered' },
    ]);
    await h.ok(
      h.call('PUT', '/communications/automations', h.adminA, { absenceChannels: [] }),
      204,
    );
  });
});

describe('providers and the sandbox', () => {
  it('credentials are never returned: only set / not set and the last 4', async () => {
    const res = await h.call('PUT', '/communications/providers/whatsapp', h.adminA, {
      provider: 'meta',
      enabled: true,
      config: { phoneNumberId: '123456789012' },
      secrets: { access_token: 'EAAGsecrettoken1234', app_secret: 'appsecret9876' },
    });
    expect(res.statusCode).toBe(204);
    const list = await h.call('GET', '/communications/providers', h.adminA);
    expect(list.body).not.toContain('secrettoken');
    expect(list.body).not.toContain('appsecret');
    const wa = list.json().channels.find((c: { channel: string }) => c.channel === 'whatsapp');
    expect(wa.credentials).toEqual(
      expect.arrayContaining([{ keyName: 'access_token', set: true, last4: '1234' }]),
    );
    expect(wa.ready).toBe(true);
    // The audit row names what changed, never the value.
    const audit = await h.db.withTenant(org(h.A.institutionId), (tx) =>
      tx.select().from(auditLog).where(eq(auditLog.action, 'comms.provider_saved')),
    );
    expect(JSON.stringify(audit)).not.toContain('secrettoken');
    expect(JSON.stringify(audit)).toContain('access_token');
    // Meta needs its phone number id.
    expect(
      (
        await h.call('PUT', '/communications/providers/whatsapp', h.adminA, {
          provider: 'meta',
          enabled: true,
          config: {},
        })
      ).statusCode,
    ).toBe(400);
    // Switched off or missing a credential: not ready, with a reason.
    await h.ok(
      h.call('PUT', '/communications/providers/email', h.adminA, {
        provider: 'resend',
        enabled: true,
        config: { from: 'X <x@y.test>' },
      }),
      204,
    );
    const email = (
      await h.ok<{ channels: { channel: string; ready: boolean; problem?: string }[] }>(
        h.call('GET', '/communications/providers', h.adminA),
      )
    ).channels.find((c) => c.channel === 'email');
    expect(email?.ready).toBe(false);
    expect(email?.problem).toBe('The Resend API key has not been entered.');
    // A campaign on a channel that is not ready is refused with the reason.
    const r = await campaign({ channels: ['email'] });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('COMMS_CHANNEL_NOT_READY');
    // SMS has no real provider yet.
    expect(
      (
        await h.call('PUT', '/communications/providers/sms', h.adminA, {
          provider: 'jazz',
          enabled: true,
        })
      ).statusCode,
    ).toBe(400);
  });

  it('the sandbox is refused in production, and every sandbox screen is flagged', async () => {
    const prod = new ProvidersService(
      h.db,
      { ...testEnv(), NODE_ENV: 'production' },
      new MemorySecrets(),
    );
    const actor = {
      institutionId: h.A.institutionId,
      userId: h.A.ownerUserId,
      campus: ALL_CAMPUSES,
    };
    await expect(
      prod.save(actor, 'email', { provider: 'sandbox', enabled: true }),
    ).rejects.toMatchObject({ code: 'COMMS_SANDBOX_REFUSED' });
    await expect(
      prod.save(actor, 'email', { provider: 'sandbox', enabled: true }),
    ).rejects.toBeInstanceOf(AppError);
    // Even a key that exists is refused: the check does not depend on credentials.
    await expect(
      prod.save(actor, 'sms', { provider: 'sandbox', enabled: false }),
    ).rejects.toMatchObject({ code: 'COMMS_SANDBOX_REFUSED' });
    // With no SMS service to choose, the screen says so instead of offering a switch (QA issue 28).
    const live = await prod.list(actor);
    expect(live.channels.find((c) => c.channel === 'sms')).toMatchObject({
      options: [],
      ready: false,
      problem: 'Edura cannot send SMS yet, so SMS messages are not delivered.',
    });
    await h.ok(setSandbox('sms'), 204);
    const opts = await h.ok<{ channels: { channel: string; sandbox: boolean; ready: boolean }[] }>(
      h.call('GET', '/communications/options', h.adminA),
    );
    expect(opts.channels.find((c) => c.channel === 'sms')).toMatchObject({
      sandbox: true,
      ready: true,
    });
    const dash = await h.ok<{ channels: { channel: string; sandbox: boolean }[] }>(
      h.call('GET', '/communications/dashboard', h.adminA),
    );
    expect(dash.channels.find((c) => c.channel === 'sms')?.sandbox).toBe(true);
    const id = (
      await h.ok<{ id: string }>(
        campaign({ channels: ['sms'], audience: { roles: ['guardians'], classIds: [classId] } }),
        201,
      )
    ).id;
    expect(
      (await h.ok<{ sandbox: boolean }>(h.call('GET', `/communications/campaigns/${id}`, h.adminA)))
        .sandbox,
    ).toBe(true);
  });

  it('a real adapter is used when configured: Resend gets the key, the from address and an idempotency key', async () => {
    const secrets = h.app.get(COMMS_SECRETS) as SecretsPort;
    const t = await seedTenant(h.db, 'resend');
    const owner = (await h.login({ email: t.ownerEmail, password: PASSWORD })).cookie;
    // The real credential store: sealed in the database, opened only by the adapter.
    await h.db.withTenant(org(t.institutionId), (tx) =>
      secrets.put(tx, t.institutionId, 'resend', 'api_key', 're_live_KEY123', t.ownerUserId),
    );
    const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
    const fetchStub = async (
      url: string,
      init: { headers: Record<string, string>; body: string },
    ) => {
      calls.push({ url, headers: init.headers, body: init.body });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ id: `em_${calls.length}` }),
      };
    };
    await h.ok(
      h.call('PUT', '/communications/providers/email', owner, {
        provider: 'resend',
        enabled: true,
        config: { from: 'Hope <noreply@hope.example>' },
      }),
      204,
    );
    // The owner of a fresh institute has no guardians: message the owner themself.
    const res = await h.ok<{ id: string }>(
      h.call('POST', '/communications/campaigns', owner, {
        idempotencyKey: key(),
        action: 'send',
        kind: 'notice',
        title: 'Hi',
        body: 'hello there',
        audience: { roles: [], userIds: [t.ownerUserId] },
        channels: ['email'],
      }),
      201,
    );
    await dispatchTenant(
      { ...deps, env: { nodeEnv: 'test', fetch: fetchStub as never } },
      t.institutionId,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.resend.com/emails');
    expect(calls[0]?.headers.authorization).toBe('Bearer re_live_KEY123');
    expect(calls[0]?.headers['idempotency-key']).toMatch(/^[0-9a-f]{48}$/);
    expect(JSON.parse(calls[0]?.body as string)).toMatchObject({
      to: [t.ownerEmail],
      subject: 'Hi',
      text: 'hello there',
    });
    // Resend accepted it: "sent", not "delivered" (no receipt yet).
    const st = (
      await h.ok<{ counts: { channel: string; status: string }[] }>(
        h.call('GET', `/communications/campaigns/${res.id}`, owner),
      )
    ).counts.find((c) => c.channel === 'email');
    expect(st?.status).toBe('sent');
  });
});

describe('access: tenants, plans, roles, ownership', () => {
  it('another institute cannot see a campaign by id, and its SQL context sees none', async () => {
    const id = (
      await h.ok<{ id: string }>(
        campaign({ audience: { roles: ['guardians'], classIds: [classId] } }),
        201,
      )
    ).id;
    for (const path of [
      `/communications/campaigns/${id}`,
      `/communications/campaigns/${id}/recipients`,
    ])
      expect((await h.call('GET', path, h.adminB)).statusCode).toBe(404);
    for (const [m, path] of [
      ['POST', 'send'],
      ['POST', 'cancel'],
      ['POST', 'retry-failed'],
    ] as const)
      expect(
        (await h.call(m, `/communications/campaigns/${id}/${path}`, h.adminB, {})).statusCode,
      ).toBe(404);
    const seen = await h.db.withTenant(org(h.B.institutionId), async (tx) => ({
      c: (await tx.execute<{ n: number }>(sql`select count(*)::int as n from message_campaigns`))
        .rows[0]?.n,
      d: (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from notification_deliveries where campaign_id = ${id}`,
        )
      ).rows[0]?.n,
      t: (await tx.execute<{ n: number }>(sql`select count(*)::int as n from message_templates`))
        .rows[0]?.n,
    }));
    expect(seen).toEqual({ c: 0, d: 0, t: 0 });
  });

  it('a sender sees only their own campaigns; configure-holders see all; others are refused', async () => {
    const t1 = await h.teacher(h.adminA);
    const t2 = await h.teacher(h.adminA);
    const k = await kid();
    const mine = await h.ok<{ id: string }>(
      campaign({ kind: 'class_message', audience: { roles: [], userIds: [k.userId] } }, t1.cookie),
      201,
    );
    expect(
      (await h.call('GET', `/communications/campaigns/${mine.id}`, t1.cookie)).statusCode,
    ).toBe(200);
    for (const [m, p] of [
      ['GET', ''],
      ['GET', '/recipients'],
      ['POST', '/retry-failed'],
      ['POST', '/cancel'],
      ['POST', '/send'],
    ] as const)
      expect(
        (
          await h.call(
            m,
            `/communications/campaigns/${mine.id}${p}`,
            t2.cookie,
            m === 'POST' ? {} : undefined,
          )
        ).statusCode,
        p,
      ).toBe(404);
    const list = await h.ok<{ items: { id: string }[] }>(
      h.call('GET', '/communications/campaigns?pageSize=100', t2.cookie),
    );
    expect(list.items.find((x) => x.id === mine.id)).toBeUndefined();
    const all = await h.ok<{ items: { id: string }[] }>(
      h.call('GET', '/communications/campaigns?pageSize=100', h.adminA),
    );
    expect(all.items.find((x) => x.id === mine.id)).toBeDefined();
    // Administration is not for teachers, even by direct API call.
    for (const [m, p, b] of [
      ['GET', '/providers', undefined],
      ['PUT', '/providers/sms', { provider: 'sandbox', enabled: true }],
      ['GET', '/automations', undefined],
      ['PUT', '/automations', {}],
    ] as const)
      expect((await h.call(m, `/communications${p}`, t1.cookie, b)).statusCode, p).toBe(403);
    // Someone without comms:send at all gets nothing.
    const acct = await addMember(h.db, h.A, 'acct', ['fees:read']);
    const cookie = (await h.login({ email: acct.email, password: PASSWORD })).cookie;
    for (const p of ['/options', '/campaigns', '/templates', '/dashboard'])
      expect((await h.call('GET', `/communications${p}`, cookie)).statusCode, p).toBe(403);
    expect(
      (await h.call('POST', '/communications/audience/preview', cookie, { roles: ['staff'] }))
        .statusCode,
    ).toBe(403);
  });

  it('the hub is a Standard-and-up feature; a Basic institute keeps simple in-app messages', async () => {
    const t = await seedTenant(h.db, 'basic', { plan: 'basic' });
    const cookie = (await h.login({ email: t.ownerEmail, password: PASSWORD })).cookie;
    for (const p of ['/options', '/campaigns', '/templates', '/providers', '/dashboard']) {
      const r = await h.call('GET', `/communications${p}`, cookie);
      expect(r.statusCode, p).toBe(403);
      expect(r.json().code).toBe('PLAN_FEATURE_NOT_INCLUDED');
    }
    // Preferences are for everyone.
    expect((await h.call('GET', '/communications/preferences', cookie)).statusCode).toBe(200);
    // The old in-app message still works, and outside channels are recorded honestly as not set up.
    const r = await h.call('POST', '/communications', cookie, {
      kind: 'announcement',
      title: 'Hello',
      body: 'Hello all',
      audience: ['staff'],
      channels: ['sms'],
    });
    expect(r.statusCode).toBe(201);
    const rows = await h.db.withTenant(
      org(t.institutionId),
      async (tx) =>
        (
          await tx.execute<{ channel: string; status: string }>(
            sql`select channel, status from notification_deliveries order by channel`,
          )
        ).rows,
    );
    expect(rows).toEqual([
      { channel: 'in_app', status: 'delivered' },
      { channel: 'sms', status: 'not_configured' },
    ]);
  });

  it('validation: bad bodies, placeholders the audience cannot supply, missing sender values, schedule rules', async () => {
    const bad = async (over: Record<string, unknown>) => {
      const r = await campaign(over);
      expect(r.statusCode, JSON.stringify(over)).toBe(400);
      return r.json();
    };
    await bad({ body: 'Hi {nope}' });
    await bad({ audience: { roles: ['staff'] }, body: 'About {student_name}' });
    await bad({
      audience: { roles: ['guardians'], classIds: [classId] },
      body: 'You owe {amount_due}',
    });
    await bad({
      body: 'Event {event_name}',
      audience: { roles: ['guardians'], classIds: [classId] },
    });
    await bad({ body: 'ok', vars: { notaplaceholder: 'x' } });
    await bad({ action: 'schedule' });
    await bad({ action: 'schedule', scheduledAt: new Date(Date.now() - 1000).toISOString() });
    await bad({
      action: 'schedule',
      scheduledAt: new Date(Date.now() + 2 * 365 * 86_400_000).toISOString(),
    });
    await bad({ idempotencyKey: 'not-a-uuid' });
    await bad({ channels: ['pigeon'] });
    await bad({ title: 'x' });
    await bad({ body: 'Braces {{x}} not allowed' });
    await bad({ body: 'Open {brace' });
    // A sender-typed value is accepted and rendered.
    await h.ok(
      campaign({
        body: 'Event {event_name} at {venue}',
        vars: { event_name: 'Sports Day', venue: 'Main ground' },
        audience: { roles: [], userIds: [h.A.ownerUserId] },
      }),
      201,
    );
    const nobody = await campaign({
      audience: { roles: ['staff'], classIds: ['0190c1c0-0000-7000-8000-0000000000aa'] },
    });
    expect(nobody.json().code).toBe('COMMS_NO_RECIPIENTS');
  });

  it('text in a message is stored as typed and never interpreted (markup, SQL, braces)', async () => {
    const k = await kid();
    const evil = `<script>alert(1)</script>'; drop table users; --`;
    const r = await h.ok<{ id: string }>(
      campaign({ title: 'XSS test', body: evil, audience: { roles: [], userIds: [k.userId] } }),
      201,
    );
    const d = await h.ok<{ body: string }>(
      h.call('GET', `/communications/campaigns/${r.id}`, h.adminA),
    );
    expect(d.body).toBe(evil.trim());
  });

  it('list pages and filters work', async () => {
    const all = await h.ok<{
      items: unknown[];
      total: number;
      totalPages: number;
      pageSize: number;
    }>(h.call('GET', '/communications/campaigns?pageSize=2&page=1', h.adminA));
    expect(all.items).toHaveLength(2);
    expect(all.total).toBeGreaterThan(2);
    expect(all.totalPages).toBeGreaterThan(1);
    expect(
      (await h.call('GET', '/communications/campaigns?pageSize=1000', h.adminA)).statusCode,
    ).toBe(400);
    const sched = await h.ok<{ items: { status: string }[] }>(
      h.call('GET', '/communications/campaigns?status=cancelled&pageSize=100', h.adminA),
    );
    expect(sched.items.every((i) => i.status === 'cancelled')).toBe(true);
    expect(
      (await h.call('GET', '/communications/campaigns?status=bogus', h.adminA)).statusCode,
    ).toBe(400);
  });
});
