import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseMeta, parseResend, verifyMeta, verifySvix } from './receipts.js';

describe('Meta webhook', () => {
  const secret = 'app-secret';
  const body = JSON.stringify({ hello: 'world' });
  const sig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
  it('accepts the right signature and rejects a wrong secret, a tampered body and a missing header', () => {
    expect(verifyMeta(body, sig, secret)).toBe(true);
    expect(verifyMeta(body, sig, 'other')).toBe(false);
    expect(verifyMeta(`${body} `, sig, secret)).toBe(false);
    expect(verifyMeta(body, undefined, secret)).toBe(false);
    expect(verifyMeta(body, 'sha256=zz', secret)).toBe(false);
    expect(verifyMeta(body, sig.replace('sha256=', ''), secret)).toBe(false);
  });
  const now = new Date('2026-12-14T10:00:00Z');
  const ts = (d: string) => String(Math.floor(new Date(d).getTime() / 1000));
  const payload = (statuses: unknown[]) => ({ entry: [{ changes: [{ value: { statuses } }] }] });
  it('delivered and read are receipts; sent is ours; failed carries the reason', () => {
    const r = parseMeta(
      payload([
        { id: 'w1', status: 'sent', timestamp: ts('2026-12-14T09:59:00Z') },
        { id: 'w1', status: 'delivered', timestamp: ts('2026-12-14T09:59:30Z') },
        { id: 'w2', status: 'read', timestamp: ts('2026-12-14T09:59:30Z') },
        {
          id: 'w3',
          status: 'failed',
          timestamp: ts('2026-12-14T09:59:30Z'),
          errors: [{ code: 131026, title: 'Message undeliverable' }],
        },
      ]),
      now,
    );
    expect(r.map((x) => [x.ref, x.status, x.eventId])).toEqual([
      ['w1', 'delivered', 'w1:delivered'],
      ['w2', 'delivered', 'w2:read'],
      ['w3', 'failed', 'w3:failed'],
    ]);
    expect(r[2]?.error).toBe('WhatsApp: Message undeliverable (code 131026)');
  });
  it('refuses events older than the 7-day replay window and junk', () => {
    expect(
      parseMeta(
        payload([{ id: 'w', status: 'delivered', timestamp: ts('2026-12-01T00:00:00Z') }]),
        now,
      ),
    ).toEqual([]);
    expect(parseMeta(payload([{ id: 'w', status: 'delivered', timestamp: 'abc' }]), now)).toEqual(
      [],
    );
    expect(parseMeta(null, now)).toEqual([]);
    expect(parseMeta({ entry: [{}] }, now)).toEqual([]);
  });
});

describe('Resend (Svix) webhook', () => {
  const key = Buffer.from('a-test-signing-key-32-bytes-long!!');
  const secret = `whsec_${key.toString('base64')}`;
  const body = JSON.stringify({
    type: 'email.delivered',
    created_at: '2026-12-14T10:00:00Z',
    data: { email_id: 'em_9' },
  });
  const now = new Date('2026-12-14T10:00:30Z');
  const t = String(Math.floor(now.getTime() / 1000));
  const sign = (id: string, ts: string) =>
    `v1,${createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64')}`;
  it('verifies id.timestamp.body, accepts a list of signatures, rejects tampering and replays', () => {
    const h = { id: 'msg_1', timestamp: t, signature: sign('msg_1', t) };
    expect(verifySvix(body, h, secret, now)).toBe(true);
    expect(verifySvix(body, { ...h, signature: `v1,AAAA ${h.signature}` }, secret, now)).toBe(true);
    expect(verifySvix(`${body}x`, h, secret, now)).toBe(false);
    expect(verifySvix(body, { ...h, id: 'msg_2' }, secret, now)).toBe(false);
    expect(verifySvix(body, h, 'whsec_AAAA', now)).toBe(false);
    const old = String(Math.floor(now.getTime() / 1000) - 3600);
    expect(
      verifySvix(body, { id: 'msg_1', timestamp: old, signature: sign('msg_1', old) }, secret, now),
    ).toBe(false);
    expect(verifySvix(body, { id: 'msg_1', timestamp: t }, secret, now)).toBe(false);
  });
  it('maps delivered and bounced; ignores the rest', () => {
    expect(parseResend(JSON.parse(body), 'e1', now)).toEqual([
      { ref: 'em_9', status: 'delivered', at: new Date('2026-12-14T10:00:00Z'), eventId: 'e1' },
    ]);
    const bounced = parseResend(
      { type: 'email.bounced', data: { email_id: 'em_9', bounce: { message: 'mailbox full' } } },
      'e2',
      now,
    );
    expect(bounced[0]).toMatchObject({ status: 'failed', error: 'Email: mailbox full' });
    expect(parseResend({ type: 'email.sent', data: { email_id: 'em_9' } }, 'e3', now)).toEqual([]);
    expect(parseResend({}, 'e4', now)).toEqual([]);
  });
});
