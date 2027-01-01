import { createHmac, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDailyAutomations } from '../src/modules/communications/application/automations.js';
import { sandboxOutbox } from '../src/modules/communications/application/channels/sandbox.js';
import {
  commsRuntime,
  setCommsRuntime,
} from '../src/modules/communications/application/runtime.js';
import { ALL_CAMPUSES } from '../src/platform/db/db.js';
import { runDueJobs } from '../src/platform/jobs/runner.js';
import { harness, uniq } from './harness.js';

// The communications hub on the REAL job queue and the REAL webhook route (platform/jobs, secrets,
// webhooks): what a send leaves in the queue, that two runners never double-send, and that a
// provider's delivery receipt is the only thing that makes a message "delivered".
type H = Awaited<ReturnType<typeof harness>>;
let h: H;
let classId: string;
const org = () => ({ tenantId: h.A.institutionId, campus: ALL_CAMPUSES });
const q = <T extends Record<string, unknown>>(query: ReturnType<typeof sql>) =>
  h.db.withTenant(org(), async (tx) => (await tx.execute<T>(query)).rows);
const jobs = (kind: string) =>
  q<{ status: string; run_at: string }>(
    sql`select status, run_at::text from jobs where kind = ${kind} order by created_at`,
  );

const setProvider = (channel: string, body: Record<string, unknown>) =>
  h.call('PUT', `/communications/providers/${channel}`, h.adminA, { enabled: true, ...body });
const campaign = (over: Record<string, unknown>) =>
  h.call('POST', '/communications/campaigns', h.adminA, {
    idempotencyKey: randomUUID(),
    action: 'send',
    kind: 'announcement',
    title: 'Hello {recipient_name}',
    body: 'A message from the office',
    audience: { roles: ['guardians'], classIds: [classId] },
    channels: [],
    ...over,
  });
const counts = async (id: string, channel: string) => {
  const r = (
    await h.ok<{ counts: { channel: string; status: string; n: number }[] }>(
      h.call('GET', `/communications/campaigns/${id}`, h.adminA),
    )
  ).counts;
  const out: Record<string, number> = {};
  for (const c of r) if (c.channel === channel) out[c.status] = (out[c.status] ?? 0) + c.n;
  return out;
};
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
    RATE_LIMIT_IP_PER_MINUTE: '1000000',
    RATE_LIMIT_TENANT_PER_MINUTE: '1000000',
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
}, 120_000);
afterAll(() => h.close());

describe('the job queue', () => {
  it('a send leaves one comms.dispatch job; two runners deliver every message exactly once', async () => {
    expect((await setProvider('email', { provider: 'sandbox', config: {} })).statusCode).toBe(204);
    const tag = `Q${uniq()}`;
    const res = await h.ok<{ id: string }>(
      campaign({ channels: ['email'], title: `${tag} notice`, body: `${tag} body` }),
      201,
    );
    const queued = (await jobs('comms.dispatch')).filter((j) => j.status === 'queued');
    expect(queued).toHaveLength(1); // created in the same transaction as the deliveries
    // Nothing is sent until a runner picks the job up.
    expect(await counts(res.id, 'email')).toEqual({ queued: 3 });
    expect(sandboxOutbox.filter((m) => m.text.includes(tag))).toHaveLength(0);
    await Promise.all([runDueJobs(h.db), runDueJobs(h.db)]);
    expect(await counts(res.id, 'email')).toEqual({ delivered: 3 }); // the sandbox simulates its receipt
    expect(sandboxOutbox.filter((m) => m.text.includes(tag))).toHaveLength(3);
    expect((await jobs('comms.dispatch')).every((j) => j.status === 'done')).toBe(true);
    // Running again finds nothing to do.
    await runDueJobs(h.db);
    expect(sandboxOutbox.filter((m) => m.text.includes(tag))).toHaveLength(3);
  });

  it('a scheduled campaign asks the queue to wake at its time, not before', async () => {
    const at = new Date(Date.now() + 3_600_000);
    await h.ok(
      campaign({ channels: ['email'], action: 'schedule', scheduledAt: at.toISOString() }),
      201,
    );
    const mine = (await jobs('comms.dispatch')).filter(
      (j) => j.status === 'queued' && Math.abs(new Date(j.run_at).getTime() - at.getTime()) < 2000,
    );
    expect(mine).toHaveLength(1);
  });

  it('the daily reminder job waits for 08:00 institute time, once, and then runs', async () => {
    const early = new Date('2031-03-10T02:00:00Z'); // 07:00 in Lahore
    const run = (now: Date) =>
      h.db.withTenant(org(), (tx) => runDailyAutomations(tx, h.A.institutionId, now));
    expect(await run(early)).toBe(0);
    expect(await run(early)).toBe(0); // asking twice does not queue twice
    const waiting = await q<{ run_at: string; n: number }>(
      sql`select run_at::text, count(*) over ()::int as n from jobs where kind = 'comms.automations' and idempotency_key = 'comms.automations:2031-03-10'`,
    );
    expect(waiting).toHaveLength(1);
    expect(new Date(waiting[0]?.run_at ?? '').toISOString()).toBe('2031-03-10T03:00:00.000Z');
    // At 08:00 it runs the rules (none are set here, so no campaign) and queues nothing more.
    expect(await run(new Date('2031-03-10T03:00:00Z'))).toBe(0);
    expect(
      await q(sql`select 1 from jobs where idempotency_key = 'comms.automations:2031-03-11'`),
    ).toHaveLength(0);
  });
});

describe('delivery receipts by webhook', () => {
  const inst = () => h.A.institutionId;
  const SECRET = 'app-secret-for-tests';
  let waCampaign: string;
  const refs: string[] = [];

  it('Meta: the handshake echoes the challenge only for the right verify token', async () => {
    const stub = stubFetch();
    setCommsRuntime({ ...commsRuntime(), fetch: stub.fetch });
    expect(
      (
        await setProvider('whatsapp', {
          provider: 'meta',
          config: { phoneNumberId: '123456789012' },
          secrets: {
            access_token: 'EAAG-access-token-123',
            app_secret: SECRET,
            verify_token: 'verify-me',
          },
        })
      ).statusCode,
    ).toBe(204);
    const url = (t: string) =>
      `/v1/webhooks/comms/whatsapp/${inst()}?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=777`;
    const good = await h.app.inject({ method: 'GET', url: url('verify-me') });
    expect([good.statusCode, good.body]).toEqual([200, '777']);
    expect((await h.app.inject({ method: 'GET', url: url('nope') })).statusCode).toBe(401);
    // another institute's address, or one that does not exist, looks the same
    const other = `/v1/webhooks/comms/whatsapp/${h.B.institutionId}?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=1`;
    expect((await h.app.inject({ method: 'GET', url: other })).statusCode).toBe(401);
  });

  it('Meta: sent stays sent; only a signed receipt makes it delivered, once', async () => {
    const stub = stubFetch();
    setCommsRuntime({ ...commsRuntime(), fetch: stub.fetch });
    const tpl = await h.ok<{ id: string }>(
      h.call('POST', '/communications/templates', h.adminA, {
        channel: 'whatsapp',
        name: `wa ${uniq()}`,
        providerTemplate: `news_${uniq()}`.replace(/[^a-z0-9_]/g, ''),
        body: 'Hello {recipient_name}, news from {institute_name}.',
        providerStatus: 'approved',
      }),
      201,
    );
    const res = await h.ok<{ id: string }>(
      campaign({ channels: ['whatsapp'], whatsappTemplateId: tpl.id }),
      201,
    );
    waCampaign = res.id;
    await runDueJobs(h.db);
    expect(stub.calls).toHaveLength(3);
    expect(stub.calls[0]?.url).toContain('/123456789012/messages');
    expect(await counts(res.id, 'whatsapp')).toEqual({ sent: 3 }); // accepted, not delivered
    refs.push(
      ...(
        await q<{ provider_ref: string }>(
          sql`select provider_ref from notification_deliveries where campaign_id = ${res.id} and channel = 'whatsapp' order by provider_ref`,
        )
      ).map((r) => r.provider_ref),
    );
    expect(refs).toHaveLength(3);
    const path = `whatsapp/${inst()}`;
    const raw = metaBody(refs[0] as string);
    const ok = await webhook(path, raw, { 'x-hub-signature-256': metaSig(raw, SECRET) });
    expect([ok.statusCode, ok.json()]).toEqual([200, { received: 1, applied: 1 }]);
    expect(await counts(res.id, 'whatsapp')).toEqual({ sent: 2, delivered: 1 });
    // The provider sends the same event again: answered, nothing changes.
    const again = await webhook(path, raw, { 'x-hub-signature-256': metaSig(raw, SECRET) });
    expect([again.statusCode, again.json()]).toEqual([200, { received: 1, applied: 0 }]);
    expect(await counts(res.id, 'whatsapp')).toEqual({ sent: 2, delivered: 1 });
  });

  it('Meta: a forged or unsigned receipt is refused and changes nothing', async () => {
    const path = `whatsapp/${inst()}`;
    const raw = metaBody(refs[1] as string);
    for (const headers of [
      {} as Record<string, string>,
      { 'x-hub-signature-256': metaSig(raw, 'wrong-secret') },
      { 'x-hub-signature-256': 'sha256=zz' },
      { 'x-hub-signature-256': metaSig(`${raw} `, SECRET) }, // signed for other bytes
    ]) {
      const r = await webhook(path, raw, headers);
      expect(r.statusCode).toBe(401);
      expect(r.json().code).toBe('WEBHOOK_SIGNATURE_INVALID');
    }
    // Signed with this institute's secret but sent to another institute's address
    const other = await webhook(`whatsapp/${h.B.institutionId}`, raw, {
      'x-hub-signature-256': metaSig(raw, SECRET),
    });
    expect(other.statusCode).toBe(401);
    expect(await counts(waCampaign, 'whatsapp')).toEqual({ sent: 2, delivered: 1 });
  });

  it('Meta: a receipt for a message we have not saved yet is not remembered, so its retry works', async () => {
    const path = `whatsapp/${inst()}`;
    const raw = metaBody('wamid.NOT-YET');
    const first = await webhook(path, raw, { 'x-hub-signature-256': metaSig(raw, SECRET) });
    expect(first.statusCode).toBe(404); // the provider tries again later
    expect(
      await q(sql`select 1 from provider_webhook_events where event_id like '%wamid.NOT-YET%'`),
    ).toHaveLength(0);
    // The failed status of a real one is applied and a failed message is never counted delivered.
    const failed = metaBody(refs[2] as string, 'failed');
    const r = await webhook(path, failed, { 'x-hub-signature-256': metaSig(failed, SECRET) });
    expect(r.statusCode).toBe(200);
    expect(await counts(waCampaign, 'whatsapp')).toEqual({ sent: 1, delivered: 1, failed: 1 });
  });

  it('Resend: a Svix-signed delivered event settles the email; a stale or forged one does not', async () => {
    const stub = stubFetch();
    setCommsRuntime({ ...commsRuntime(), fetch: stub.fetch });
    const whsec = `whsec_${Buffer.from('a-32-byte-signing-key-for-tests!').toString('base64')}`;
    expect(
      (
        await setProvider('email', {
          provider: 'resend',
          config: { from: 'Edura <noreply@example.test>' },
          secrets: { api_key: 're_test_key_123456', webhook_secret: whsec },
        })
      ).statusCode,
    ).toBe(204);
    const res = await h.ok<{ id: string }>(
      campaign({ channels: ['email'], title: 'Resend {recipient_name}' }),
      201,
    );
    await runDueJobs(h.db);
    expect(await counts(res.id, 'email')).toEqual({ sent: 3 });
    const ref = (
      await q<{ provider_ref: string }>(
        sql`select provider_ref from notification_deliveries where campaign_id = ${res.id} and channel = 'email' limit 1`,
      )
    )[0]?.provider_ref as string;
    const sign = (id: string, ts: number, raw: string, secret = whsec) =>
      `v1,${createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
        .update(`${id}.${ts}.${raw}`)
        .digest('base64')}`;
    const raw = JSON.stringify({
      type: 'email.delivered',
      created_at: new Date().toISOString(),
      data: { email_id: ref },
    });
    const now = Math.floor(Date.now() / 1000);
    const headers = (id: string, ts: number, sig: string) => ({
      'svix-id': id,
      'svix-timestamp': String(ts),
      'svix-signature': sig,
    });
    const path = `email/${inst()}`;
    expect(
      (
        await webhook(
          path,
          raw,
          headers(
            'msg_1',
            now,
            sign(
              'msg_1',
              now,
              raw,
              `whsec_${Buffer.from('other-key-other-key-other-key-12').toString('base64')}`,
            ),
          ),
        )
      ).statusCode,
    ).toBe(401);
    expect(
      (await webhook(path, raw, headers('msg_1', now - 3600, sign('msg_1', now - 3600, raw))))
        .statusCode,
    ).toBe(401); // replay window
    expect(await counts(res.id, 'email')).toEqual({ sent: 3 });
    const good = await webhook(path, raw, headers('msg_1', now, sign('msg_1', now, raw)));
    expect([good.statusCode, good.json()]).toEqual([200, { received: 1, applied: 1 }]);
    expect(await counts(res.id, 'email')).toEqual({ sent: 2, delivered: 1 });
    const bounce = JSON.stringify({
      type: 'email.bounced',
      created_at: new Date().toISOString(),
      data: { email_id: ref },
    });
    // a bounce arriving after delivery cannot undo it
    await webhook(path, bounce, headers('msg_2', now, sign('msg_2', now, bounce)));
    expect(await counts(res.id, 'email')).toEqual({ sent: 2, delivered: 1 });
  });
});
