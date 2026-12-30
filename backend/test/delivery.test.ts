import { createHmac } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { absenceAlerts } from '../src/modules/communications/application/automations.js';
import { resolveAdapter } from '../src/modules/communications/application/channels/registry.js';
import { sandboxOutbox } from '../src/modules/communications/application/channels/sandbox.js';
import {
  applyReceipt,
  type DispatchDeps,
  dispatchTenant,
} from '../src/modules/communications/application/dispatcher.js';
import { notifyUsers, type Payload } from '../src/modules/communications/application/notify.js';
import type { SecretsPort } from '../src/modules/communications/application/ports.js';
import {
  commsRuntime,
  setCommsRuntime,
} from '../src/modules/communications/application/runtime.js';
import { COMMS_SECRETS } from '../src/modules/communications/application/tokens.js';
import { users } from '../src/modules/identity/infrastructure/schema.js';
import { memberships } from '../src/modules/tenancy/infrastructure/schema.js';
import { SecretBox } from '../src/platform/crypto/secretbox.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { runDueJobs } from '../src/platform/jobs/runner.js';
import { TEST_ENCRYPTION_KEY } from './fixtures.js';
import { harness, uniq } from './harness.js';

// What is left of communications after the Communication section was removed: the engine that
// delivers Edura's own notices (absence, fees, leave...) in the app and on the outside channels, on
// the real job queue and webhook route. Nobody can send or schedule a message of their own.
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let classId: string;
let deps: DispatchDeps;
const noSleep = async () => {};
const hours = (n: number) => n * 3_600_000;
const org = (inst: string = h.A.institutionId) => ({ tenantId: inst, campus: ALL_CAMPUSES });
const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  h.db.withTenant(org(), async (tx) => (await tx.execute<T>(query)).rows);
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

/** Switches a channel on, as the removed Provider Settings screen did. */
async function setProvider(
  channel: 'email' | 'sms' | 'whatsapp',
  provider = 'sandbox',
  config: Record<string, unknown> = {},
  secrets: Record<string, string> = {},
) {
  const store = h.app.get(COMMS_SECRETS) as SecretsPort;
  await h.db.withTenant(org(), async (tx) => {
    await tx.execute(sql`
      insert into comms_channel_settings (institution_id, channel, provider, enabled, config, updated_by)
      values (${h.A.institutionId}, ${channel}, ${provider}, true, ${JSON.stringify(config)}::jsonb, ${h.A.ownerUserId})
      on conflict (institution_id, channel) do update set provider = excluded.provider, enabled = true, config = excluded.config`);
    for (const [name, value] of Object.entries(secrets))
      await store.put(tx, h.A.institutionId, provider, name, value, h.A.ownerUserId);
  });
}

/** Sends one of Edura's notices to these people, the way every module does. */
const send = async (
  recipients: string[],
  channels: Payload['channels'],
  over: Partial<Payload> = {},
) => {
  const title = over.title ?? `N ${uniq()}`;
  await h.db.withTenant(org(), (tx) =>
    notifyUsers(tx, h.A.institutionId, recipients, {
      kind: 'notice',
      body: 'A notice from the office',
      channels,
      campusId: h.A.campusId,
      ...over,
      title,
    }),
  );
  return title;
};
const deliveries = (title: string, channel: string) =>
  q<{
    status: string;
    attempts: number;
    error: string | null;
    provider_ref: string | null;
    email: string;
  }>(
    sql`select d.status, d.attempts, d.error, d.provider_ref, u.email from notification_deliveries d
        join notifications n on n.id = d.notification_id join users u on u.id = n.recipient_user_id
        where n.title = ${title} and d.channel = ${channel} order by d.provider_ref`,
  );
const counts = async (title: string, channel: string) => {
  const out: Record<string, number> = {};
  for (const d of await deliveries(title, channel)) out[d.status] = (out[d.status] ?? 0) + 1;
  return out;
};
const userIdOf = async (email: string) =>
  (await q<{ id: string }>(sql`select id from users where email = ${email}`))[0]?.id as string;
const guardianOf = (k: Kid) => userIdOf(k.guardianEmail);
const dispatch = (asOf = new Date()) => dispatchTenant(deps, h.A.institutionId, { asOf });
const marker = (text: string) => sandboxOutbox.filter((m) => m.text.includes(text));

const stubFetch = () => {
  const calls: { url: string; body: string }[] = [];
  let n = 0;
  return {
    calls,
    fetch: async (url: string, init: { body: string }) => {
      calls.push({ url, body: init.body });
      n++;
      const id = url.includes('graph.facebook.com')
        ? { messages: [{ id: `wamid.T${n}` }] }
        : { id: `em_T${n}` };
      return { ok: true, status: 200, text: async () => JSON.stringify(id) };
    },
  };
};
const webhook = (path: string, raw: string, headers: Record<string, string>) =>
  h.app.inject({
    method: 'POST',
    url: `/v1/webhooks/comms/${path}`,
    headers: { 'content-type': 'application/json', ...headers },
    payload: raw,
  });
const metaBody = (ref: string, status = 'delivered') =>
  JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              statuses: [{ id: ref, status, timestamp: String(Math.floor(Date.now() / 1000)) }],
            },
          },
        ],
      },
    ],
  });
const metaSig = (raw: string, secret: string) =>
  `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;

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

describe('the Communication section is gone', () => {
  it('no one can send, schedule or set up anything, and chats cannot be opened', async () => {
    for (const [method, url] of [
      ['POST', '/communications'],
      ['GET', '/communications/history'],
      ['POST', '/communications/fee-reminders'],
      ['POST', '/communications/campaigns'],
      ['GET', '/communications/templates'],
      ['PUT', '/communications/providers/email'],
      ['PUT', '/communications/automations'],
      ['GET', '/messages/threads'],
      ['POST', '/messages/threads'],
      ['POST', '/messages/broadcast'],
      ['GET', '/messages/unread'],
      ['GET', '/messages/stream'],
    ] as const) {
      const r = await h.call(method, url, h.adminA, method === 'GET' ? undefined : {});
      expect(r.statusCode, `${method} ${url}`).toBe(404);
    }
  });

  it('a campaign left scheduled from before is never sent', async () => {
    await setProvider('email');
    const tag = `S${uniq()}`;
    await q(sql`
      insert into message_campaigns (institution_id, kind, title, body, audience, channels, status, scheduled_at, idempotency_key, created_by)
      values (${h.A.institutionId}, 'announcement', ${tag}, ${tag}, '{"roles":["guardians"]}'::jsonb,
        array['in_app','email']::text[], 'scheduled', now() - interval '1 hour', ${tag}, ${h.A.ownerUserId}) returning id`);
    await dispatch();
    await runDueJobs(h.db);
    expect(await q(sql`select status from message_campaigns where title = ${tag}`)).toEqual([
      { status: 'scheduled' },
    ]);
    expect(await q(sql`select 1 from notifications where title = ${tag}`)).toHaveLength(0);
  });
});

describe('notices on the outside channels', () => {
  it('an absence notice reaches the app and the chosen channel', async () => {
    const k = await kid();
    await setProvider('sms');
    await q(sql`
      insert into comms_settings (institution_id, absence_channels, updated_by)
      values (${h.A.institutionId}, array['sms']::text[], ${h.A.ownerUserId})
      on conflict (institution_id) do update set absence_channels = excluded.absence_channels returning 1`);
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
          [{ studentId: k.userId, name: 'Kid Absent' }],
          '2026-12-14',
          '/academics/attendance',
        ),
    );
    await dispatch();
    expect(await counts('Kid Absent was absent', 'in_app')).toEqual({ delivered: 1 });
    expect(await counts('Kid Absent was absent', 'sms')).toEqual({ delivered: 1 });
  });

  it('one dispatch job, and two runners deliver every message exactly once', async () => {
    await setProvider('email');
    const to = [
      await guardianOf(await kid()),
      await guardianOf(await kid()),
      await guardianOf(await kid()),
    ];
    await runDueJobs(h.db);
    const tag = `Q${uniq()}`;
    const title = await send(to, ['email'], { body: tag });
    expect(
      await q(
        sql`select 1 from jobs where kind = 'comms.dispatch' and status = 'queued' and run_at <= now()`,
      ),
    ).toHaveLength(1);
    expect(await counts(title, 'email')).toEqual({ queued: 3 });
    await Promise.all([runDueJobs(h.db), runDueJobs(h.db)]);
    await runDueJobs(h.db);
    expect(await counts(title, 'email')).toEqual({ delivered: 3 });
    expect(marker(tag)).toHaveLength(3);
  });

  it('a failing address is retried with backoff, then shown failed, never delivered', async () => {
    const good = await kid();
    const bad = await kid();
    await setProvider('email', 'sandbox', { failTo: [bad.guardianEmail] });
    const title = await send([await guardianOf(good), await guardianOf(bad)], ['email']);
    const t0 = new Date();
    expect(await dispatch(t0)).toMatchObject({ sent: 1, retrying: 1, failed: 0 });
    expect((await dispatch(new Date(t0.getTime() + 10_000))).claimed).toBe(0);
    for (let k = 1; k <= 4; k++) await dispatch(new Date(t0.getTime() + hours(2 * k)));
    expect(await counts(title, 'email')).toEqual({ delivered: 1, failed: 1 });
    const failed = (await deliveries(title, 'email')).find((d) => d.status === 'failed');
    expect(failed).toMatchObject({ attempts: 5, email: bad.guardianEmail });
  });

  it('"sent" is not "delivered": without a receipt it becomes unknown; a late receipt settles it', async () => {
    await setProvider('whatsapp', 'sandbox', { receipts: 'none' });
    const title = await send([await guardianOf(await kid())], ['whatsapp'], {
      whatsapp: { name: 'hello', language: 'en' },
    });
    const t0 = new Date();
    await dispatch(t0);
    expect(await counts(title, 'whatsapp')).toEqual({ sent: 1 });
    await dispatch(new Date(t0.getTime() + hours(25)));
    expect(await counts(title, 'whatsapp')).toEqual({ unknown: 1 });
    const ref = (await deliveries(title, 'whatsapp'))[0]?.provider_ref as string;
    const apply = (status: 'delivered' | 'failed', r = ref) =>
      h.db.withTenant(org(), (tx) =>
        applyReceipt(tx, { provider: 'sandbox', ref: r, status, at: new Date() }),
      );
    expect(await apply('delivered')).toBe(true);
    expect(await apply('delivered', 'wamid.nobody')).toBe(false);
    expect(await apply('failed')).toBe(true); // too late: a delivered message stays delivered
    expect(await counts(title, 'whatsapp')).toEqual({ delivered: 1 });
  });

  it('a crashed worker: an idempotent provider is asked again, another is never re-sent', async () => {
    const to = await guardianOf(await kid());
    await setProvider('email');
    await setProvider('sms');
    const tag = `C${uniq()}`;
    const title = await send([to], ['email', 'sms'], { body: tag });
    await q(sql`
      update notification_deliveries set locked_until = now() - interval '1 minute', attempts = 1
      where channel <> 'in_app' and notification_id in (select id from notifications where title = ${title}) returning 1`);
    await dispatch();
    expect(await counts(title, 'email')).toEqual({ delivered: 1 });
    expect(await counts(title, 'sms')).toEqual({ unknown: 1 });
    expect(marker(tag).map((m) => m.channel)).toEqual(['email']);
  });

  it('no phone or a malformed one is skipped, with the reason', async () => {
    const k = await kid();
    const to = await guardianOf(k);
    await setProvider('sms');
    await q(sql`update guardians set phone = 'not-a-number' where user_id = ${to} returning 1`);
    const title = await send([to], ['sms']);
    await dispatch();
    expect(await deliveries(title, 'sms')).toMatchObject([
      { status: 'skipped', error: 'invalid_phone' },
    ]);
  });

  it('someone who switched a channel off is skipped; in-app cannot be switched off', async () => {
    const k = await kid();
    await setProvider('email');
    const g = await h.signIn({ email: k.guardianEmail }, k.guardianTemp as string);
    const put = (channel: string) =>
      h.call('PUT', `/communications/preferences/${channel}`, g, { optedOut: true });
    expect((await put('email')).statusCode).toBe(204);
    expect((await put('in_app')).statusCode).toBe(400);
    const mine = await h.ok<{ channels: { channel: string; optedOut: boolean }[] }>(
      h.call('GET', '/communications/preferences', g),
    );
    expect(mine.channels.find((x) => x.channel === 'email')?.optedOut).toBe(true);
    const title = await send([await guardianOf(k)], ['email']);
    await dispatch();
    expect(await counts(title, 'email')).toEqual({ skipped: 1 });
    expect(await counts(title, 'in_app')).toEqual({ delivered: 1 });
  });

  it('the test provider is refused in production', async () => {
    const built = await h.db.withTenant(org(), (tx) =>
      resolveAdapter(tx, deps.secrets, { nodeEnv: 'production' }, h.A.institutionId, 'email'),
    );
    expect(built.adapter).toBeUndefined();
  });
});

describe('real providers and their receipts', () => {
  const SECRET = 'app-secret-for-tests';
  const inst = () => h.A.institutionId;
  let waTitle: string;
  let to: string[] = [];
  const refs: string[] = [];

  beforeAll(async () => {
    to = [
      await guardianOf(await kid()),
      await guardianOf(await kid()),
      await guardianOf(await kid()),
    ];
  });

  it('Meta: the handshake echoes the challenge only for the right verify token', async () => {
    await setProvider(
      'whatsapp',
      'meta',
      { phoneNumberId: '123456789012' },
      { access_token: 'EAAG-access-token-123', app_secret: SECRET, verify_token: 'verify-me' },
    );
    const url = (t: string, i = inst()) =>
      `/v1/webhooks/comms/whatsapp/${i}?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=777`;
    const good = await h.app.inject({ method: 'GET', url: url('verify-me') });
    expect([good.statusCode, good.body]).toEqual([200, '777']);
    expect((await h.app.inject({ method: 'GET', url: url('nope') })).statusCode).toBe(401);
    expect(
      (await h.app.inject({ method: 'GET', url: url('verify-me', h.B.institutionId) })).statusCode,
    ).toBe(401);
  });

  it('Meta: sent stays sent; only a signed receipt makes it delivered, once', async () => {
    const stub = stubFetch();
    setCommsRuntime({ ...commsRuntime(), fetch: stub.fetch });
    waTitle = await send(to, ['whatsapp'], { whatsapp: { name: 'news', language: 'en' } });
    await runDueJobs(h.db);
    expect(stub.calls).toHaveLength(3);
    expect(stub.calls[0]?.url).toContain('/123456789012/messages');
    expect(await counts(waTitle, 'whatsapp')).toEqual({ sent: 3 });
    refs.push(...(await deliveries(waTitle, 'whatsapp')).map((d) => d.provider_ref as string));
    const raw = metaBody(refs[0] as string);
    const headers = { 'x-hub-signature-256': metaSig(raw, SECRET) };
    const ok = await webhook(`whatsapp/${inst()}`, raw, headers);
    expect([ok.statusCode, ok.json()]).toEqual([200, { received: 1, applied: 1 }]);
    const again = await webhook(`whatsapp/${inst()}`, raw, headers);
    expect([again.statusCode, again.json()]).toEqual([200, { received: 1, applied: 0 }]);
    expect(await counts(waTitle, 'whatsapp')).toEqual({ sent: 2, delivered: 1 });
  });

  it('Meta: a forged, unsigned or misaddressed receipt changes nothing; an early one is retried', async () => {
    const path = `whatsapp/${inst()}`;
    const raw = metaBody(refs[1] as string);
    for (const headers of [
      {} as Record<string, string>,
      { 'x-hub-signature-256': metaSig(raw, 'wrong-secret') },
      { 'x-hub-signature-256': 'sha256=zz' },
      { 'x-hub-signature-256': metaSig(`${raw} `, SECRET) },
    ]) {
      const r = await webhook(path, raw, headers);
      expect(r.statusCode).toBe(401);
      expect(r.json().code).toBe('WEBHOOK_SIGNATURE_INVALID');
    }
    const other = await webhook(`whatsapp/${h.B.institutionId}`, raw, {
      'x-hub-signature-256': metaSig(raw, SECRET),
    });
    expect(other.statusCode).toBe(401);
    const early = metaBody('wamid.NOT-YET');
    expect(
      (await webhook(path, early, { 'x-hub-signature-256': metaSig(early, SECRET) })).statusCode,
    ).toBe(404);
    expect(
      await q(sql`select 1 from provider_webhook_events where event_id like '%wamid.NOT-YET%'`),
    ).toHaveLength(0);
    const failed = metaBody(refs[2] as string, 'failed');
    expect(
      (await webhook(path, failed, { 'x-hub-signature-256': metaSig(failed, SECRET) })).statusCode,
    ).toBe(200);
    expect(await counts(waTitle, 'whatsapp')).toEqual({ sent: 1, delivered: 1, failed: 1 });
  });

  it('Resend: gets the key, sender and idempotency key, and only a signed event delivers', async () => {
    const stub = stubFetch();
    const seen: Record<string, string>[] = [];
    setCommsRuntime({
      ...commsRuntime(),
      fetch: (async (url: string, init: { body: string; headers: Record<string, string> }) => {
        seen.push(init.headers);
        return stub.fetch(url, init);
      }) as never,
    });
    const whsec = `whsec_${Buffer.from('a-32-byte-signing-key-for-tests!').toString('base64')}`;
    await setProvider(
      'email',
      'resend',
      { from: 'Edura <noreply@example.test>' },
      { api_key: 're_test_key_123456', webhook_secret: whsec },
    );
    const title = await send(to, ['email']);
    await runDueJobs(h.db);
    expect(await counts(title, 'email')).toEqual({ sent: 3 });
    expect(seen[0]?.authorization).toBe('Bearer re_test_key_123456');
    expect(seen[0]?.['idempotency-key']).toMatch(/^[0-9a-f]{48}$/);
    expect(JSON.parse(stub.calls[0]?.body as string)).toMatchObject({
      from: 'Edura <noreply@example.test>',
      subject: title,
    });
    const ref = (await deliveries(title, 'email'))[0]?.provider_ref as string;
    const sign = (id: string, ts: number, raw: string, secret = whsec) =>
      `v1,${createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
        .update(`${id}.${ts}.${raw}`)
        .digest('base64')}`;
    const event = (type: string) =>
      JSON.stringify({ type, created_at: new Date().toISOString(), data: { email_id: ref } });
    const raw = event('email.delivered');
    const now = Math.floor(Date.now() / 1000);
    const headers = (id: string, ts: number, sig: string) => ({
      'svix-id': id,
      'svix-timestamp': String(ts),
      'svix-signature': sig,
    });
    const path = `email/${inst()}`;
    const other = `whsec_${Buffer.from('other-key-other-key-other-key-12').toString('base64')}`;
    expect(
      (await webhook(path, raw, headers('msg_1', now, sign('msg_1', now, raw, other)))).statusCode,
    ).toBe(401);
    expect(
      (await webhook(path, raw, headers('msg_1', now - 3600, sign('msg_1', now - 3600, raw))))
        .statusCode,
    ).toBe(401);
    const good = await webhook(path, raw, headers('msg_1', now, sign('msg_1', now, raw)));
    expect([good.statusCode, good.json()]).toEqual([200, { received: 1, applied: 1 }]);
    const bounce = event('email.bounced');
    await webhook(path, bounce, headers('msg_2', now, sign('msg_2', now, bounce)));
    expect(await counts(title, 'email')).toEqual({ sent: 2, delivered: 1 });
  });
});
