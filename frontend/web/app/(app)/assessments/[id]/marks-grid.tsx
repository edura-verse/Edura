'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { Person } from '../../people-ui';

interface Row {
  studentUserId: string;
  name: string;
  marks: number | null;
  remarks: string | null;
}

const OWN = {
  RESULT_MARKS_EXCEED_TOTAL: 'One of the marks is more than the total marks.',
  ASSESSMENT_PUBLISHED: 'These results are published and can no longer be changed.',
};

export function MarksGrid({
  id,
  total,
  published,
  students,
  canManage,
}: {
  id: string;
  total: number;
  published: boolean;
  students: Row[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [marks, setMarks] = useState<Record<string, string>>(
    Object.fromEntries(
      students.map((s) => [s.studentUserId, s.marks === null ? '' : String(s.marks)]),
    ),
  );
  const [remarks, setRemarks] = useState<Record<string, string>>(
    Object.fromEntries(students.map((s) => [s.studentUserId, s.remarks ?? ''])),
  );
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const editable = canManage && !published;
  const entered = Object.values(marks).filter((m) => m !== '').length;

  const rows = () =>
    students.map((s) => ({
      studentUserId: s.studentUserId,
      marks: marks[s.studentUserId] === '' ? null : Number(marks[s.studentUserId]),
      remarks: remarks[s.studentUserId]?.trim() || null,
    }));

  async function save(): Promise<boolean> {
    setBusy(true);
    setNote(null);
    const { ok, data } = await send('PUT', `/assessments/${id}/results`, { results: rows() });
    setBusy(false);
    setNote(
      ok ? { ok: true, text: 'Marks saved.' } : { ok: false, text: messageFor(data.code, OWN) },
    );
    return ok;
  }

  async function publish() {
    if (!(await save())) return;
    setBusy(true);
    const { ok, data } = await send('POST', `/assessments/${id}/publish`);
    setBusy(false);
    setAsking(false);
    if (ok) router.refresh();
    else setNote({ ok: false, text: messageFor(data.code, OWN) });
  }

  return (
    <section className="card">
      {students.length === 0 ? (
        <p className="empty-state">No students in this course yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Marks (out of {total})</th>
                <th>Remarks</th>
              </tr>
            </thead>
            <tbody>
              {students.map((s) => (
                <tr key={s.studentUserId}>
                  <td>
                    <Person name={s.name} />
                  </td>
                  <td>
                    <input
                      className="num"
                      type="number"
                      min={0}
                      max={total}
                      step={0.5}
                      inputMode="decimal"
                      aria-label={`Marks for ${s.name}`}
                      value={marks[s.studentUserId]}
                      disabled={!editable}
                      onChange={(e) =>
                        setMarks((m) => ({ ...m, [s.studentUserId]: e.target.value }))
                      }
                    />
                  </td>
                  <td>
                    <input
                      type="text"
                      maxLength={300}
                      aria-label={`Remarks for ${s.name}`}
                      value={remarks[s.studentUserId]}
                      disabled={!editable}
                      onChange={(e) =>
                        setRemarks((m) => ({ ...m, [s.studentUserId]: e.target.value }))
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editable && students.length > 0 && (
        <div className="toolbar foot">
          <div className="row">
            {asking ? (
              <>
                <span className="muted">Students and guardians will see these marks. Publish?</span>
                <button type="button" className="btn small" onClick={publish} disabled={busy}>
                  Yes, publish
                </button>
                <button
                  type="button"
                  className="btn secondary small"
                  onClick={() => setAsking(false)}
                >
                  Not yet
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => setAsking(true)}
                  disabled={busy || entered === 0}
                >
                  Publish to students
                </button>
                {note && (
                  <span role="status" className={note.ok ? 'status ok' : 'alert'}>
                    {note.text}
                  </span>
                )}
              </>
            )}
          </div>
          <button type="button" className="btn" onClick={save} disabled={busy}>
            {busy ? 'Saving…' : 'Save marks'}
          </button>
        </div>
      )}
      {published && (
        <p className="empty-state">Published. Students and guardians can see these marks.</p>
      )}
    </section>
  );
}
