'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../../../lib/client';
import { typeLabel } from '../../../../../../../lib/quiz';

// os-s9: how the paper's marks are spread, and rescaling them to what the exam is worth.

export interface Analysis {
  totalMarks: number;
  maxMarks: number;
  difference: number;
  sections: { id: string; heading: string; questions: number; marks: number; share: number }[];
  byType: { type: string; questions: number; marks: number }[];
  byDifficulty: { difficulty: string; marks: number; share: number }[];
  warnings: string[];
}

function Spread({ a }: { a: Analysis }) {
  return (
    <>
      <p>
        <strong>{a.totalMarks}</strong> marks in the paper; the exam is out of{' '}
        <strong>{a.maxMarks}</strong>.
      </p>
      {a.warnings.length > 0 && (
        <ul className="alert">
          {a.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Section</th>
              <th>Questions</th>
              <th>Marks</th>
              <th>Share</th>
            </tr>
          </thead>
          <tbody>
            {a.sections.map((s) => (
              <tr key={s.id}>
                <td>{s.heading}</td>
                <td>{s.questions}</td>
                <td>{s.marks}</td>
                <td>{s.share}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted">
        By type: {a.byType.map((t) => `${typeLabel(t.type)} ${t.marks}`).join(', ') || 'none yet'}.
        By level:{' '}
        {a.byDifficulty.map((d) => `${d.difficulty} ${d.share}%`).join(', ') || 'none yet'}.
      </p>
    </>
  );
}

export function BalanceCard({
  endpoint,
  initial,
  canEdit,
}: {
  endpoint: string;
  initial: Analysis;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [shown, setShown] = useState(initial);
  const [target, setTarget] = useState(String(initial.maxMarks));
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(apply: boolean) {
    setBusy(true);
    setMsg(null);
    const res = await send('POST', `${endpoint}/balance`, { targetMarks: Number(target), apply });
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: messageFor(res.data) });
    setShown(res.data.analysis as Analysis);
    setPreview(!apply);
    if (apply) {
      setMsg({ ok: true, text: 'The marks in your draft were changed.' });
      router.refresh();
    } else if (!res.data.exact)
      setMsg({ ok: false, text: 'The marks cannot add up to exactly that with these questions.' });
  }

  return (
    <section className="card card-body stack-sm">
      <h2>Marks and sections</h2>
      {preview && <p className="muted">Preview: nothing is changed until you apply it.</p>}
      <Spread a={shown} />
      {canEdit && (
        <div className="row">
          <label>
            Make the paper worth
            <input
              type="number"
              min={1}
              step={0.5}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn small secondary"
            disabled={busy}
            onClick={() => run(false)}
          >
            Preview
          </button>
          <button
            type="button"
            className="btn small"
            disabled={busy || !preview}
            onClick={() => run(true)}
          >
            Apply to my draft
          </button>
        </div>
      )}
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
