'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import type { Provider } from './page';

const SECRET_LABEL: Record<string, string> = {
  api_key: 'API key',
  webhook_secret: 'Webhook signing secret',
  access_token: 'Access token',
  app_secret: 'App secret',
  verify_token: 'Webhook verify token',
};

/** One channel's provider, its settings and its credentials. Credentials are write-only. */
export function ProviderForm({ p }: { p: Provider }) {
  const router = useRouter();
  const [provider, setProvider] = useState(p.provider ?? p.options[0]?.name ?? '');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const opt = p.options.find((o) => o.name === provider);
  const cfg = p.config as Record<string, string | string[] | number | undefined>;
  const stored = (k: string) =>
    p.provider === provider && p.credentials.find((c) => c.keyName === k && c.set);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const f = new FormData(e.currentTarget);
    const config: Record<string, unknown> = {};
    if (provider === 'resend') config.from = String(f.get('from') ?? '').trim();
    if (provider === 'meta') config.phoneNumberId = String(f.get('phoneNumberId') ?? '').trim();
    if (provider === 'sandbox') {
      config.failTo = String(f.get('failTo') ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      config.failMode = String(f.get('failMode') ?? 'retryable');
      config.receipts = String(f.get('receipts') ?? 'auto');
    }
    const secrets: Record<string, string> = {};
    for (const k of opt?.secrets ?? []) {
      const v = String(f.get(`secret.${k}`) ?? '').trim();
      if (v) secrets[k] = v;
    }
    const res = await send('PUT', `/communications/providers/${p.channel}`, {
      provider,
      enabled: f.get('enabled') === 'on',
      config,
      secrets,
    });
    setBusy(false);
    if (res.ok) {
      setMsg({ ok: true, text: 'Saved.' });
      router.refresh();
    } else
      setMsg({
        ok: false,
        text: messageFor(res.data, {
          COMMS_SANDBOX_REFUSED: 'Test mode cannot be used on the live service.',
        }),
      });
  }

  return (
    <form onSubmit={onSubmit} className="form" key={`${p.channel}-${provider}`}>
      <label>
        Provider
        <select value={provider} onChange={(e) => setProvider(e.target.value)}>
          {p.options.map((o) => (
            <option key={o.name} value={o.name}>
              {o.name === 'sandbox'
                ? 'Test mode (sends nothing)'
                : o.name === 'resend'
                  ? 'Resend'
                  : o.name === 'meta'
                    ? 'Meta WhatsApp Cloud API'
                    : o.name}
            </option>
          ))}
        </select>
      </label>
      {provider === 'resend' && (
        <label>
          Send from
          <input
            name="from"
            defaultValue={String(cfg.from ?? '')}
            placeholder="Your Institute <noreply@yourdomain.pk>"
            required
          />
          <span className="hint">Must be an address on a domain verified in Resend.</span>
        </label>
      )}
      {provider === 'meta' && (
        <label>
          Phone number ID
          <input
            name="phoneNumberId"
            defaultValue={String(cfg.phoneNumberId ?? '')}
            inputMode="numeric"
            required
          />
          <span className="hint">
            From WhatsApp Manager, API setup. It is a long number, not your phone number.
          </span>
        </label>
      )}
      {provider === 'sandbox' && (
        <>
          <p className="notice">
            <strong>Test mode:</strong> messages are not sent anywhere. Use it to try the whole
            flow.
          </p>
          <label>
            Always fail for these addresses or numbers (comma separated)
            <input
              name="failTo"
              defaultValue={((cfg.failTo as string[] | undefined) ?? []).join(', ')}
            />
          </label>
          <label>
            A forced failure is
            <select name="failMode" defaultValue={String(cfg.failMode ?? 'retryable')}>
              <option value="retryable">Temporary (retried, then failed)</option>
              <option value="permanent">Permanent (failed at once)</option>
            </select>
          </label>
          <label>
            Delivery receipts
            <select name="receipts" defaultValue={String(cfg.receipts ?? 'auto')}>
              <option value="auto">Simulated straight away</option>
              <option value="none">Never arrive (messages stay "sent", then "unknown")</option>
            </select>
          </label>
        </>
      )}
      {(opt?.secrets ?? []).map((k) => {
        const s = stored(k);
        return (
          <label key={k}>
            {SECRET_LABEL[k] ?? k}
            {!opt?.required.includes(k) && <span className="hint"> (optional)</span>}
            <input
              name={`secret.${k}`}
              type="password"
              autoComplete="off"
              placeholder={s ? `Set, ending ${s.last4}. Type to replace.` : 'Not set'}
            />
          </label>
        );
      })}
      <label className="check">
        <input className="switch" type="checkbox" name="enabled" defaultChecked={p.enabled} />
        <span>Switched on</span>
      </label>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
