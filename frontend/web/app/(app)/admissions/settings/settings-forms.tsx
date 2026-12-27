'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { ActionButton } from '../../kit';

/** The desk switches and the source list (settings:manage). */
export function SettingsForm({
  decisionApproval,
  publicFormEnabled,
  sources,
}: {
  decisionApproval: boolean;
  publicFormEnabled: boolean;
  sources: string[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setMsg(null);
    const r = await send('PUT', '/admissions/settings', {
      decisionApproval: f.get('decisionApproval') === 'on',
      publicFormEnabled: f.get('publicFormEnabled') === 'on',
      sources: String(f.get('sources') ?? '')
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean),
    });
    setBusy(false);
    if (r.ok) {
      setMsg({ ok: true, text: 'Saved.' });
      router.refresh();
    } else setMsg({ ok: false, text: messageFor(r.data) });
  }
  return (
    <form className="form" onSubmit={save}>
      <label className="check">
        <input
          className="switch"
          type="checkbox"
          name="publicFormEnabled"
          defaultChecked={publicFormEnabled}
        />
        <span>Open the public enquiry form</span>
        <span className="hint">
          Families can send an enquiry from your enquiry link without signing in. It only ever adds
          an enquiry, never an account.
        </span>
      </label>
      <label className="check">
        <input
          className="switch"
          type="checkbox"
          name="decisionApproval"
          defaultChecked={decisionApproval}
        />
        <span>Decisions need approval</span>
        <span className="hint">
          Approving or rejecting an enquiry then waits for a second person to approve it on the
          Approvals page.
        </span>
      </label>
      <label>
        Where families heard about you
        <textarea name="sources" rows={7} defaultValue={sources.join('\n')} maxLength={1500} />
        <span className="hint">
          One per line. Staff pick from this list when adding an enquiry.
        </span>
      </label>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </form>
  );
}

interface S {
  id: string;
  name: string;
  kind: string;
  enquiries?: number;
}
const KIND: Record<string, string> = {
  open: 'Step on the way',
  approved: 'Approved',
  rejected: 'Not offered',
  withdrawn: 'Withdrawn',
  enrolled: 'Enrolled',
};

/** Rename, reorder and archive stages. A stage keeps its kind for life: it decides what the stage means. */
export function StageList({ stages }: { stages: S[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  async function reorder(i: number, by: -1 | 1) {
    const ids = stages.map((s) => s.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
    const r = await send('PUT', '/admissions/stages/order', { ids });
    if (r.ok) router.refresh();
    else setMsg(messageFor(r.data));
  }
  async function rename(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get('name') ?? '').trim();
    const r = await send('PATCH', `/admissions/stages/${id}`, { name });
    if (r.ok) {
      setMsg(null);
      router.refresh();
    } else setMsg(messageFor(r.data));
  }
  return (
    <>
      {msg && (
        <p role="alert" className="alert">
          {msg}
        </p>
      )}
      <ol className="settings-list">
        {stages.map((s, i) => (
          <li key={s.id}>
            <span>{i + 1}</span>
            <form className="row wrap" onSubmit={(e) => rename(e, s.id)}>
              <label>
                <span className="sr-only">Stage name</span>
                <input
                  name="name"
                  defaultValue={s.name}
                  minLength={2}
                  maxLength={60}
                  required
                  aria-label={`Name of stage ${i + 1}`}
                />
              </label>
              <button className="btn secondary small" type="submit">
                Rename
              </button>
              <span className="muted">
                {KIND[s.kind]} · {s.enquiries ?? 0} enquir{s.enquiries === 1 ? 'y' : 'ies'}
              </span>
            </form>
            <span className="row">
              <button
                type="button"
                className="btn secondary small"
                disabled={i === 0}
                onClick={() => reorder(i, -1)}
                aria-label={`Move ${s.name} up`}
              >
                Up
              </button>
              <button
                type="button"
                className="btn secondary small"
                disabled={i === stages.length - 1}
                onClick={() => reorder(i, 1)}
                aria-label={`Move ${s.name} down`}
              >
                Down
              </button>
              <ActionButton
                label="Archive"
                tone="danger"
                method="DELETE"
                endpoint={`/admissions/stages/${s.id}`}
                confirm={`Archive the stage ${s.name}? It must be empty.`}
              />
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}
