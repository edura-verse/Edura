'use client';

import { useState } from 'react';
import { messageFor, send } from '../../../../../../../lib/client';
import { typeLabel } from '../../../../../../../lib/quiz';

// os-s9: choose questions (from the bank, or from an AI suggestion) and say where in the paper they go.

export interface PickRow {
  id: string;
  prompt: string;
  type: string;
  marks: number;
  difficulty: string | null;
  note?: string;
}
interface Dup {
  prompt: string;
  bank: { prompt: string; score: number }[];
  paper: { prompt: string; score: number }[];
}

export function AddQuestions({
  endpoint,
  rows,
  sections,
  mode,
  generationId,
  paperHref,
}: {
  /** The paper's own endpoint, `/results/exams/:id/papers/:subjectId`. */
  endpoint: string;
  rows: PickRow[];
  sections: { id: string; heading: string }[];
  mode: 'bank' | 'generation';
  generationId?: string;
  paperHref: string;
}) {
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(mode === 'generation' ? rows.map((r) => r.id) : []),
  );
  const [section, setSection] = useState(sections[0]?.id ?? '__new');
  const [heading, setHeading] = useState('');
  const [marks, setMarks] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dups, setDups] = useState<Dup[]>([]);

  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  async function add() {
    setBusy(true);
    setMsg(null);
    setDups([]);
    const where =
      section === '__new' ? { newSection: { heading: heading.trim() } } : { sectionId: section };
    const body =
      mode === 'bank'
        ? { ...where, bankIds: [...picked], ...(marks ? { marks: Number(marks) } : {}) }
        : {
            ...where,
            generationId,
            questionIds: [...picked],
            ...(marks ? { marks: Number(marks) } : {}),
          };
    const res = await send(
      'POST',
      `${endpoint}/${mode === 'bank' ? 'add' : 'add-generation'}`,
      body,
    );
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: messageFor(res.data) });
    setMsg({
      ok: true,
      text: `${String(res.data.added)} question${res.data.added === 1 ? '' : 's'} added to your draft.`,
    });
    setDups((res.data.duplicates as Dup[]) ?? []);
    setPicked(new Set());
  }

  const ready = picked.size > 0 && (section !== '__new' || heading.trim().length > 0) && !busy;
  return (
    <div className="stack">
      {rows.length === 0 ? (
        <p className="empty-state card">
          {mode === 'bank'
            ? 'No questions in the bank match. Change the filters, or search every subject.'
            : 'This generation has no questions.'}
        </p>
      ) : (
        <section className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>
                    <span className="sr-only">Choose</span>
                  </th>
                  <th>Question</th>
                  <th>Type</th>
                  <th>Marks</th>
                  <th>Level</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Choose: ${r.prompt.slice(0, 60)}`}
                        checked={picked.has(r.id)}
                        onChange={() => toggle(r.id)}
                      />
                    </td>
                    <td>
                      {r.prompt || '(fill in the blanks)'}
                      {r.note && <span className="muted"> {r.note}</span>}
                    </td>
                    <td>{typeLabel(r.type)}</td>
                    <td>{r.marks}</td>
                    <td>{r.difficulty ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      <section className="card card-body stack-sm">
        <h2>Where should they go?</h2>
        <div className="grid-2">
          <label>
            Section
            <select value={section} onChange={(e) => setSection(e.target.value)}>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.heading}
                </option>
              ))}
              <option value="__new">A new section…</option>
            </select>
          </label>
          {section === '__new' && (
            <label>
              New section heading
              <input
                value={heading}
                maxLength={300}
                onChange={(e) => setHeading(e.target.value)}
                placeholder="e.g. Section A: Multiple choice"
              />
            </label>
          )}
          <label>
            Marks for each (optional)
            <input
              type="number"
              min={0.5}
              step={0.5}
              value={marks}
              onChange={(e) => setMarks(e.target.value)}
              placeholder="Keep their own"
            />
          </label>
        </div>
        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
            {msg.text}
          </p>
        )}
        {dups.length > 0 && (
          <div role="alert" className="alert">
            <p>Some of these read like questions already in the bank or in this paper:</p>
            <ul>
              {dups.map((d) => (
                <li key={d.prompt}>
                  “{d.prompt.slice(0, 90)}” is like{' '}
                  {[...d.paper, ...d.bank]
                    .slice(0, 2)
                    .map((x) => `“${x.prompt.slice(0, 70)}” (${Math.round(x.score * 100)}%)`)
                    .join(' and ')}
                </li>
              ))}
            </ul>
            <p className="muted">
              They were added anyway. Remove any you do not want from the paper.
            </p>
          </div>
        )}
        <div className="row">
          <button type="button" className="btn" disabled={!ready} onClick={add}>
            {busy ? 'Adding…' : `Add ${picked.size || ''} to the paper`}
          </button>
          <a className="btn secondary" href={paperHref}>
            Back to the paper
          </a>
        </div>
      </section>
    </div>
  );
}
