'use client';

import type { ReactNode } from 'react';
import { describeSolution, pieces, typeLabel } from '../../../lib/quiz';

// os-s9: how a finished generation reads, one layout per kind. Used on the generation page and on
// the print page (no rewrite buttons there).

export interface Rewrite {
  busy: string | null;
  run: (partId: string) => void;
}
type O = Record<string, any>; // biome-ignore lint/suspicious/noExplicitAny: stored JSON, checked by the server

const Items = ({ title, items }: { title: string; items?: string[] }) =>
  items?.length ? (
    <section>
      <h3>{title}</h3>
      <ul>
        {items.map((x, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a static list of text
          <li key={i}>{x}</li>
        ))}
      </ul>
    </section>
  ) : null;

function Rewrite({ id, rw, label }: { id: string; rw?: Rewrite; label: string }) {
  if (!rw) return null;
  return (
    <button
      type="button"
      className="btn small secondary no-print"
      disabled={rw.busy !== null}
      onClick={() => rw.run(id)}
    >
      {rw.busy === id ? 'Rewriting…' : label}
    </button>
  );
}

function Lesson({ o, rw }: { o: O; rw?: Rewrite }) {
  return (
    <>
      {o.durationMinutes ? <p className="muted">{o.durationMinutes} minutes</p> : null}
      <Items title="Learning objectives" items={o.objectives} />
      <Items title="Materials" items={o.materials} />
      {(o.sections as O[]).map((s, i) => (
        <section key={s.id}>
          <h3>
            {i + 1}. {s.heading}
            {s.minutes ? <span className="muted"> ({s.minutes} min)</span> : null}
          </h3>
          <ol>
            {(s.steps as string[]).map((t, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a static list of text
              <li key={j}>{t}</li>
            ))}
          </ol>
          {s.teacherNotes ? <p className="muted">Teacher notes: {s.teacherNotes}</p> : null}
          <Rewrite id={s.id} rw={rw} label="Rewrite this section" />
        </section>
      ))}
      <Items title="Checking understanding" items={o.assessment} />
      {o.homework ? (
        <section>
          <h3>Homework</h3>
          <p>{o.homework}</p>
        </section>
      ) : null}
      <Items title="Support for learners who need it" items={o.differentiation?.support} />
      <Items title="Extension for fast learners" items={o.differentiation?.extension} />
    </>
  );
}

function Questions({ o, rw, showKey = true }: { o: O; rw?: Rewrite; showKey?: boolean }) {
  return (
    <>
      {o.instructions ? <p>{o.instructions}</p> : null}
      {(o.warnings as string[] | undefined)?.map((w) => (
        <p key={w} className="alert">
          {w}
        </p>
      ))}
      <ol className="ai-questions">
        {(o.questions as O[]).map((q) => {
          const p = pieces(q.type, q.body);
          return (
            <li key={q.id}>
              <p>
                {q.type === 'fill_blank'
                  ? String(q.body?.text ?? '').replace(/\{\{[A-Za-z0-9_]{1,20}\}\}/g, '________')
                  : q.prompt}{' '}
                <span className="muted">
                  [{q.marks} mark{q.marks === 1 ? '' : 's'}
                  {q.difficulty ? `, ${q.difficulty}` : ''}] {typeLabel(q.type)}
                </span>
              </p>
              {q.type === 'fill_blank' && q.prompt ? <p className="muted">{q.prompt}</p> : null}
              {q.type === 'mcq' && (
                <ol className="paper-options">
                  {(p.options ?? []).map((x, i) => (
                    <li key={x.id}>
                      ({String.fromCharCode(97 + i)}) {x.text}
                    </li>
                  ))}
                </ol>
              )}
              {q.type === 'matching' && (
                <ul>
                  {(p.lefts ?? []).map((x, i) => (
                    <li key={x.id}>
                      {x.text} &harr; {p.rights?.[i]?.text}
                    </li>
                  ))}
                </ul>
              )}
              {showKey && (
                <p className="muted">
                  Answer: <strong>{describeSolution(q.type, q.body)}</strong>
                </p>
              )}
              <Rewrite id={q.id} rw={rw} label="Rewrite this question" />
            </li>
          );
        })}
      </ol>
    </>
  );
}

function Explanation({ o }: { o: O }) {
  return (
    <>
      <p>{o.summary}</p>
      <Items title="Key points" items={o.keyPoints} />
      {(o.steps as O[] | undefined)?.length ? (
        <section>
          <h3>Step by step</h3>
          <ol>
            {(o.steps as O[]).map((s) => (
              <li key={s.heading}>
                <strong>{s.heading}.</strong> {s.text}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      <Items title="Examples" items={o.examples} />
      <Items title="Common mistakes" items={o.commonMistakes} />
      <Items title="Questions to check understanding" items={o.checkQuestions} />
    </>
  );
}

function Revision({ o }: { o: O }) {
  return (
    <>
      {(o.days as O[]).map((d) => (
        <section key={d.day}>
          <h3>
            Day {d.day}: {d.focus} <span className="muted">({d.minutes} min)</span>
          </h3>
          <ul>
            {(d.tasks as string[]).map((t, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a static list of text
              <li key={i}>{t}</li>
            ))}
          </ul>
        </section>
      ))}
      <Items title="Tips" items={o.tips} />
    </>
  );
}

function Activities({ o }: { o: O }) {
  return (
    <>
      {(o.activities as O[]).map((a, i) => (
        <section key={a.id ?? i}>
          <h3>
            {a.name}{' '}
            <span className="muted">
              ({a.minutes} min, {a.grouping})
            </span>
          </h3>
          {a.materials?.length ? (
            <p className="muted">Materials: {a.materials.join(', ')}</p>
          ) : null}
          <ol>
            {(a.steps as string[]).map((t, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a static list of text
              <li key={j}>{t}</li>
            ))}
          </ol>
          {a.outcome ? <p>Outcome: {a.outcome}</p> : null}
        </section>
      ))}
    </>
  );
}

function Outcomes({ o }: { o: O }) {
  return (
    <>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Objective</th>
              <th>Activities</th>
              <th>Evidence</th>
            </tr>
          </thead>
          <tbody>
            {(o.rows as O[]).map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a static table
              <tr key={i}>
                <td>{r.objective}</td>
                <td>{(r.activities as string[]).join('; ')}</td>
                <td>{r.evidence}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Items title="Gaps" items={o.gaps} />
    </>
  );
}

/** `withKey`: show the answer under each question (a student copy hides it). */
export function OutputView({
  kind,
  output,
  rewrite,
  withKey = true,
}: {
  kind: string;
  output: unknown;
  rewrite?: Rewrite;
  withKey?: boolean;
}): ReactNode {
  const o = (output ?? {}) as O;
  return (
    <article className="ai-doc stack-sm">
      <h2>{o.title}</h2>
      {kind === 'lesson_plan' && <Lesson o={o} rw={rewrite} />}
      {(kind === 'worksheet' || kind === 'exam_questions') && (
        <Questions o={o} rw={rewrite} showKey={withKey} />
      )}
      {kind === 'explanation' && <Explanation o={o} />}
      {kind === 'revision_plan' && <Revision o={o} />}
      {kind === 'activities' && <Activities o={o} />}
      {kind === 'outcome_map' && <Outcomes o={o} />}
    </article>
  );
}
