'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { hintProps } from '../../../../lib/hints';

export interface Note {
  id: string;
  category: string;
  body: string;
  author: string;
  at: string;
}
const CATEGORY: Record<string, string> = {
  general: 'General',
  behaviour: 'Behaviour',
  health: 'Health',
  achievement: 'Achievement',
};

/** Private notes about a student, for the staff who manage people. Students and families never see them. */
export function NotesPanel({ studentId, notes }: { studentId: string; notes: Note[] }) {
  const router = useRouter();
  const [category, setCategory] = useState('general');
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="stack-sm quiz-form">
      <form
        className="stack-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          setErr(null);
          const { ok, data } = await send('POST', `/student-tools/students/${studentId}/notes`, {
            category,
            body,
          });
          if (ok) {
            setBody('');
            router.refresh();
          } else setErr(messageFor(data.code as string | undefined));
        }}
      >
        <div className="grid-2">
          <label>
            Type
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {Object.entries(CATEGORY).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Note
          <textarea
            rows={3}
            required
            minLength={2}
            maxLength={4000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        <div className="row">
          <button type="submit" className="btn small" {...hintProps('students.note.add')}>
            Add note
          </button>
        </div>
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
      </form>
      <ul className="plain-list stack-sm">
        {notes.length === 0 && <li className="muted">No notes yet.</li>}
        {notes.map((n) => (
          <li key={n.id}>
            <small className="block muted">
              {CATEGORY[n.category] ?? n.category} · {n.author} ·{' '}
              {new Date(n.at).toLocaleDateString('en-GB')}
            </small>
            <span className="quiz-passage">{n.body}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
