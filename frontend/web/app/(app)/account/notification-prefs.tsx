'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../lib/client';

interface Pref {
  channel: 'email' | 'sms' | 'whatsapp';
  optedOut: boolean;
  available: boolean;
  contactOnFile: boolean;
}
const NAME = { email: 'Email', sms: 'SMS', whatsapp: 'WhatsApp' } as const;

/** My account: which outside channels may reach me. In-app messages cannot be switched off. */
export function NotificationPrefs({ prefs }: { prefs: Pref[] }) {
  const router = useRouter();
  const [state, setState] = useState(
    Object.fromEntries(prefs.map((p) => [p.channel, !p.optedOut])),
  );
  const [err, setErr] = useState<string | null>(null);
  async function change(ch: Pref['channel'], on: boolean) {
    setErr(null);
    setState((s) => ({ ...s, [ch]: on }));
    const r = await send('PUT', `/communications/preferences/${ch}`, { optedOut: !on });
    if (!r.ok) {
      setState((s) => ({ ...s, [ch]: !on }));
      setErr(messageFor(r.data));
    } else router.refresh();
  }
  return (
    <div className="stack">
      <p className="muted">
        Choose how you want to hear from your institute. In-app notifications always arrive. Urgent
        emergency notices can still reach you on every channel.
      </p>
      {prefs.map((p) => (
        <label key={p.channel} className="check">
          <input
            className="switch"
            type="checkbox"
            checked={state[p.channel]}
            onChange={(e) => change(p.channel, e.target.checked)}
          />
          <span>
            {NAME[p.channel]}
            <span className="hint">
              {!p.available && ' Your institute has not switched this on yet.'}
              {p.available &&
                !p.contactOnFile &&
                ` No ${p.channel === 'email' ? 'email address' : 'phone number'} on file, so nothing can be sent.`}
            </span>
          </span>
        </label>
      ))}
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </div>
  );
}
