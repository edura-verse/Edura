'use client';

import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { Pill, Table } from '../../ui';
import { OnceSecret, OWN_ERRORS, when } from './keys';

export interface Webhook {
  id: string;
  url: string;
  events: string[];
  active: boolean;
  failuresInRow: number;
  createdAt: string;
}
interface Delivery {
  id: string;
  event: string;
  status: string;
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: string;
}

const EVENTS = [
  ['student.created', 'A student is added'],
  ['student.updated', 'A student’s details change'],
  ['student.archived', 'A student is archived'],
  ['attendance.marked', 'A class register is saved'],
  ['fee_voucher.created', 'Fee vouchers are created'],
  ['payment.recorded', 'A fee payment is recorded'],
] as const;
const TONE: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  sent: 'ok',
  pending: 'warn',
  failed: 'danger',
};

export function Webhooks({ initial }: { initial: Webhook[] }) {
  const [list, setList] = useState(initial);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ hook: Webhook; rows: Delivery[] } | null>(null);
  const fail = (code?: string) => setError(messageFor(code, OWN_ERRORS));

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const url = String(data.get('url') ?? '').trim();
    const events = data.getAll('events').map(String);
    if (!events.length) return setError('Choose at least one event.');
    setBusy(true);
    setError(null);
    const r = await send('POST', '/integrations/webhooks', { url, events });
    setBusy(false);
    if (!r.ok) return fail(r.data.code);
    form.reset();
    setSecret(String(r.data.secret));
    setList((l) => [
      ...l,
      {
        id: String(r.data.id),
        url,
        events,
        active: true,
        failuresInRow: 0,
        createdAt: new Date().toISOString(),
      },
    ]);
  }

  async function setActive(h: Webhook, active: boolean) {
    setError(null);
    const r = await send('PATCH', `/integrations/webhooks/${h.id}`, { active });
    if (!r.ok) return fail(r.data.code);
    setList((l) =>
      l.map((x) =>
        x.id === h.id ? { ...x, active, failuresInRow: active ? 0 : x.failuresInRow } : x,
      ),
    );
  }

  async function remove(h: Webhook) {
    if (!window.confirm(`Delete the webhook to ${h.url}? Its delivery history goes with it.`))
      return;
    setError(null);
    const r = await send('DELETE', `/integrations/webhooks/${h.id}`);
    if (!r.ok && r.data.code !== 'RESOURCE_NOT_FOUND') return fail(r.data.code);
    setList((l) => l.filter((x) => x.id !== h.id));
    if (open?.hook.id === h.id) setOpen(null);
  }

  async function test(h: Webhook) {
    setError(null);
    const r = await send('POST', `/integrations/webhooks/${h.id}/test`);
    if (!r.ok) return fail(r.data.code);
    await show(h);
  }

  async function show(h: Webhook) {
    const res = await fetch(`/api/integrations/webhooks/${h.id}/deliveries`, {
      credentials: 'same-origin',
    }).catch(() => null);
    if (!res?.ok) return fail((await res?.json().catch(() => ({})))?.code ?? 'NETWORK');
    setOpen({ hook: h, rows: (await res.json()) as Delivery[] });
  }

  return (
    <>
      <section className="card card-body">
        <h2>Webhooks</h2>
        <p className="hint">
          Edura sends a signed POST to your address when something changes. A failed delivery is
          tried again 5 more times over about 15 hours; after 20 failures in a row the webhook is
          paused and you get a notification.
        </p>
        <form className="form" onSubmit={create}>
          <label>
            Address
            <input
              name="url"
              type="url"
              required
              maxLength={500}
              placeholder="https://example.com/edura-hook"
            />
          </label>
          <fieldset className="choice">
            <legend>Send these events</legend>
            {EVENTS.map(([value, label]) => (
              <label key={value} className="check">
                <input type="checkbox" name="events" value={value} />
                <span>{label}</span>
                <small>{value}</small>
              </label>
            ))}
          </fieldset>
          <button className="btn" type="submit" disabled={busy || list.length >= 5}>
            {busy ? 'Adding…' : 'Add webhook'}
          </button>
          {list.length >= 5 && (
            <span className="hint">You have 5 webhooks, the most allowed. Delete one first.</span>
          )}
        </form>
        {error && (
          <p role="alert" className="alert">
            {error}
          </p>
        )}
      </section>

      {secret && (
        <OnceSecret
          title="Your webhook signing secret"
          what="signing secret"
          value={secret}
          onDone={() => setSecret(null)}
        />
      )}

      <Table
        rows={list}
        id={(h) => h.id}
        empty="No webhooks yet."
        cols={[
          { h: 'Address', r: (h) => <code>{h.url}</code> },
          { h: 'Events', r: (h) => h.events.join(', ') },
          {
            h: 'Status',
            r: (h) => (h.active ? <Pill tone="ok">Active</Pill> : <Pill tone="warn">Paused</Pill>),
          },
          { h: 'Failures in a row', r: (h) => h.failuresInRow },
          {
            h: 'Actions',
            right: true,
            r: (h) => (
              <>
                <button
                  className="btn small secondary"
                  type="button"
                  onClick={() => setActive(h, !h.active)}
                >
                  {h.active ? 'Pause' : 'Resume'}
                </button>{' '}
                <button
                  className="btn small secondary"
                  type="button"
                  onClick={() => test(h)}
                  disabled={!h.active}
                  title={h.active ? undefined : 'Resume this webhook to send a test'}
                >
                  Send test
                </button>{' '}
                <button className="btn small secondary" type="button" onClick={() => show(h)}>
                  Deliveries
                </button>{' '}
                <button
                  className="btn small secondary danger-text"
                  type="button"
                  onClick={() => remove(h)}
                >
                  Delete
                </button>
              </>
            ),
          },
        ]}
      />

      {open && (
        <section className="card card-body">
          <h2>Last deliveries to {open.hook.url}</h2>
          <button className="btn small secondary" type="button" onClick={() => show(open.hook)}>
            Refresh
          </button>
          {open.rows.length === 0 ? (
            <p className="muted">Nothing sent yet.</p>
          ) : (
            <ul className="settings-list">
              {open.rows.map((d) => (
                <li key={d.id}>
                  <div>
                    <strong>{d.event}</strong> <Pill tone={TONE[d.status]}>{d.status}</Pill>
                    <small>
                      {when(d.createdAt)} · {d.attempts} attempt{d.attempts === 1 ? '' : 's'}
                      {d.lastStatusCode ? ` · response ${d.lastStatusCode}` : ''}
                      {d.lastError ? ` · ${d.lastError}` : ''}
                    </small>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <details className="card card-body">
        <summary>Verify signatures</summary>
        <p>Every delivery carries these headers:</p>
        <pre className="code-block">{`Edura-Signature: t=<time>,v1=<HMAC-SHA256 of "<time>.<body>" with your secret>
Edura-Event: student.created
Edura-Delivery: <delivery id>`}</pre>
        <p className="hint">
          Compute the HMAC over the raw body exactly as received, compare it with v1, and reject the
          request if the time is more than 5 minutes old. Answer with any 2xx status within 5
          seconds; redirects are not followed. The same delivery id may arrive twice, so ignore
          repeats.
        </p>
      </details>
    </>
  );
}
