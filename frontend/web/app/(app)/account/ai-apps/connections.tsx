'use client';

import { type FormEvent, useEffect, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { mcpSetups } from '../../../../lib/mcp-setup';
import { PasswordInput } from '../../../password-input';

export interface Connection {
  id: string;
  label: string | null;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

const day = (s: string) =>
  new Date(s).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Karachi',
  });

export function Connections({ initial }: { initial: Connection[] }) {
  const [list, setList] = useState(initial);
  const [label, setLabel] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  useEffect(() => setUrl(`${window.location.origin}/api/mcp`), []);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const password = String(data.get('password') ?? '');
    const code = String(data.get('code') ?? '').trim();
    setBusy(true);
    setError(null);
    const r = await send('POST', '/ai-connections', { label, password, ...(code ? { code } : {}) });
    setBusy(false);
    if (!r.ok) return setError(messageFor(r.data.code));
    form.reset();
    setMade(String(r.data.token));
    const now = new Date().toISOString();
    const ends = new Date(Date.now() + 90 * 86_400_000).toISOString();
    setList((l) => [
      ...l,
      { id: String(r.data.id), label, createdAt: now, lastSeenAt: now, expiresAt: ends },
    ]);
    setLabel('');
  }

  async function remove(id: string) {
    setError(null);
    const r = await send('DELETE', `/ai-connections/${id}`);
    if (r.ok || r.data.code === 'RESOURCE_NOT_FOUND') setList((l) => l.filter((c) => c.id !== id));
    else setError(messageFor(r.data.code));
  }

  return (
    <>
      <section className="card card-body">
        <h2>Before you connect</h2>
        <p>
          Your questions, and the school records you can see that answer them, are sent to the AI
          company you choose and handled under its privacy terms. LM Studio runs the AI on your own
          computer, so nothing leaves it.
        </p>
        <p className="hint">
          A connection lasts 90 days. Remove it here at any time; changing your password, turning on
          two-step verification or signing out of all devices removes every connection.
        </p>
        <form className="form" onSubmit={create}>
          <label>
            Name of this connection
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={60}
              required
              placeholder="Claude on my laptop"
            />
          </label>
          <label>
            Your password
            <PasswordInput name="password" autoComplete="current-password" required />
          </label>
          <label>
            Two-step code
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              placeholder="123456"
            />
            <span className="hint">
              Only if you use two-step verification: the 6-digit code from your app.
            </span>
          </label>
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
          <button className="btn" type="submit" disabled={busy || list.length >= 5}>
            {busy ? 'Connecting…' : 'Connect an AI app'}
          </button>
          {list.length >= 5 && (
            <span className="hint">
              You have 5 connections, the most allowed. Remove one first.
            </span>
          )}
        </form>
      </section>

      {made && (
        <section className="card card-body">
          <h2>Your key (shown once)</h2>
          <p>Copy it now. Edura keeps only a fingerprint of it and cannot show it again.</p>
          <pre className="code-block">{made}</pre>
          <p>
            Edura address for your AI app: <code>{url}</code>
          </p>
          <p className="hint">Pick your app and paste its setup:</p>
          {mcpSetups(url, made).map((s) => (
            <details key={s.app}>
              <summary>{s.app}</summary>
              <p className="hint">Paste into {s.where}</p>
              <pre className="code-block">{s.code}</pre>
            </details>
          ))}
          <p className="hint">
            Then ask, for example: “What is my attendance this month?” or “Which fees are still
            due?”
          </p>
          <button className="btn secondary" type="button" onClick={() => setMade(null)}>
            I have copied it
          </button>
        </section>
      )}

      <section className="card card-body">
        <h2>Your connections</h2>
        {list.length === 0 ? (
          <p className="muted">No AI apps connected.</p>
        ) : (
          <ul className="settings-list">
            {list.map((c) => (
              <li key={c.id}>
                <div>
                  <strong>{c.label ?? 'AI app'}</strong>
                  <small>
                    Connected {day(c.createdAt)} · last used {day(c.lastSeenAt)} · ends{' '}
                    {day(c.expiresAt)}
                  </small>
                </div>
                <button
                  className="btn small secondary danger-text"
                  type="button"
                  onClick={() => remove(c.id)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
