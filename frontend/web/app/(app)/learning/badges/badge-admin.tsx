'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

export interface Badge {
  id: string;
  code: string;
  name: string;
  description: string;
  metric: string;
  threshold: number;
  active: boolean;
  earned: number;
}
const METRICS: Record<string, string> = {
  lessons_completed: 'Lessons finished',
  quizzes_completed: 'Quizzes taken',
  perfect_quizzes: 'Quizzes with full marks',
  streak_days: 'Days in a row',
  points_total: 'Points earned',
  revisions_done: 'Revision questions answered',
};

export function BadgeAdmin({ badges }: { badges: Badge[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({
    code: '',
    name: '',
    description: '',
    metric: 'lessons_completed',
    threshold: '5',
  });

  async function run(p: Promise<{ ok: boolean; data: Record<string, unknown> }>) {
    setBusy(true);
    setErr(null);
    const { ok, data } = await p;
    setBusy(false);
    if (ok) router.refresh();
    else
      setErr(
        data.code === 'RESOURCE_CONFLICT'
          ? 'That code is already used.'
          : messageFor(data.code as string | undefined),
      );
    return ok;
  }

  return (
    <div className="stack quiz-form">
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Badge</th>
                <th>Earned when</th>
                <th>Earned by</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {badges.map((b) => (
                <tr key={b.id}>
                  <td>
                    <strong>{b.name}</strong>
                    <small className="block muted">{b.description}</small>
                  </td>
                  <td>
                    {METRICS[b.metric] ?? b.metric} reaches {b.threshold}
                  </td>
                  <td>
                    {b.earned} student{b.earned === 1 ? '' : 's'}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn small secondary"
                      disabled={busy}
                      onClick={() =>
                        run(send('PATCH', `/learning/badges/${b.id}`, { active: !b.active }))
                      }
                    >
                      {b.active ? 'Switch off' : 'Switch on'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card">
        <header className="card-head">
          <h2>Add a badge</h2>
        </header>
        <form
          className="card-body stack-sm"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              await run(send('POST', '/learning/badges', { ...f, threshold: Number(f.threshold) }))
            )
              setF({ ...f, code: '', name: '', description: '' });
          }}
        >
          <div className="grid-2">
            <label>
              Name
              <input
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={f.name}
                onChange={(e) => setF({ ...f, name: e.target.value })}
              />
            </label>
            <label>
              Short code (letters, numbers, _)
              <input
                type="text"
                required
                pattern="[a-z][a-z0-9_]{1,40}"
                value={f.code}
                onChange={(e) => setF({ ...f, code: e.target.value.toLowerCase() })}
              />
            </label>
            <label className="span-2">
              What it is for
              <input
                type="text"
                required
                minLength={2}
                maxLength={200}
                value={f.description}
                onChange={(e) => setF({ ...f, description: e.target.value })}
              />
            </label>
            <label>
              Measured by
              <select value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value })}>
                {Object.entries(METRICS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Earned at
              <input
                type="number"
                min={1}
                required
                value={f.threshold}
                onChange={(e) => setF({ ...f, threshold: e.target.value })}
              />
            </label>
          </div>
          <div className="row">
            <button type="submit" className="btn" disabled={busy}>
              Add badge
            </button>
          </div>
        </form>
      </section>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </div>
  );
}
