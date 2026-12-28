'use client';

import { type FormEvent, useEffect, useState } from 'react';
import { mcpSetups } from '../../../../lib/mcp-setup';
import { portalMessage, portalSend } from '../../portal-client';

export interface PortalKey {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string;
}

const day = (s: string) =>
  new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function PortalKeys({ slug, initial }: { slug: string; initial: PortalKey[] }) {
  const [list, setList] = useState(initial);
  const [label, setLabel] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  useEffect(() => setUrl(`${window.location.origin}/${slug}/api/mcp`), [slug]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await portalSend(slug, 'POST', 'ai-keys', { label });
    setBusy(false);
    if (!r.ok)
      return setError(
        r.data.code === 'MCP_CONNECTION_LIMIT'
          ? 'You already have 5 keys. Remove one first.'
          : portalMessage(r.data.code),
      );
    setMade(String(r.data.token));
    const now = new Date().toISOString();
    const ends = new Date(Date.now() + 90 * 86_400_000).toISOString();
    setList((l) => [...l, { id: String(r.data.id), label, createdAt: now, expiresAt: ends }]);
    setLabel('');
  }

  async function remove(id: string) {
    setError(null);
    const r = await portalSend(slug, 'DELETE', `ai-keys/${id}`);
    if (r.ok || r.data.code === 'RESOURCE_NOT_FOUND') setList((l) => l.filter((k) => k.id !== id));
    else setError(portalMessage(r.data.code));
  }

  return (
    <>
      <section className="card card-body">
        <form className="form" onSubmit={create}>
          <label>
            Name of this key
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={60}
              required
              placeholder="Claude on my laptop"
            />
          </label>
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
          <button className="btn" type="submit" disabled={busy}>
            {busy ? 'Creating…' : 'Create key'}
          </button>
        </form>
      </section>

      {made && (
        <section className="card card-body">
          <h2>Your key (shown once)</h2>
          <pre className="code-block">{made}</pre>
          <p>
            Address for your AI app: <code>{url}</code>
          </p>
          {mcpSetups(url, made).map((s) => (
            <details key={s.app}>
              <summary>{s.app}</summary>
              <p className="hint">Paste into {s.where}</p>
              <pre className="code-block">{s.code}</pre>
            </details>
          ))}
          <button className="btn secondary" type="button" onClick={() => setMade(null)}>
            I have copied it
          </button>
        </section>
      )}

      <section className="card card-body">
        <h2>Your keys</h2>
        {list.length === 0 ? (
          <p className="muted">No keys.</p>
        ) : (
          <ul className="settings-list">
            {list.map((k) => (
              <li key={k.id}>
                <div>
                  <strong>{k.label}</strong>
                  <small>
                    Created {day(k.createdAt)} · ends {day(k.expiresAt)}
                  </small>
                </div>
                <button
                  className="btn small secondary danger-text"
                  type="button"
                  onClick={() => remove(k.id)}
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
