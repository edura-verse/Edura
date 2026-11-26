'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../lib/client';

/**
 * Super admin: which classes of this campus have Play & Learn. Ticked by name, so a class keeps it
 * in every section and in next year's classes. Nothing ticked = every class has it.
 */
export function ClassPicker({ names, chosen }: { names: string[] | null; chosen: string[] }) {
  const router = useRouter();
  const [picked, setPicked] = useState(new Set(chosen));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (names === null)
    return (
      <p className="status warn">
        Choose a campus from the menu at the top to pick which classes have Play & Learn.
      </p>
    );
  return (
    <section className="card">
      <header className="card-head">
        <h2>Classes with Play & Learn</h2>
      </header>
      <form
        className="card-body stack-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setMsg(null);
          const { ok, data } = await send('PUT', '/games/classes', { names: [...picked] });
          setBusy(false);
          if (!ok)
            return setMsg({
              ok: false,
              text:
                fieldProblems(data, { names: 'Classes' }) ??
                messageFor(data.code as string | undefined),
            });
          setMsg({
            ok: true,
            text: picked.size ? 'Saved.' : 'Saved: every class has Play & Learn.',
          });
          router.refresh();
        }}
      >
        <p className="muted">
          Tick the classes whose courses get Play & Learn (for example Playgroup to Class 4). A tick
          covers every section and carries over to next year. With nothing ticked, every class has
          it.
        </p>
        {names.length === 0 && <p className="muted">This campus has no classes yet.</p>}
        <div className="row wrap">
          {names.map((n) => (
            <label key={n} className="row">
              <input
                type="checkbox"
                checked={picked.has(n)}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(n);
                  else next.delete(n);
                  setPicked(next);
                }}
              />
              {n}
            </label>
          ))}
        </div>
        <div className="row">
          <button type="submit" className="btn" disabled={busy}>
            Save
          </button>
          {msg && (
            <span role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'status ok' : 'alert'}>
              {msg.text}
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
