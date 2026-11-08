'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

interface Subj {
  subjectId: string;
  name: string;
}

/** Choose the subjects that are examined, with maximum and passing marks for each. */
export function ExamForm({
  classId,
  sessions,
  subjects,
  defaultSessionId,
}: {
  classId: string;
  /** The class's own academic year: exams are for the year their class belongs to. */
  defaultSessionId?: string | null;
  sessions: { id: string; name: string; terms: { id: string; name: string }[] }[];
  subjects: Subj[];
}) {
  const router = useRouter();
  const [sid, setSid] = useState(
    sessions.find((s) => s.id === defaultSessionId)?.id ?? sessions[0]?.id ?? '',
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const terms = sessions.find((s) => s.id === sid)?.terms ?? [];

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const papers = subjects
      .filter((s) => f.get(`use-${s.subjectId}`) === 'on')
      .map((s) => ({
        subjectId: s.subjectId,
        maxMarks: Number(f.get(`max-${s.subjectId}`)),
        passMarks: Number(f.get(`pass-${s.subjectId}`)),
        ...(f.get(`date-${s.subjectId}`) ? { examDate: String(f.get(`date-${s.subjectId}`)) } : {}),
      }));
    if (!papers.length) return setMsg('Choose at least one subject.');
    setBusy(true);
    setMsg(null);
    const r = await send('POST', '/results/exams', {
      name: String(f.get('name')),
      type: String(f.get('type')),
      sessionId: sid,
      ...(f.get('termId') ? { termId: String(f.get('termId')) } : {}),
      classId,
      papers,
    });
    setBusy(false);
    if (r.ok) router.push(`/results/exams/${r.data.id}`);
    else
      setMsg(
        messageFor(r.data.code, {
          RESOURCE_CONFLICT: 'This class already has an exam with that name in that session.',
        }),
      );
  }

  return (
    <form className="form card card-body" onSubmit={onSubmit}>
      <label>
        Exam name
        <input name="name" required maxLength={100} placeholder="e.g. Midterm 2026" />
      </label>
      <label>
        Type
        <select name="type" defaultValue="midterm">
          {['monthly', 'midterm', 'final', 'annual', 'custom'].map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      <label>
        Session
        <select value={sid} onChange={(e) => setSid(e.target.value)} required>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Term <span className="hint">(optional)</span>
        <select name="termId" defaultValue="">
          <option value="">—</option>
          {terms.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      {subjects.length === 0 ? (
        <p className="notice">
          This class has no subjects yet. Assign subjects on the class page first.
        </p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Max marks</th>
                <th>Passing marks</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {subjects.map((s) => (
                <tr key={s.subjectId}>
                  <td>
                    <label className="check">
                      <input type="checkbox" name={`use-${s.subjectId}`} defaultChecked />
                      <span>{s.name}</span>
                    </label>
                  </td>
                  <td>
                    <input
                      className="num"
                      type="number"
                      name={`max-${s.subjectId}`}
                      defaultValue={100}
                      min={1}
                      max={1000}
                      aria-label={`Maximum marks for ${s.name}`}
                    />
                  </td>
                  <td>
                    <input
                      className="num"
                      type="number"
                      name={`pass-${s.subjectId}`}
                      defaultValue={40}
                      min={0}
                      max={1000}
                      aria-label={`Passing marks for ${s.name}`}
                    />
                  </td>
                  <td>
                    <input
                      type="date"
                      name={`date-${s.subjectId}`}
                      aria-label={`Date for ${s.name}`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {msg && (
        <p role="alert" className="alert">
          {msg}
        </p>
      )}
      <div className="row">
        <button className="btn" type="submit" disabled={busy || subjects.length === 0}>
          {busy ? 'Creating…' : 'Create exam'}
        </button>
      </div>
    </form>
  );
}
