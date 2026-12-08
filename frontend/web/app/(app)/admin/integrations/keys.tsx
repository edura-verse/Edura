'use client';

import { type FormEvent, useEffect, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { Pill, Table } from '../../ui';

export interface ApiKey {
  id: string;
  label: string;
  prefix: string;
  /** Who made it. The key stops working if they leave or lose the right to manage integrations. */
  createdBy: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export const OWN_ERRORS = {
  INTEGRATION_LIMIT:
    'You already have the most allowed: 10 active API keys and 5 webhooks. Revoke or delete one first.',
  AUTHZ_PERMISSION_DENIED:
    'Only someone who manages integrations for the whole organization (the Owner or an Institute Administrator) can do this.',
  RESOURCE_CONFLICT: 'This webhook is paused. Resume it first, then send a test.',
  WEBHOOK_URL_NOT_ALLOWED:
    'That address is not allowed. Use an https:// address on the public internet (no port, no private or local address).',
};

export const when = (s: string | null) =>
  s
    ? new Date(s).toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Karachi',
      })
    : 'Never';

const ENDPOINTS = [
  ['students', 'Students (class, campus, status)'],
  ['staff', 'Staff (designation, department, campuses)'],
  ['classes', 'Classes'],
  ['attendance?date=2026-12-01', 'Class attendance for one day (date required)'],
  [
    'fee-vouchers?status=open',
    'Fee vouchers (status open, paid or all; from and to on the due date)',
  ],
  ['payments?from=2026-12-01', 'Payments (from and to on the paid date)'],
] as const;

/** Copies a value; when the clipboard is unavailable the value stays visible and selectable. */
export function OnceSecret({
  title,
  what,
  value,
  onDone,
}: {
  title: string;
  what: string;
  value: string;
  onDone: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <section className="card card-body">
      <h2>{title}</h2>
      <p>Copy this {what} now. Edura will not show it again.</p>
      <div className="inline-form">
        <input
          readOnly
          value={value}
          aria-label={title}
          onFocus={(e) => e.currentTarget.select()}
        />
        <button
          className="btn secondary"
          type="button"
          onClick={() =>
            navigator.clipboard.writeText(value).then(
              () => setCopied(true),
              () => undefined,
            )
          }
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <button className="btn secondary" type="button" onClick={onDone}>
        I have copied it
      </button>
    </section>
  );
}

export function Keys({ initial }: { initial: ApiKey[] }) {
  const [list, setList] = useState(initial);
  const [label, setLabel] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [site, setSite] = useState('');
  useEffect(() => setSite(window.location.origin), []);
  const active = list.filter((k) => !k.revokedAt).length;

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await send('POST', '/integrations/keys', { label });
    setBusy(false);
    if (!r.ok) return setError(messageFor(r.data.code, OWN_ERRORS));
    const key = String(r.data.key);
    setMade(key);
    setList((l) => [
      {
        id: String(r.data.id),
        label,
        prefix: key.slice(0, 12),
        createdBy: 'You',
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
        revokedAt: null,
      },
      ...l,
    ]);
    setLabel('');
  }

  async function revoke(k: ApiKey) {
    if (!window.confirm(`Revoke "${k.label}"? Anything using this key stops working at once.`))
      return;
    setError(null);
    const r = await send('POST', `/integrations/keys/${k.id}/revoke`);
    if (!r.ok) return setError(messageFor(r.data.code, OWN_ERRORS));
    setList((l) =>
      l.map((x) => (x.id === k.id ? { ...x, revokedAt: new Date().toISOString() } : x)),
    );
  }

  return (
    <>
      <section className="card card-body">
        <h2>API keys</h2>
        <p className="hint">
          A key reads your organization's data (every campus) and cannot change anything. Keep it on
          a server, never in a web page or an app. A key stops working if the person who created it
          leaves or can no longer manage integrations.
        </p>
        <form className="inline-form form" onSubmit={create}>
          <label>
            Name of this key
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={100}
              required
              placeholder="Accounts system"
            />
          </label>
          <button className="btn" type="submit" disabled={busy || active >= 10}>
            {busy ? 'Creating…' : 'Create key'}
          </button>
        </form>
        {active >= 10 && (
          <p className="hint">You have 10 active keys, the most allowed. Revoke one first.</p>
        )}
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
      </section>

      {made && (
        <OnceSecret title="Your new API key" what="key" value={made} onDone={() => setMade(null)} />
      )}

      <Table
        rows={list}
        id={(k) => k.id}
        empty="No API keys yet."
        cols={[
          { h: 'Name', r: (k) => k.label },
          { h: 'Starts with', r: (k) => <code>{k.prefix}…</code> },
          { h: 'Created by', r: (k) => k.createdBy },
          { h: 'Created', r: (k) => when(k.createdAt) },
          { h: 'Last used', r: (k) => when(k.lastUsedAt) },
          {
            h: 'Status',
            r: (k) =>
              k.revokedAt ? <Pill tone="danger">Revoked</Pill> : <Pill tone="ok">Active</Pill>,
          },
          {
            h: 'Actions',
            right: true,
            r: (k) =>
              k.revokedAt ? null : (
                <button
                  className="btn small secondary danger-text"
                  type="button"
                  onClick={() => revoke(k)}
                >
                  Revoke
                </button>
              ),
          },
        ]}
      />

      <details className="card card-body">
        <summary>How to use a key</summary>
        <p>Send the key in the Authorization header:</p>
        <pre className="code-block">{`curl -H "Authorization: Bearer edura_sk_…" ${site}/api/public/students`}</pre>
        <ul>
          {ENDPOINTS.map(([path, what]) => (
            <li key={path}>
              <code>/api/public/{path}</code>: {what}
            </li>
          ))}
        </ul>
        <p className="hint">
          Each answer is <code>{'{ "data": [...], "next": "…" }'}</code>, at most 100 rows (add{' '}
          <code>&limit=</code> up to 200). When <code>next</code> is not null, ask again with{' '}
          <code>?after=</code> set to it for the next page. A key may make 600 requests a minute.
        </p>
      </details>
    </>
  );
}
