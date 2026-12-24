'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../../lib/client';

/** What GET /settings/domain answers (backend custom-domain.service.ts, DomainView). */
export interface DomainView {
  /** False until Edura's own domain is connected: there is nothing to point a record at. */
  enabled: boolean;
  /** The first word of Edura's domain ("edura"): the own address is <label>.<your domain>. */
  label: string;
  domain: string | null;
  state: 'none' | 'pending' | 'connected';
  address: string | null;
  verifiedAt: string | null;
  records: { type: 'TXT' | 'CNAME'; name: string; value: string }[];
}

interface Check {
  verified: boolean;
  reason: 'ok' | 'txt_missing' | 'dns_error';
  routing: boolean | null;
}

const OWN = {
  DOMAIN_TAKEN: 'Another organization has already connected that domain.',
  CUSTOM_DOMAIN_UNAVAILABLE: 'Own domains are not switched on for Edura yet.',
  VALIDATION_FAILED: 'Type a domain such as zenithofficial.com, without anything after it.',
};

interface Props {
  initial: DomainView;
  manage: boolean;
  /** The Edura-made address (https://<code>.<domain>), kept working beside the own one. */
  edura: string | null;
}

/**
 * Figma T35: "Your own domain" on the Branding tab. An organization that owns a domain (say
 * zenithofficial.com) can also be reached at edura.zenithofficial.com. It types the domain, adds the
 * two DNS records shown (one proves the domain is theirs, one points the address at Edura), and
 * checks. Edura only switches the address on once it finds the proof record.
 */
export function DomainPanel({ initial, manage, edura }: Props) {
  const router = useRouter();
  const [view, setView] = useState(initial);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState<'connect' | 'check' | 'remove' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const own = view.domain ? `${view.label}.${view.domain}` : null;
  const eduraHost = edura?.replace(/^https?:\/\//, '') ?? null;
  const cname = view.records.find((r) => r.type === 'CNAME');

  async function copy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
    } catch {
      setCopied(null);
    }
  }

  async function connect(e: FormEvent) {
    e.preventDefault();
    setBusy('connect');
    setError(null);
    setCheck(null);
    const r = await send('PUT', '/settings/domain', { domain: typed.trim() });
    setBusy(null);
    if (!r.ok)
      return setError(fieldProblems(r.data, { domain: 'Domain' }) ?? messageFor(r.data, OWN));
    setView(r.data as unknown as DomainView);
    setTyped('');
  }

  async function verify() {
    setBusy('check');
    setError(null);
    const r = await send('POST', '/settings/domain/verify');
    setBusy(null);
    if (!r.ok) return setError(messageFor(r.data, OWN));
    const { status, check: c } = r.data as unknown as { status: DomainView; check: Check };
    setView(status);
    setCheck(c);
    // The address now opens this organization's sign-in page: draw the page again.
    if (c.verified) router.refresh();
  }

  async function remove() {
    const sure =
      view.state === 'connected'
        ? `Remove ${own}? People who sign in there will need your Edura address instead.`
        : `Remove ${own}? The two records you added can be deleted at your domain provider.`;
    if (!window.confirm(sure)) return;
    setBusy('remove');
    setError(null);
    const r = await send('DELETE', '/settings/domain');
    setBusy(null);
    if (!r.ok) return setError(messageFor(r.data, OWN));
    setView(r.data as unknown as DomainView);
    setCheck(null);
    router.refresh();
  }

  return (
    <section className="brand-tab dom" aria-labelledby="dom-h">
      <header className="set-head">
        <h2 id="dom-h">
          {view.enabled && view.state !== 'none' ? 'Your own domain' : 'Use your own domain'}
        </h2>
        <p>
          {view.state === 'pending' && view.enabled
            ? 'Added. Waiting for the domain provider’s records.'
            : view.state === 'connected' && view.enabled
              ? `Connected: ${own} now opens your sign-in page.`
              : `Have a domain, such as zenithofficial.com? Your students, parents and staff can then also sign in at ${view.label}.zenithofficial.com. You add two records at the company that sells you the domain, and Edura checks them.`}
        </p>
      </header>

      {!view.enabled && (
        <p className="notice">
          Own domains are not switched on for this Edura yet. Until they are, everyone signs in at
          the address above.
        </p>
      )}

      {view.enabled && view.state === 'none' && (
        <form className="dom-form" onSubmit={connect}>
          {manage ? (
            <>
              <label className="brand-field">
                Your domain
                <input
                  name="domain"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder="zenithofficial.com"
                  inputMode="url"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  minLength={3}
                  maxLength={300}
                />
              </label>
              <button type="submit" className="btn" disabled={busy !== null || !typed.trim()}>
                {busy === 'connect' ? 'Connecting…' : 'Connect domain'}
              </button>
            </>
          ) : (
            <p className="notice">No own domain is connected.</p>
          )}
        </form>
      )}

      {view.enabled && view.state !== 'none' && own && (
        <div className="dom-card">
          <div className="dom-title">
            <strong>{own}</strong>
            {view.state === 'connected' ? (
              <span className="pill">Connected</span>
            ) : (
              <span className="pill warn">Waiting for DNS</span>
            )}
            {view.state === 'connected' && (
              <button type="button" className="link-button" onClick={() => copy('addr', own)}>
                {copied === 'addr' ? 'Copied' : 'Copy'}
              </button>
            )}
          </div>

          {view.state === 'pending' && (
            <>
              <p>
                Add these two records at the company that manages {view.domain}. The first proves
                the domain is yours; the second points the address at Edura. Changes can take a few
                minutes, sometimes a day.
              </p>
              <table className="dom-records">
                <thead>
                  <tr>
                    <th scope="col">Type</th>
                    <th scope="col">Name</th>
                    <th scope="col">Value</th>
                    <th scope="col">
                      <span className="sr-only">Copy</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {view.records.map((rec) => (
                    <tr key={rec.type}>
                      <td>{rec.type}</td>
                      <td>
                        <code>{rec.name}</code>
                      </td>
                      <td>
                        <code>{rec.value}</code>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="link-button"
                          aria-label={`Copy the ${rec.type} value`}
                          onClick={() => copy(rec.type, rec.value)}
                        >
                          {copied === rec.type ? 'Copied' : 'Copy'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {manage && (
                <div className="dom-actions">
                  <button type="button" className="btn" disabled={busy !== null} onClick={verify}>
                    {busy === 'check' ? 'Checking…' : 'Check now'}
                  </button>
                  <button
                    type="button"
                    className="link-button danger-text"
                    disabled={busy !== null}
                    onClick={remove}
                  >
                    Remove domain
                  </button>
                  <p className="hand-note" role="status">
                    {check?.reason === 'dns_error'
                      ? 'could not look the record up just now — try again in a minute'
                      : 'not there yet? it can take a while — check again later'}
                  </p>
                </div>
              )}
            </>
          )}

          {view.state === 'connected' && (
            <>
              <p role="status">
                Your students, parents and staff can sign in here, with your name, logo and colour.
                {eduraHost && ` Your Edura address, ${eduraHost}, keeps working too.`}
              </p>
              {check?.verified && check.routing === false && (
                <p className="notice warn">
                  The domain is yours, but {own} does not point at Edura yet. At your domain
                  provider, add a CNAME record named {own}
                  {cname ? ` with the value ${cname.value}` : ''}.
                </p>
              )}
              {manage && (
                <div className="dom-actions">
                  <button
                    type="button"
                    className="link-button danger-text"
                    disabled={busy !== null}
                    onClick={remove}
                  >
                    Remove domain
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="alert error">
          {error}
        </p>
      )}
    </section>
  );
}
