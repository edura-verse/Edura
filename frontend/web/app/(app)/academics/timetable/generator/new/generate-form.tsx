'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../../lib/client';

// os-s7: the "Make a timetable" form. A big next step, so it has its own page.
export function GenerateForm({
  classes,
  campusId,
}: {
  classes: { id: string; name: string; periods: number }[];
  campusId: string;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState(
    new Set(classes.filter((c) => c.periods > 0).map((c) => c.id)),
  );
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  async function go(f: FormData) {
    setBusy(true);
    setErr(null);
    const r = await send('POST', `/timetable/versions/generate?campusId=${campusId}`, {
      name: String(f.get('name') ?? '').trim() || undefined,
      classIds: picked.size === classes.length ? undefined : [...picked],
      timeBudgetSec: Number(f.get('timeBudgetSec')),
    });
    setBusy(false);
    if (r.ok) router.push(`/academics/timetable/generator/${String(r.data.id)}`);
    else setErr(messageFor(r.data as { code?: string }));
  }
  return (
    <form
      className="form card card-body"
      onSubmit={(e) => {
        e.preventDefault();
        void go(new FormData(e.currentTarget));
      }}
    >
      <label>
        Name <span className="hint">(optional)</span>
        <input name="name" maxLength={100} placeholder="e.g. Term 1 timetable" />
      </label>
      <fieldset>
        <legend>Classes to include</legend>
        <div className="row">
          <button
            type="button"
            className="btn ghost"
            onClick={() => setPicked(new Set(classes.map((c) => c.id)))}
          >
            All
          </button>
          <button type="button" className="btn ghost" onClick={() => setPicked(new Set())}>
            None
          </button>
        </div>
        {classes.map((c) => (
          <label key={c.id} className="check">
            <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />{' '}
            {c.name}{' '}
            <span className="muted">
              {c.periods > 0 ? `${c.periods} periods a week` : 'no periods set (nothing to place)'}
            </span>
          </label>
        ))}
      </fieldset>
      <label>
        How long may it search?
        <select name="timeBudgetSec" defaultValue="20">
          <option value="10">10 seconds (quick)</option>
          <option value="20">20 seconds</option>
          <option value="60">1 minute (better quality)</option>
          <option value="120">2 minutes (best quality)</option>
        </select>
      </label>
      <p className="hint">
        The generator never changes the live timetable. It makes a draft that you check, change if
        you like, and publish after approval.
      </p>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      <div className="row">
        <button className="btn" type="submit" disabled={busy || picked.size === 0}>
          {busy ? 'Starting…' : 'Make the timetable'}
        </button>
      </div>
    </form>
  );
}
