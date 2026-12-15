'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { hintProps } from '../../../../lib/hints';
import { InfoHint } from '../../info-hint';

type Status = 'present' | 'absent' | 'late' | 'leave';
const LABEL: Record<Status, string> = {
  present: 'Present',
  absent: 'Absent',
  late: 'Late',
  leave: 'Leave',
};
interface Row {
  studentUserId: string;
  name: string;
  rollNo: string | null;
  status: Status | null;
}

export function ClassSheet({
  classId,
  date,
  rows,
  finalized,
  admin,
}: {
  classId: string;
  date: string;
  rows: Row[];
  finalized: boolean;
  admin: boolean;
}) {
  const router = useRouter();
  const [st, setSt] = useState<Record<string, Status | null>>(
    Object.fromEntries(rows.map((r) => [r.studentUserId, r.status])),
  );
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = finalized && !admin;
  const marked = Object.values(st).filter(Boolean).length;

  async function save(finalize: boolean) {
    setBusy(true);
    setMsg(null);
    const marks = rows
      .filter((r) => st[r.studentUserId])
      .map((r) => ({ studentUserId: r.studentUserId, status: st[r.studentUserId] }));
    const r = await send('PUT', '/class-attendance', { classId, date, marks, finalize });
    setBusy(false);
    if (r.ok) {
      setMsg({ ok: true, t: finalize ? 'Saved and finalised.' : 'Saved.' });
      router.refresh();
    } else setMsg({ ok: false, t: messageFor(r.data.code) });
  }

  return (
    <section className="card">
      <div className="toolbar">
        <span>
          {finalized ? (
            <span className="status warn">Finalised{admin ? ' (you can correct it)' : ''}</span>
          ) : (
            <span className="muted">
              {marked} of {rows.length} marked
            </span>
          )}
        </span>
        {!locked && (
          <button
            type="button"
            className="btn small secondary"
            {...hintProps('attendance.all_present')}
            onClick={() => setSt(Object.fromEntries(rows.map((r) => [r.studentUserId, 'present'])))}
          >
            Mark all present
          </button>
        )}
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Roll</th>
              <th>Student</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.studentUserId}>
                <td>{r.rollNo ?? '—'}</td>
                <td>{r.name}</td>
                <td>
                  <span
                    className="seg-row"
                    role="radiogroup"
                    aria-label={`Attendance for ${r.name}`}
                  >
                    {(Object.keys(LABEL) as Status[]).map((s) => (
                      <label key={s} className="check">
                        <input
                          type="radio"
                          name={r.studentUserId}
                          disabled={locked}
                          checked={st[r.studentUserId] === s}
                          onChange={() => setSt({ ...st, [r.studentUserId]: s })}
                        />
                        <span>{LABEL[s]}</span>
                      </label>
                    ))}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!locked && (
        <div className="card-body form">
          {msg && (
            <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
              {msg.t}
            </p>
          )}
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => save(false)}
              {...hintProps('attendance.class.save')}
            >
              Save
            </button>
            {!finalized && (
              <button
                type="button"
                className="btn secondary"
                disabled={busy}
                onClick={() => save(true)}
                {...hintProps('attendance.class.finalise')}
              >
                Save and finalise
              </button>
            )}
            {!finalized && <InfoHint id="attendance.class.finalise" />}
          </div>
          {!finalized && (
            <p className="hint">
              Finalising locks the day for teachers; only an administrator can correct it
              afterwards.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
