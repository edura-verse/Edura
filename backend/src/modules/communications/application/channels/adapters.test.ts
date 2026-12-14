import { describe, expect, it } from 'vitest';
import { ProviderError } from '../../domain/delivery.js';
import { resendAdapter } from './resend.js';
import { sandboxAdapter, sandboxOutbox } from './sandbox.js';
import type { FetchLike } from './types.js';
import { whatsappAdapter } from './whatsapp.js';

type Call = { url: string; init: Parameters<FetchLike>[1] };
const stub =
  (status: number, body: unknown, calls: Call[] = []): FetchLike =>
  async (url, init) => {
    calls.push({ url, init });
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
  };
const msg = { to: '923001234567', text: 'hello', idempotencyKey: 'k1' };

describe('WhatsApp (Meta Cloud API) adapter', () => {
  const cfg = { phoneNumberId: '1234567890' };
  const template = { name: 'fee_due', language: 'en', params: ['Ali', 'PKR 5,000'] };

  it('posts an approved template with ordered body parameters and returns the wamid', async () => {
    const calls: Call[] = [];
    const a = whatsappAdapter('TOKEN', cfg, stub(200, { messages: [{ id: 'wamid.ABC' }] }, calls));
    expect(await a.send({ ...msg, template })).toEqual({ providerRef: 'wamid.ABC' });
    expect(calls[0]?.url).toBe('https://graph.facebook.com/v21.0/1234567890/messages');
    expect(calls[0]?.init.headers.authorization).toBe('Bearer TOKEN');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '923001234567',
      type: 'template',
      template: {
        name: 'fee_due',
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Ali' },
              { type: 'text', text: 'PKR 5,000' },
            ],
          },
        ],
      },
    });
  });
  it('refuses free text: only approved templates are sent', async () => {
    const a = whatsappAdapter('T', cfg, stub(200, {}));
    await expect(a.send(msg)).rejects.toMatchObject({ retryable: false, code: 'no_template' });
  });
  it('rate limit (429, code 130429) and server errors are retryable', async () => {
    for (const [status, code] of [
      [429, 130429],
      [500, undefined],
      [400, 131016],
      [400, 80007],
    ] as const) {
      const a = whatsappAdapter('T', cfg, stub(status, { error: { code, message: 'x' } }));
      await expect(a.send({ ...msg, template }), `${status}/${code}`).rejects.toMatchObject({
        retryable: true,
      });
    }
  });
  it('bad number, template problems, expired token and blocked recipients are permanent', async () => {
    for (const code of [131026, 131030, 132001, 190, 100, 131047]) {
      const a = whatsappAdapter('T', cfg, stub(400, { error: { code, message: 'x' } }));
      await expect(a.send({ ...msg, template }), String(code)).rejects.toMatchObject({
        retryable: false,
        code: `meta_${code}`,
      });
    }
  });
  it('a network failure is retryable', async () => {
    const a = whatsappAdapter('T', cfg, async () => {
      throw new Error('ECONNRESET');
    });
    await expect(a.send({ ...msg, template })).rejects.toBeInstanceOf(ProviderError);
    await expect(a.send({ ...msg, template })).rejects.toMatchObject({
      retryable: true,
      code: 'network',
    });
  });
  it('is not idempotent (Meta takes no key), so a crash must not trigger a blind resend', () => {
    expect(whatsappAdapter('T', cfg).idempotent).toBe(false);
  });
});

describe('Resend email adapter', () => {
  const cfg = { from: 'Hope <noreply@hope.example>' };
  it('sends with the idempotency key header and returns the id', async () => {
    const calls: Call[] = [];
    const a = resendAdapter('re_KEY', cfg, stub(200, { id: 'em_1' }, calls));
    expect(
      await a.send({ to: 'a@b.test', subject: 'S', text: 'T', idempotencyKey: 'abc123' }),
    ).toEqual({ providerRef: 'em_1' });
    expect(calls[0]?.url).toBe('https://api.resend.com/emails');
    expect(calls[0]?.init.headers['idempotency-key']).toBe('abc123');
    expect(calls[0]?.init.headers.authorization).toBe('Bearer re_KEY');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      from: cfg.from,
      to: ['a@b.test'],
      subject: 'S',
      text: 'T',
    });
    expect(a.idempotent).toBe(true);
  });
  it('429, 5xx and concurrent_idempotent_requests retry; an unverified domain does not', async () => {
    const send = (status: number, name?: string) =>
      resendAdapter('k', cfg, stub(status, { name, message: 'm' })).send({
        to: 'a@b.test',
        subject: 's',
        text: 't',
        idempotencyKey: 'k',
      });
    await expect(send(429, 'rate_limit_exceeded')).rejects.toMatchObject({ retryable: true });
    await expect(send(503)).rejects.toMatchObject({ retryable: true });
    await expect(send(409, 'concurrent_idempotent_requests')).rejects.toMatchObject({
      retryable: true,
    });
    await expect(send(403, 'validation_error')).rejects.toMatchObject({ retryable: false });
    await expect(send(422, 'validation_error')).rejects.toMatchObject({ retryable: false });
  });
  it('config needs a from address', () => {
    expect(() => resendAdapter('k', {})).toThrow();
  });
});

describe('sandbox adapter', () => {
  it('fails exactly the addresses it is told to, retryable by default', async () => {
    const a = sandboxAdapter('sms', { failTo: ['923000000001'] });
    await expect(a.send({ ...msg, to: '923000000001' })).rejects.toMatchObject({ retryable: true });
    const ok = await a.send({ ...msg, to: '923000000002' });
    expect(ok.providerRef).toMatch(/^sbx_/);
    expect(ok.receipt).toBe('delivered');
    expect(sandboxOutbox.some((m) => m.ref === ok.providerRef)).toBe(true);
  });
  it('receipts can be switched off so a message stays "sent"', async () => {
    const r = await sandboxAdapter('email', { receipts: 'none' }).send({ ...msg, to: 'a@b.test' });
    expect(r.receipt).toBeUndefined();
  });
  it('permanent failures are not retryable', async () => {
    const a = sandboxAdapter('sms', { failTo: ['x'], failMode: 'permanent' });
    await expect(a.send({ ...msg, to: 'x' })).rejects.toMatchObject({ retryable: false });
  });
});
