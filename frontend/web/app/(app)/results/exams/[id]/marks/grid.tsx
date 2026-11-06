'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../../lib/client';

interface Row {
  studentUserId: string;
  name: string;
  rollNo: string | null;
  marks: number | null;
  absent: boolean;
}

export function MarksGrid({
  examId,
  subjectId,
  rows,
  maxMarks,
  editable,
}: {
  examId: string;
  subjectId: string;
  rows: Row[];
  maxMarks: number;
  editable: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState(
    Object.fromEntries(
      rows.map((r) => [r.studentUserId, r.absent ? 'A' : (r.marks ?? '').toString()]),
    ),
  );
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setMsg(null);
    const marks = rows.map((r) => {
      const x = (v[r.studentUserId] ?? '').trim();
      return x.toUpperCase() === 'A'
        ? { studentUserId: r.studentUserId, marks: null, absent: true }
        : { studentUserId: r.studentUserId, marks: x === '' ? null : Number(x) };
    });
    const r = await send('PUT', `/results/exams/${examId}/marks`, { subjectId, marks });
    setBusy(false);
    if (r.ok) {
      setMsg({ ok: true, t: 'Marks saved.' });
      router.refresh();
    } else
      setMsg({
        ok: false,
        t: messageFor(r.data.code, {
          RESULT_MARKS_EXCEED_TOTAL: `Marks cannot be more than ${maxMarks}.`,
          RESULTS_NOT_YOUR_SUBJECT: 'You do not teach this subject in this class.',
          RESULTS_LOCKED: 'This exam is no longer a draft, so marks are locked.',
        }),
      });
  }
  return (
    <section className="card">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Roll</th>
              <th>Student</th>
              <th>Marks (out of {maxMarks})</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.studentUserId}>
                <td>{r.rollNo ?? '—'}</td>
                <td>{r.name}</td>
                <td>
                  {editable ? (
                    <input
                      className="num"
                      inputMode="decimal"
                      value={v[r.studentUserId] ?? ''}
                      onChange={(e) => setV({ ...v, [r.studentUserId]: e.target.value })}
                      aria-label={`Marks for ${r.name}`}
                      placeholder="A = absent"
                    />
                  ) : r.absent ? (
                    'Absent'
                  ) : (
                    (r.marks ?? '—')
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editable && (
        <div className="card-body form">
          {msg && (
            <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
              {msg.t}
            </p>
          )}
          <div className="row">
            <button type="button" className="btn" disabled={busy} onClick={save}>
              Save marks
            </button>
          </div>
          <p className="hint">
            Type A for absent. Leave blank if not marked yet; every student needs a mark or A before
            the exam can be submitted.
          </p>
        </div>
      )}
    </section>
  );
}
