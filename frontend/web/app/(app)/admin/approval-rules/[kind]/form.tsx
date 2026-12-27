'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { permLabel } from '../../../approvals/labels';

interface Policy {
  steps: { permission: string; minAmountMinor?: number | null }[];
  escalateAfterDays: number | null;
  allowSameApprover: boolean;
  active: boolean;
  custom: boolean;
}

const SLOTS = [0, 1, 2];

/** Up to three steps. A step may start only from an amount (in rupees); step 1 always applies. */
export function RuleForm({
  kind,
  policy,
  permissions,
}: {
  kind: string;
  policy: Policy;
  permissions: string[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [active, setActive] = useState(policy.active);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const steps = SLOTS.flatMap((i) => {
      const permission = String(f.get(`permission${i}`) ?? '');
      if (!permission) return [];
      const rupees = String(f.get(`min${i}`) ?? '').trim();
      return [
        {
          permission,
          ...(i > 0 && rupees ? { minAmountMinor: Math.round(Number(rupees) * 100) } : {}),
        },
      ];
    });
    const days = String(f.get('days') ?? '').trim();
    setBusy(true);
    setMsg(null);
    const res = await send('PUT', `/approvals/rules/${kind}`, {
      steps,
      escalateAfterDays: days ? Number(days) : null,
      allowSameApprover: f.get('same') === 'on',
      active,
    });
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: messageFor(res.data.code) });
    setMsg({ ok: true, text: 'Saved. It applies to new requests.' });
    router.refresh();
  }

  async function reset() {
    if (!window.confirm('Go back to the standard rule for this request?')) return;
    setBusy(true);
    const res = await send('DELETE', `/approvals/rules/${kind}`);
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: messageFor(res.data.code) });
    router.refresh();
  }

  return (
    <form onSubmit={save} className="form card card-body stack">
      <label className="check">
        <input
          className="switch"
          type="checkbox"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />{' '}
        This kind of request needs approval
      </label>
      {!active && (
        <p className="hint">
          Switched off: changes are applied at once, without anyone approving them.
        </p>
      )}
      {SLOTS.map((i) => {
        const s = policy.steps[i];
        return (
          <fieldset key={i} className="stack" disabled={!active}>
            <legend>{i === 0 ? 'Step 1 (always)' : `Step ${i + 1} (optional)`}</legend>
            <label>
              Approved by someone who can
              <select name={`permission${i}`} defaultValue={s?.permission ?? ''} required={i === 0}>
                {i > 0 && <option value="">No step {i + 1}</option>}
                {permissions.map((p) => (
                  <option key={p} value={p}>
                    {permLabel(p)}
                  </option>
                ))}
              </select>
            </label>
            {i > 0 && (
              <label>
                Only when the amount is at least (PKR, leave empty for any amount)
                <input
                  name={`min${i}`}
                  inputMode="decimal"
                  pattern="[0-9]*\.?[0-9]*"
                  defaultValue={s?.minAmountMinor ? String(s.minAmountMinor / 100) : ''}
                />
              </label>
            )}
          </fieldset>
        );
      })}
      <label>
        Flag a request that waits more than this many days (leave empty for never)
        <input
          name="days"
          type="number"
          min={1}
          max={60}
          defaultValue={policy.escalateAfterDays ?? ''}
          disabled={!active}
        />
      </label>
      <label className="check">
        <input
          className="switch"
          name="same"
          type="checkbox"
          defaultChecked={policy.allowSameApprover}
          disabled={!active}
        />{' '}
        One person may approve more than one step
      </label>
      <div className="row">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? '…' : 'Save rule'}
        </button>
        {policy.custom && (
          <button type="button" className="btn secondary" disabled={busy} onClick={reset}>
            Use the standard rule
          </button>
        )}
      </div>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'hint' : 'alert'}>
          {msg.text}
        </p>
      )}
    </form>
  );
}
