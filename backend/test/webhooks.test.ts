import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertPublicUrl } from '../src/modules/integrations/application/ssrf.js';
import { sign, verify } from '../src/modules/integrations/application/webhook-sign.js';
import {
  pinnedLookup,
  type WebhookSender,
  WebhookWorker,
} from '../src/modules/integrations/application/webhook-worker.js';
import { harness } from './harness.js';

const fakeLookup = (addrs: string[]) =>
  (async () =>
    addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))) as never;

describe('signing', () => {
  it('signs t.body with HMAC-SHA256 and verifies within tolerance', () => {
    const header = sign('s3cret', '{"a":1}', 1_800_000_000);
    expect(header).toBe(
      `t=1800000000,v1=${createHmac('sha256', 's3cret').update('1800000000.{"a":1}').digest('hex')}`,
    );
    expect(verify('s3cret', '{"a":1}', header, 1_800_000_100)).toBe(true);
    expect(verify('s3cret', '{"a":2}', header, 1_800_000_100)).toBe(false);
    expect(verify('wrong', '{"a":1}', header, 1_800_000_100)).toBe(false);
    expect(verify('s3cret', '{"a":1}', header, 1_800_001_000)).toBe(false);
    expect(verify('s3cret', '{"a":1}', 'garbage', 1_800_000_100)).toBe(false);
  });
});

describe('SSRF guard', () => {
  it.each([
    'http://example.com/hook',
    'https://user:pw@example.com/',
    'https://example.com:8443/',
    'ftp://example.com',
    'not a url',
  ])('refuses %s', async (u) => {
    await expect(assertPublicUrl(u, fakeLookup(['93.184.216.34']))).rejects.toThrow();
  });
  it.each([
    ['127.0.0.1'],
    ['10.1.2.3'],
    ['172.16.0.9'],
    ['192.168.1.1'],
    ['169.254.169.254'],
    ['100.64.0.1'],
    ['0.0.0.0'],
    ['::1'],
    ['fe80::1'],
    ['fc00::1'],
    ['::ffff:127.0.0.1'],
    ['224.0.0.1'],
    ['::7f00:1'],
    ['::ffff:0:7f00:1'],
    ['fec0::1'],
  ])('refuses a host that resolves to %s', async (ip) => {
    await expect(
      assertPublicUrl('https://hooks.example.com/x', fakeLookup(['93.184.216.34', ip])),
    ).rejects.toThrow();
  });
  it('refuses IP literals in private ranges, a name that does not resolve, and allows a public host', async () => {
    await expect(assertPublicUrl('https://[::ffff:7f00:1]/', fakeLookup([]))).rejects.toThrow();
    for (const u of [
      'https://127.0.0.1/',
      'https://2130706433/',
      'https://0x7f.1/',
      'https://0x7f000001/',
      'https://017700000001/',
      'https://127.1/',
      'https://[::7f00:1]/',
    ])
      await expect(assertPublicUrl(u, fakeLookup([])), u).rejects.toThrow();
    await expect(assertPublicUrl('https://nowhere.example/', fakeLookup([]))).rejects.toThrow();
    await expect(
      assertPublicUrl('https://hooks.example.com/x', fakeLookup(['93.184.216.34'])),
    ).resolves.toMatchObject({ address: '93.184.216.34' });
    await expect(
      assertPublicUrl('https://hooks.example.com:443/x', fakeLookup(['2606:4700::1'])),
    ).resolves.toMatchObject({ address: '2606:4700::1' });
  });
});

describe('pinned lookup', () => {
  const run = (addrs: { address: string; family: 4 | 6 }[], opts: object) => {
    let out: unknown[] = [];
    pinnedLookup(addrs)('evil.example', opts, (...a: unknown[]) => {
      out = a;
    });
    return out;
  };
  it('answers only with the checked address, in both callback shapes', () => {
    const one = [{ address: '93.184.216.34', family: 4 as const }];
    expect(run(one, {})).toEqual([null, '93.184.216.34', 4]);
    expect(run(one, { all: true })).toEqual([null, [{ address: '93.184.216.34', family: 4 }]]);
  });
  it('offers every checked address (each with its own family), so a dead first record does not fail delivery', () => {
    const two = [
      { address: '2606:4700::1', family: 6 as const },
      { address: '93.184.216.34', family: 4 as const },
    ];
    expect(run(two, { all: true })).toEqual([null, two]);
    expect(run(two, {})).toEqual([null, '2606:4700::1', 6]);
  });
  it('the guard hands the sender every address it checked', async () => {
    const r = await assertPublicUrl(
      'https://hooks.example.com/x',
      fakeLookup(['2606:4700::1', '93.184.216.34']),
    );
    expect(r.addresses).toEqual([
      { address: '2606:4700::1', family: 6 },
      { address: '93.184.216.34', family: 4 },
    ]);
    expect(r).toMatchObject({ address: '2606:4700::1', family: 6 });
    expect((await assertPublicUrl('https://93.184.216.34/x')).addresses).toEqual([
      { address: '93.184.216.34', family: 4 },
    ]);
  });
});

describe('webhooks end to end', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  beforeAll(async () => {
    h = await harness();
  }, 120_000);
  afterAll(async () => {
    await h?.close();
  });

  type Delivery = { status: string; attempts: number; lastStatusCode: number; event: string };
  const deliveries = (id: string) =>
    h.ok<Delivery[]>(h.call('GET', `/integrations/webhooks/${id}/deliveries`, h.adminA));
  const makeDue = (id: string) =>
    h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(
        sql`update webhook_deliveries set next_attempt_at = now() where endpoint_id = ${id}`,
      ),
    );

  it('queues student.created in the same transaction, signs and sends it, retries on failure', async () => {
    // An IP-literal public address, so the test does not depend on DNS.
    const { id, secret } = await h.ok<{ id: string; secret: string }>(
      h.call('POST', '/integrations/webhooks', h.adminA, {
        url: 'https://93.184.216.34/hook',
        events: ['student.created'],
      }),
      201,
    );
    expect(secret).toMatch(/^whsec_/);
    const listed = await h.ok(h.call('GET', '/integrations/webhooks', h.adminA));
    expect(JSON.stringify(listed)).not.toContain(secret);
    await h.student(h.adminA);
    // School B's change never reaches school A's webhook.
    await h.student(h.adminB);
    const worker = h.app.get(WebhookWorker);
    const seen: { url: string; address: string; body: string; sig: string }[] = [];
    let fail = true;
    const fetchImpl: WebhookSender = async (r) => {
      seen.push({
        url: r.url,
        address: r.address,
        body: r.body,
        sig: String(r.headers['edura-signature']),
      });
      return fail ? 500 : 200;
    };
    expect(await worker.runOnce(fetchImpl)).toBeGreaterThanOrEqual(1);
    let d = await deliveries(id);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ status: 'pending', attempts: 1, lastStatusCode: 500 });
    // not due yet: nothing sent
    expect(await worker.runOnce(fetchImpl)).toBe(0);
    // make it due, succeed
    await makeDue(id);
    fail = false;
    expect(await worker.runOnce(fetchImpl)).toBe(1);
    d = await deliveries(id);
    expect(d[0]?.status).toBe('sent');
    const last = seen.at(-1);
    if (!last) throw new Error('nothing sent');
    expect(last.url).toBe('https://93.184.216.34/hook');
    expect(last.address).toBe('93.184.216.34'); // the address the guard checked
    const t = Number(/t=(\d+)/.exec(last.sig)?.[1]);
    expect(verify(secret, last.body, last.sig, t)).toBe(true);
    const body = JSON.parse(last.body);
    expect(body).toMatchObject({ event: 'student.created' });
    expect(last.body).not.toMatch(/phone|address|password/i);

    // a test event, then a failing streak that ends with "failed" after six attempts
    await h.ok(h.call('POST', `/integrations/webhooks/${id}/test`, h.adminA), 202);
    fail = true;
    for (let i = 0; i < 6; i++) {
      await makeDue(id);
      await worker.runOnce(fetchImpl);
    }
    d = await deliveries(id);
    expect(d[0]).toMatchObject({ event: 'ping', status: 'failed', attempts: 6 });
    // the audit log keeps the origin only, never the path
    const audits = (
      await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ meta: { origin: string } }>(
          sql`select meta from audit_log where action = 'integrations.webhook_saved' and entity_id = ${id}`,
        ),
      )
    ).rows;
    expect(audits.map((a) => a.meta.origin)).toEqual(['https://93.184.216.34']);
    // a change must name something to change
    expect((await h.call('PATCH', `/integrations/webhooks/${id}`, h.adminA, {})).statusCode).toBe(
      400,
    );
  }, 90_000);

  it('refuses a private address at send time without calling the sender', async () => {
    const { id } = await h.ok<{ id: string }>(
      h.call('POST', '/integrations/webhooks', h.adminA, {
        url: 'https://93.184.216.36/hook',
        events: ['student.archived'],
      }),
      201,
    );
    await h.ok(h.call('POST', `/integrations/webhooks/${id}/test`, h.adminA), 202);
    // The address changes behind the guard's back (as a DNS answer could).
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(sql`update webhook_endpoints set url = 'https://127.0.0.1/x' where id = ${id}`),
    );
    let calls = 0;
    await h.app.get(WebhookWorker).runOnce(async () => {
      calls++;
      return 200;
    });
    expect(calls).toBe(0);
    const [d] = await deliveries(id);
    expect(d).toMatchObject({
      status: 'pending',
      attempts: 1,
      lastError: 'The webhook address is not allowed',
    });
  }, 60_000);

  it('a stale result never overwrites a newer one', async () => {
    const { id } = await h.ok<{ id: string }>(
      h.call('POST', '/integrations/webhooks', h.adminA, {
        url: 'https://93.184.216.37/hook',
        events: ['student.archived'],
      }),
      201,
    );
    await h.ok(h.call('POST', `/integrations/webhooks/${id}/test`, h.adminA), 202);
    // While this worker waits on the receiver, another one (whose lease outlived it) records the
    // attempt as sent; this worker's late failure must then change nothing.
    await h.app.get(WebhookWorker).runOnce(async () => {
      await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute(
          sql`update webhook_deliveries set status = 'sent', attempts = attempts + 1, last_status_code = 200 where endpoint_id = ${id}`,
        ),
      );
      return 500;
    });
    const [d] = await deliveries(id);
    expect(d).toMatchObject({ status: 'sent', attempts: 1, lastStatusCode: 200 });
    const hooks = await h.ok<{ id: string; failuresInRow: number }[]>(
      h.call('GET', '/integrations/webhooks', h.adminA),
    );
    expect(hooks.find((x) => x.id === id)?.failuresInRow).toBe(0);
  }, 60_000);

  it('pauses a webhook after 20 failures in a row and tells its creator', async () => {
    const { id } = await h.ok<{ id: string }>(
      h.call('POST', '/integrations/webhooks', h.adminA, {
        url: 'https://93.184.216.35/hook',
        events: ['student.updated'],
      }),
      201,
    );
    await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
      tx.execute(sql`update webhook_endpoints set failures_in_row = 19 where id = ${id}`),
    );
    await h.ok(h.call('POST', `/integrations/webhooks/${id}/test`, h.adminA), 202);
    const worker = h.app.get(WebhookWorker);
    await worker.runOnce(async () => 503);
    const hooks = await h.ok<{ id: string; active: boolean }[]>(
      h.call('GET', '/integrations/webhooks', h.adminA),
    );
    expect(hooks.find((x) => x.id === id)?.active).toBe(false);
    const [n] = (
      await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ n: number }>(
          sql`select count(*)::int as n from notifications where kind = 'webhook_paused' and recipient_user_id = ${h.A.ownerUserId}`,
        ),
      )
    ).rows;
    expect(n?.n).toBe(1);
    const [note] = (
      await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
        tx.execute<{ body: string }>(
          sql`select body from notifications where kind = 'webhook_paused' and recipient_user_id = ${h.A.ownerUserId}`,
        ),
      )
    ).rows;
    expect(note?.body).toContain('https://93.184.216.35');
    expect(note?.body).not.toContain('/hook');
    // a paused webhook cannot be sent a test
    const t = await h.call('POST', `/integrations/webhooks/${id}/test`, h.adminA);
    expect(t.json().code).toBe('RESOURCE_CONFLICT');
  }, 60_000);

  it('queues fee_voucher.created with the voucher ids from a structure and from the form, and student.updated only for a real change', async () => {
    const { id } = await h.ok<{ id: string }>(
      h.call('POST', '/integrations/webhooks', h.adminA, {
        url: 'https://93.184.216.60/hook',
        events: ['fee_voucher.created', 'student.updated'],
      }),
      201,
    );
    const queued = async () =>
      (
        await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
          tx.execute<{ event: string; data: Record<string, unknown> }>(
            sql`select event, payload->'data' as data from webhook_deliveries where endpoint_id = ${id} order by id`,
          ),
        )
      ).rows;
    const voucherIds = async (where: ReturnType<typeof sql>) =>
      (
        await h.db.withPlatform({ actor: 't', action: 't', reason: 't' }, (tx) =>
          tx.execute<{ id: string }>(sql`select id from fee_vouchers where ${where}`),
        )
      ).rows.map((r) => r.id);
    const k = await h.student(h.adminA);

    // Generated from a fee structure: one delivery, naming the vouchers made.
    const s = await h.ok<{ id: string }>(
      h.call('POST', '/finance/structures', h.adminA, {
        name: 'Lab',
        kind: 'other',
        amountMinor: 50000,
        studentUserId: k.userId,
      }),
      201,
    );
    const gen = () =>
      h.ok<{ created: number }>(
        h.call('POST', `/finance/structures/${s.id}/generate`, h.adminA, {
          period: '2026-12',
          dueOn: '2026-12-31',
        }),
        200,
      );
    expect((await gen()).created).toBe(1);
    const made = await voucherIds(sql`structure_id = ${s.id}`);
    expect(await queued()).toEqual([
      {
        event: 'fee_voucher.created',
        data: { voucherIds: made, studentIds: [k.userId], count: 1 },
      },
    ]);
    // Running it again creates nothing, so nothing more is sent.
    expect((await gen()).created).toBe(0);
    expect(await queued()).toHaveLength(1);

    // The Create vouchers form names its vouchers too.
    await h.ok(
      h.call('POST', '/fees/vouchers', h.adminA, {
        title: 'Trip',
        amountPkr: 500,
        dueOn: '2026-12-31',
        studentUserIds: [k.userId],
      }),
      201,
    );
    const trip = await voucherIds(sql`title = 'Trip' and student_user_id = ${k.userId}`);
    expect((await queued()).at(-1)).toEqual({
      event: 'fee_voucher.created',
      data: { voucherIds: trip, studentIds: [k.userId], count: 1 },
    });

    // student.updated: a real change is sent, saving the same values again is not.
    const url = `/people/students/${k.userId}/profile`;
    await h.ok(h.call('PATCH', url, h.adminA, { admissionNo: 'WH-1' }), 204);
    const updates = async () => (await queued()).filter((d) => d.event === 'student.updated');
    expect(await updates()).toHaveLength(1);
    await h.ok(h.call('PATCH', url, h.adminA, { admissionNo: 'WH-1' }), 204);
    expect(await updates()).toHaveLength(1);

    await h.ok(h.call('DELETE', `/integrations/webhooks/${id}`, h.adminA), 204);
  }, 60_000);

  it('refuses a private webhook address and more than five webhooks', async () => {
    const r = await h.call('POST', '/integrations/webhooks', h.adminA, {
      url: 'https://127.0.0.1/x',
      events: ['student.created'],
    });
    expect(r.json().code).toBe('WEBHOOK_URL_NOT_ALLOWED');
    const owned = (await h.ok<unknown[]>(h.call('GET', '/integrations/webhooks', h.adminA))).length;
    for (let i = owned; i < 5; i++)
      await h.ok(
        h.call('POST', '/integrations/webhooks', h.adminA, {
          url: `https://93.184.216.${40 + i}/x`,
          events: ['payment.recorded'],
        }),
        201,
      );
    const over = await h.call('POST', '/integrations/webhooks', h.adminA, {
      url: 'https://93.184.216.99/x',
      events: ['payment.recorded'],
    });
    expect(over.json().code).toBe('INTEGRATION_LIMIT');
  }, 30_000);
});
