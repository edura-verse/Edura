'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../lib/client';

// os-s9: AI Settings. The monthly limit can only go down from the server's ceiling.

export interface AiSettings {
  providerConfigured: boolean;
  enabled: boolean;
  monthlyQuota: number | null;
  effectiveQuota: number;
  ceiling: number;
  disabledRoles: string[];
  roles: { key: string; name: string }[];
}

export function SettingsForm({ initial }: { initial: AiSettings }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const f = new FormData(e.currentTarget);
    const raw = String(f.get('quota') ?? '').trim();
    const allowed = new Set(f.getAll('roles').map(String));
    const res = await send('PUT', '/ai-tools/settings', {
      enabled: f.get('enabled') === 'on',
      monthlyQuota: raw === '' ? null : Number(raw),
      disabledRoles: initial.roles.map((r) => r.key).filter((k) => !allowed.has(k)),
    });
    setBusy(false);
    if (res.ok) {
      setMsg({ ok: true, text: 'Saved.' });
      router.refresh();
    } else
      setMsg({
        ok: false,
        text:
          fieldProblems(res.data, { monthlyQuota: 'Monthly limit', disabledRoles: 'Roles' }) ??
          messageFor(res.data),
      });
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label className="check">
        <input className="switch" type="checkbox" name="enabled" defaultChecked={initial.enabled} />{' '}
        Let people in this organization use the AI tools
      </label>
      <label>
        Generations a month for the whole organization
        <input
          name="quota"
          type="number"
          min={0}
          max={initial.ceiling}
          defaultValue={initial.monthlyQuota ?? ''}
          placeholder={`${initial.ceiling} (the most this server allows)`}
        />
        <span className="hint">
          Leave empty to use the most this server allows ({initial.ceiling}). Counted together for
          everyone; it starts again on the first of each month.
        </span>
      </label>
      <fieldset>
        <legend>Who may use the AI tools</legend>
        {initial.roles.map((r) => (
          <label key={r.key} className="check">
            <input
              type="checkbox"
              name="roles"
              value={r.key}
              defaultChecked={!initial.disabledRoles.includes(r.key)}
            />{' '}
            {r.name}
          </label>
        ))}
        <span className="hint">Only roles that hold the AI permission are listed.</span>
      </fieldset>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </form>
  );
}
