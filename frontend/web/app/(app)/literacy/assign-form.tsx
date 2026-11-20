'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../lib/client';

export function AssignForm({
  activities,
  classes,
}: {
  activities: { id: string; name: string }[];
  classes: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [f, setF] = useState({
    activity: activities[0]?.id ?? '',
    level: '1',
    classId: '',
    dueOn: '',
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form
      className="card quiz-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setMsg(null);
        const { ok, data } = await send('POST', '/literacy/assignments', {
          activity: f.activity,
          level: Number(f.level),
          classId: f.classId || undefined,
          dueOn: f.dueOn || null,
        });
        setMsg(
          ok
            ? {
                ok: true,
                text: `Assigned to ${data.assigned} students${data.skipped ? ` (${data.skipped} skipped)` : ''}.`,
              }
            : { ok: false, text: messageFor(data.code as string | undefined) },
        );
        if (ok) router.refresh();
      }}
    >
      <div className="card-body stack-sm">
        <div className="grid-2">
          <label>
            Activity
            <select value={f.activity} onChange={(e) => setF({ ...f, activity: e.target.value })}>
              {activities.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Level (1 easiest)
            <select value={f.level} onChange={(e) => setF({ ...f, level: e.target.value })}>
              <option value="1">1</option>
              <option value="2">2</option>
              <option value="3">3</option>
            </select>
          </label>
          <label>
            Class
            <select
              required
              value={f.classId}
              onChange={(e) => setF({ ...f, classId: e.target.value })}
            >
              <option value="">Choose a class…</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Due (optional)
            <input
              type="date"
              value={f.dueOn}
              onChange={(e) => setF({ ...f, dueOn: e.target.value })}
            />
          </label>
        </div>
        <div className="row">
          <button type="submit" className="btn">
            Assign
          </button>
          {msg && (
            <span
              role={msg.ok ? 'status' : 'alert'}
              className={msg.ok ? 'status ok' : 'alert inline-alert'}
            >
              {msg.text}
            </span>
          )}
        </div>
      </div>
    </form>
  );
}
