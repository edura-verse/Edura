'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../../lib/client';
import { describeAnswer, describeSolution, pieces, STATUS_LABEL } from '../../../../../../lib/quiz';
import { Media } from '../../../../media';
import { DrawingCanvas, type Stroke } from '../../../../quizzes/drawing-canvas';

export interface Review {
  attempt: {
    id: string;
    attemptNo: number;
    status: string;
    score: number | null;
    pendingManual: number;
    feedback: string | null;
    submitReason: string | null;
  };
  student: { id: string; name: string };
  assessment: { id: string; title: string; published: boolean; totalMarks: number };
  questions: {
    id: string;
    parentId: string | null;
    type: string;
    prompt: string;
    body: unknown;
    points: number;
    explanation: string | null;
    mediaFileId?: string | null;
    mediaKind?: string | null;
    answer: unknown;
    awarded: number | null;
    autoMarked: boolean;
    feedback: string | null;
  }[];
}

const OWN = {
  ASSESSMENT_PUBLISHED: 'The results are published, so marks can no longer change.',
  QUIZ_ATTEMPTS_OPEN: 'The student is still taking the quiz. Marking opens once they submit.',
};

/**
 * The marking screen. Automatic marks are already filled in; changing one, or marking a long
 * answer, overrides it. Only the entries the teacher touched are sent.
 */
export function MarkForm({ review, canMark }: { review: Review; canMark: boolean }) {
  const router = useRouter();
  const { attempt: at, assessment } = review;
  const editable = canMark && !assessment.published && at.status !== 'in_progress';
  const [pts, setPts] = useState<Record<string, string>>(
    Object.fromEntries(
      review.questions.map((q) => [q.id, q.awarded === null ? '' : String(q.awarded)]),
    ),
  );
  const [fb, setFb] = useState<Record<string, string>>(
    Object.fromEntries(review.questions.map((q) => [q.id, q.feedback ?? ''])),
  );
  const [overall, setOverall] = useState(at.feedback ?? '');
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const marks = review.questions
      .filter((q) => q.type !== 'passage')
      .filter((q) => {
        const was = q.awarded === null ? '' : String(q.awarded);
        return pts[q.id] !== '' && (pts[q.id] !== was || (fb[q.id] ?? '') !== (q.feedback ?? ''));
      })
      .map((q) => ({
        questionId: q.id,
        points: Number(pts[q.id]),
        feedback: fb[q.id]?.trim() || null,
      }));
    setBusy(true);
    setNote(null);
    const { ok, data } = await send('PUT', `/quizzes/attempts/${at.id}/marks`, {
      marks,
      feedback: overall.trim() || null,
    });
    setBusy(false);
    if (ok) {
      setNote({ ok: true, text: 'Marks saved.' });
      router.refresh();
    } else {
      setNote({ ok: false, text: messageFor(data.code, OWN) });
    }
  }

  const [label, tone] = STATUS_LABEL[at.status] ?? [at.status, ''];
  let n = 0;
  return (
    <div className="stack quiz-form">
      <section className="card">
        <div className="card-body row quiz-status">
          <span className={`status ${tone}`}>{label}</span>
          <strong>
            {at.score ?? 0} / {assessment.totalMarks}
          </strong>
          {at.pendingManual > 0 && (
            <span className="muted">{at.pendingManual} still need your marks</span>
          )}
          {at.submitReason === 'timeout' && <span className="muted">Ended by the clock</span>}
          {assessment.published && <span className="muted">Published. Marks are final.</span>}
        </div>
      </section>

      {review.questions.map((q) => {
        if (q.type === 'passage') {
          return (
            <section key={q.id} className="card quiz-q">
              <div className="card-body stack-sm">
                <h2>{q.prompt}</h2>
                <p className="quiz-passage">{String((q.body as { text?: string }).text ?? '')}</p>
              </div>
            </section>
          );
        }
        n += 1;
        const waiting = q.awarded === null;
        return (
          <section key={q.id} className={q.parentId ? 'card quiz-q quiz-child' : 'card quiz-q'}>
            <div className="card-body stack-sm">
              <header className="quiz-qhead">
                <strong>Question {n}</strong>
                <span className={waiting ? 'status warn' : 'status'}>
                  {waiting
                    ? 'Needs your marks'
                    : q.autoMarked
                      ? 'Marked automatically'
                      : 'Marked by you'}
                </span>
              </header>
              <p className="quiz-prompt">{q.prompt}</p>
              {q.mediaFileId && q.type !== 'drawing' && (
                <Media file={{ id: q.mediaFileId, kind: q.mediaKind ?? null }} />
              )}
              {q.type === 'drawing' && (
                <DrawingCanvas
                  width={Number((q.body as { width?: number }).width ?? 600)}
                  height={Number((q.body as { height?: number }).height ?? 400)}
                  strokes={((q.answer as { strokes?: Stroke[] } | null)?.strokes ?? []) as Stroke[]}
                  background={q.mediaKind === 'image' ? q.mediaFileId : null}
                  readOnly
                />
              )}
              <dl className="kv">
                <dt>Student's answer</dt>
                <dd className="quiz-given">
                  {describeAnswer(q.type, pieces(q.type, q.body), q.answer)}
                </dd>
                <dt>Correct answer</dt>
                <dd>{describeSolution(q.type, q.body)}</dd>
              </dl>
              <div className="grid-2">
                <label>
                  Marks (out of {q.points})
                  <input
                    type="number"
                    className="num"
                    min={0}
                    max={q.points}
                    step={0.5}
                    inputMode="decimal"
                    disabled={!editable}
                    value={pts[q.id] ?? ''}
                    onChange={(e) => setPts({ ...pts, [q.id]: e.target.value })}
                  />
                </label>
                <label>
                  Comment for the student (optional)
                  <input
                    type="text"
                    maxLength={2000}
                    disabled={!editable}
                    value={fb[q.id] ?? ''}
                    onChange={(e) => setFb({ ...fb, [q.id]: e.target.value })}
                  />
                </label>
              </div>
            </div>
          </section>
        );
      })}

      {editable && (
        <section className="card">
          <div className="card-body stack-sm">
            <label>
              Overall comment for the student (optional)
              <textarea
                rows={2}
                maxLength={4000}
                value={overall}
                onChange={(e) => setOverall(e.target.value)}
              />
            </label>
            <div className="row">
              <button type="button" className="btn" onClick={save} disabled={busy}>
                {busy ? 'Saving…' : 'Save marks'}
              </button>
              {note && (
                <span
                  role={note.ok ? 'status' : 'alert'}
                  className={note.ok ? 'status ok' : 'alert inline-alert'}
                >
                  {note.text}
                </span>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
