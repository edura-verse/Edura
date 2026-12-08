import { createHmac } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertPublicUrl } from '../src/modules/integrations/application/ssrf.js';
import { sign, verify } from '../src/modules/integrations/application/webhook-sign.js';
import { WebhookWorker } from '../src/modules/integrations/application/webhook-worker.js';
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
  ])('refuses a host that resolves to %s', async (ip) => {
    await expect(
      assertPublicUrl('https://hooks.example.com/x', fakeLookup(['93.184.216.34', ip])),
    ).rejects.toThrow();
  });
  it('refuses IP literals in private ranges, a name that does not resolve, and allows a public host', async () => {
    await expect(assertPublicUrl('https://[::ffff:7f00:1]/', fakeLookup([]))).rejects.toThrow();
    await expect(assertPublicUrl('https://127.0.0.1/', fakeLookup([]))).rejects.toThrow();
    await expect(assertPublicUrl('https://nowhere.example/', fakeLookup([]))).rejects.toThrow();
    await expect(
      assertPublicUrl('https://hooks.example.com/x', fakeLookup(['93.184.216.34'])),
    ).resolves.toMatchObject({ address: '93.184.216.34' });
    await expect(
      assertPublicUrl('https://hooks.example.com:443/x', fakeLookup(['2606:4700::1'])),
    ).resolves.toMatchObject({ address: '2606:4700::1' });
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
    const seen: { url: string; body: string; sig: string; redirect?: string }[] = [];
    let fail = true;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen.push({
        url,
        body: String(init.body),
        sig: String((init.headers as Record<string, string>)['edura-signature']),
        redirect: init.redirect,
      });
      return new Response(null, { status: fail ? 500 : 200 });
    }) as typeof fetch;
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
    expect(last.redirect).toBe('manual');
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
  }, 90_000);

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
    await worker.runOnce((async () => new Response(null, { status: 503 })) as typeof fetch);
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
