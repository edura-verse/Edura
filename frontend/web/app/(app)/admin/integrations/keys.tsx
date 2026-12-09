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
  /** The lists this key may read (fixed at creation). */
  scopes: string[];
}

/** What a key may read, in the order the API lists them. Exam results are opt-in. */
const SCOPES = [
  ['students', 'Students'],
  ['staff', 'Staff'],
  ['classes', 'Classes'],
  ['attendance', 'Attendance'],
  ['fee_vouchers', 'Fee vouchers'],
  ['payments', 'Payments'],
  ['exams', 'Exam results'],
] as const;
const SCOPE_NAME = new Map<string, string>(SCOPES);
const ENDPOINT_NAME: Record<string, string> = {
  'fee-vouchers': 'Fee vouchers',
  exams: 'Exams',
  'exam-results': 'Exam results',
};
const DEFAULT_SCOPES = SCOPES.map(([k]) => k).filter((k) => k !== 'exams');

interface Usage {
  day: string;
  endpoint: string;
  calls: number;
}

/** A key's calls per list per day (UTC), last 30 days, opened under the key list. */
function KeyUsage({ k, onClose }: { k: ApiKey; onClose: () => void }) {
  const [rows, setRows] = useState<Usage[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    fetch(`/api/integrations/keys/${k.id}/usage`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? (r.json() as Promise<Usage[]>) : Promise.reject()))
      .then(setRows, () => setFailed(true));
  }, [k.id]);
  return (
    <section className="card card-body">
      <h2>Calls by {k.label}</h2>
      <p className="hint">Each day is a UTC day. Refused calls are not counted.</p>
      {failed && (
        <p role="alert" className="alert">
          Could not load the calls. Try again.
        </p>
      )}
      {rows && rows.length === 0 && <p>No calls in the last 30 days.</p>}
      {rows && rows.length > 0 && (
        <div className="table-wrap">
          <table className="table" aria-label={`Calls by ${k.label}`}>
            <thead>
              <tr>
                <th>Day</th>
                <th>List</th>
                <th className="right">Calls</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.day}${r.endpoint}`}>
                  <td>{r.day}</td>
                  <td>
                    {ENDPOINT_NAME[r.endpoint] ??
                      r.endpoint.charAt(0).toUpperCase() + r.endpoint.slice(1)}
                  </td>
                  <td className="right">{r.calls}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <button className="btn secondary" type="button" onClick={onClose}>
        Close
      </button>
    </section>
  );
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
  ['exams', 'Published exams (sessionId to filter by year)'],
  ['exam-results?examId=…', 'Marks for one published exam: one row per student with every subject'],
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
  const [scopes, setScopes] = useState<string[]>(DEFAULT_SCOPES);
  const [usageOf, setUsageOf] = useState<ApiKey | null>(null);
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
    const chosen = SCOPES.map(([k]) => k).filter((k) => scopes.includes(k));
    const r = await send('POST', '/integrations/keys', { label, scopes: chosen });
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
        scopes: chosen,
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
          A key reads only the lists you tick, for your whole organization (every campus), and
          cannot change anything. Keep it on a server, never in a web page or an app. A key stops
          working if the person who created it leaves or can no longer manage integrations.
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
          <fieldset>
            <legend>What this key can read</legend>
            {SCOPES.map(([k, name]) => (
              <label key={k} className="check">
                <input
                  type="checkbox"
                  checked={scopes.includes(k)}
                  onChange={(e) =>
                    setScopes((s) => (e.target.checked ? [...s, k] : s.filter((x) => x !== k)))
                  }
                />
                {name}
              </label>
            ))}
            <p className="hint">
              To change what a key reads, create a new key and revoke the old one.
            </p>
          </fieldset>
          <button
            className="btn"
            type="submit"
            disabled={busy || active >= 10 || scopes.length === 0}
          >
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
          {
            h: 'Reads',
            r: (k) => (k.scopes ?? []).map((x) => SCOPE_NAME.get(x) ?? x).join(', '),
          },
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
                <div className="row">
                  <button
                    className="btn small secondary"
                    type="button"
                    onClick={() => setUsageOf(k)}
                  >
                    Usage
                  </button>
                  <button
                    className="btn small secondary danger-text"
                    type="button"
                    onClick={() => revoke(k)}
                  >
                    Revoke
                  </button>
                </div>
              ),
          },
        ]}
      />

      {usageOf && <KeyUsage key={usageOf.id} k={usageOf} onClose={() => setUsageOf(null)} />}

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
          <code>?after=</code> set to it for the next page. A key may make 600 requests a minute. A
          key asking for a list it was not given gets <code>403</code>.
        </p>
      </details>
    </>
  );
}
