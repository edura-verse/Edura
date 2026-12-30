'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../../lib/client';
import { Pill } from '../../../ui';

export interface Student {
  userId: string;
  name: string;
  submitted: boolean;
  /** Sent by the student: it cannot be marked "not handed in". */
  online: boolean;
  status: 'graded' | 'handed_in' | 'missing' | 'pending';
  answer: string | null;
  attachmentRef: string | null;
  isLate: boolean;
  marks: number | null;
  feedback: string | null;
}

function Row({
  homeworkId,
  maxMarks,
  s,
}: {
  homeworkId: string;
  maxMarks: number | null;
  s: Student;
}) {
  const router = useRouter();
  const [handedIn, setHandedIn] = useState(s.submitted);
  const [marks, setMarks] = useState(s.marks === null ? '' : String(s.marks));
  const [feedback, setFeedback] = useState(s.feedback ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const changed =
    handedIn !== s.submitted ||
    marks !== (s.marks === null ? '' : String(s.marks)) ||
    feedback !== (s.feedback ?? '');

  async function save() {
    if (
      !handedIn &&
      s.submitted &&
      s.marks !== null &&
      !window.confirm(`Mark ${s.name} as not handed in? Their mark is removed.`)
    )
      return;
    setBusy(true);
    setMsg(null);
    const res = await send(
      'PUT',
      `/homework/${homeworkId}/grade/${s.userId}`,
      handedIn
        ? {
            handedIn: true,
            ...(marks.trim() === '' ? {} : { marks: Number(marks) }),
            ...(feedback === (s.feedback ?? '') ? {} : { feedback }),
          }
        : { handedIn: false },
    );
    setBusy(false);
    if (res.ok) {
      setMsg({ ok: true, text: 'Saved' });
      router.refresh();
    } else
      setMsg({
        ok: false,
        text:
          fieldProblems(res.data, { marks: 'Mark', handedIn: 'Status' }) ??
          messageFor(res.data.code),
      });
  }

  return (
    <tr>
      <td>
        <strong>{s.name}</strong>
      </td>
      <td>
        <select
          aria-label={`Status for ${s.name}`}
          value={handedIn ? 'in' : 'out'}
          onChange={(e) => {
            const next = e.target.value === 'in';
            setHandedIn(next);
            if (!next) setMarks('');
            setMsg(null);
          }}
        >
          <option value="out" disabled={s.online}>
            {s.status === 'missing' ? 'Missing' : 'Not handed in'}
          </option>
          <option value="in">
            {s.status === 'graded' ? 'Graded' : s.isLate ? 'Handed in late' : 'Handed in'}
          </option>
        </select>
      </td>
      <td>
        <span className="hw-mark">
          <input
            type="number"
            aria-label={`Mark for ${s.name}`}
            min={0}
            max={maxMarks ?? 1000}
            step="0.5"
            value={marks}
            onChange={(e) => {
              setMarks(e.target.value);
              // A mark means the work was seen: it was handed in.
              if (e.target.value !== '') setHandedIn(true);
              setMsg(null);
            }}
          />
          {maxMarks ? <span className="muted">/ {maxMarks}</span> : null}
        </span>
      </td>
      <td>
        <input
          aria-label={`Feedback for ${s.name}`}
          maxLength={1000}
          value={feedback}
          onChange={(e) => {
            setFeedback(e.target.value);
            if (e.target.value !== '') setHandedIn(true);
            setMsg(null);
          }}
        />
      </td>
      <td>
        {s.online ? (
          <details>
            <summary>See submission</summary>
            {s.answer && <p className="hw-answer">{s.answer}</p>}
            {s.attachmentRef &&
              (/^https?:\/\//i.test(s.attachmentRef) ? (
                <a href={s.attachmentRef} target="_blank" rel="noreferrer">
                  Open the attached link
                </a>
              ) : (
                <p className="hw-answer">{s.attachmentRef}</p>
              ))}
          </details>
        ) : s.submitted ? (
          <span className="muted">Handed in on paper</span>
        ) : (
          <span className="muted">—</span>
        )}
        {s.isLate && <Pill tone="warn">Late</Pill>}
      </td>
      <td className="t-right">
        <button type="button" className="btn small" disabled={busy || !changed} onClick={save}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        {msg && (
          <span role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'hint' : 'alert'}>
            {msg.text}
          </span>
        )}
      </td>
    </tr>
  );
}

export function HomeworkRows({
  homeworkId,
  maxMarks,
  students,
}: {
  homeworkId: string;
  maxMarks: number | null;
  students: Student[];
}) {
  return (
    <section className="card">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Student</th>
              <th>Status</th>
              <th>Mark</th>
              <th>Feedback</th>
              <th>Submission</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {students.map((s) => (
              <Row
                // A save elsewhere (a new status) starts the row again from what is stored.
                key={`${s.userId}:${s.status}:${s.marks}:${s.feedback}`}
                homeworkId={homeworkId}
                maxMarks={maxMarks}
                s={s}
              />
            ))}
          </tbody>
        </table>
        {!students.length && <p className="empty">No students are in this class yet.</p>}
      </div>
    </section>
  );
}
