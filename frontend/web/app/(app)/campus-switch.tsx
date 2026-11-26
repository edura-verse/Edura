'use client';

import { useState } from 'react';
import { messageFor, send } from '../../lib/client';

const ORG = 'org';

/** Top-bar level picker. The backend validates every switch; this only asks. */
export function CampusSwitch({
  campus,
  campuses,
  canOrgLevel,
}: {
  campus: { id: string; name: string } | null;
  campuses: { id: string; name: string }[];
  canOrgLevel: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canOrgLevel && campuses.length < 2) {
    return campus ? <span className="campus-name">{campus.name}</span> : null;
  }
  const change = async (value: string) => {
    setBusy(true);
    setError(null);
    const r = await send('POST', '/auth/scope', { campusId: value === ORG ? null : value });
    if (r.ok) window.location.assign('/dashboard');
    else {
      setBusy(false);
      setError(messageFor(r.data.code));
    }
  };
  return (
    <label className="campus-switch">
      <span className="sr-only">Working in</span>
      <select value={campus?.id ?? ORG} disabled={busy} onChange={(e) => change(e.target.value)}>
        {canOrgLevel && <option value={ORG}>Whole organization</option>}
        {campuses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      {error && <small role="alert">{error}</small>}
    </label>
  );
}

/**
 * Top-bar institute picker for people in more than one institute (a Super Admin is Owner of every
 * institute of the organization). POST /auth/switch checks the membership and rotates the session.
 */
export function InstituteSwitch({
  current,
  institutes,
}: {
  current: string | null;
  institutes: { id: string; name: string }[];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (institutes.length < 2) return null;
  const change = async (institutionId: string) => {
    setBusy(true);
    setError(null);
    const r = await send('POST', '/auth/switch', { institutionId });
    if (r.ok) window.location.assign('/dashboard');
    else {
      setBusy(false);
      setError(messageFor(r.data.code));
    }
  };
  return (
    <label className="campus-switch">
      <span className="sr-only">Institute</span>
      <select value={current ?? ''} disabled={busy} onChange={(e) => change(e.target.value)}>
        {institutes.map((i) => (
          <option key={i.id} value={i.id}>
            {i.name}
          </option>
        ))}
      </select>
      {error && <small role="alert">{error}</small>}
    </label>
  );
}
