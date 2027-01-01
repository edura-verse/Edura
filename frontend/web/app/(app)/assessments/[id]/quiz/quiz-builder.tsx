'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { toZonedInput, zonedToIso } from '../../../../../lib/format';
import { type QType, TYPES, typeLabel } from '../../../../../lib/quiz';
import { DateTimeInput } from '../../../../date-time-input';
import type { QuizDraft } from '../../../ai/quiz-draft';
import { type FileRef, Media } from '../../../media';
import { QuestionInput, type SQuestion } from '../../../quizzes/question-input';
import { UploadField } from '../../../upload-field';
import { type Body, BodyEditor, cleanBody, defaultBody, newId } from './question-editor';

interface ServerQuestion {
  id: string;
  parentId: string | null;
  type: QType;
  prompt: string;
  body: Body;
  points: number;
  explanation: string | null;
  mediaFileId: string | null;
  mediaKind: string | null;
  skill: string | null;
}
export interface QuizData {
  assessment: { id: string; title: string; kind: string; totalMarks: number; published: boolean };
  quiz: {
    id: string;
    status: 'draft' | 'live' | 'closed';
    instructions: string | null;
    opensAt: string | null;
    closesAt: string | null;
    durationMinutes: number | null;
    maxAttempts: number;
    shuffleQuestions: boolean;
    shuffleOptions: boolean;
    scoring: 'highest' | 'latest' | 'first';
    showAnswers: boolean;
    assigneeIds: string[];
    attempts: number;
  } | null;
  questions: ServerQuestion[];
  students: { userId: string; name: string }[];
}

interface EQ {
  ref: string;
  parentRef: string | null;
  type: QType;
  prompt: string;
  points: number;
  explanation: string;
  body: Body;
  media: FileRef | null;
  skill: string;
}

const OWN = {
  QUIZ_HAS_ATTEMPTS:
    'Students have already attempted this quiz, so its questions can no longer change.',
  ASSESSMENT_PUBLISHED: 'The results are published, so this quiz can no longer change.',
  QUIZ_NOT_A_QUIZ: 'Only an assessment of kind quiz or test can be an online quiz.',
  QUIZ_INVALID: 'The quiz is not ready to open yet.',
};

/** The server's per-field complaints as a short list a teacher can act on. */
function problems(data: { code?: string; detail?: unknown }): string[] {
  if (!Array.isArray(data.detail)) return [];
  return (data.detail as { path?: string; message?: string }[]).map((p) => {
    const m = /^questions\.(\d+)\.?(\w*)/.exec(p.path ?? '');
    const where = m ? `Question ${Number(m[1]) + 1}` : (p.path ?? 'Quiz');
    return `${where}: ${p.message ?? 'not valid'}`;
  });
}

/** The student's view of a question being edited, for the preview (nothing is sent anywhere). */
function previewView(q: EQ): SQuestion {
  const b = cleanBody(q.type, q.body);
  const view: Record<string, unknown> =
    q.type === 'matching'
      ? {
          lefts: (b.pairs ?? []).map((p) => ({ id: p.id, text: p.left })),
          rights: (b.pairs ?? []).map((p) => ({ id: p.id, text: p.right })),
        }
      : q.type === 'categorize'
        ? { buckets: b.buckets, items: (b.items ?? []).map((i) => ({ id: i.id, text: i.text })) }
        : q.type === 'numeric'
          ? { unit: b.unit ?? null }
          : q.type === 'long_answer'
            ? { maxWords: b.maxWords ?? null }
            : q.type === 'drawing'
              ? { width: b.width, height: b.height }
              : { options: b.options, items: b.items, text: b.text };
  return {
    id: q.ref,
    parentId: q.parentRef,
    type: q.type,
    prompt: q.prompt,
    points: q.points,
    media: q.media,
    view,
  };
}

export function QuizBuilder({
  data,
  draft,
  draftLost = false,
}: {
  data: QuizData;
  /** Questions from an AI draft, put in the builder for the teacher to check and save. */
  draft?: QuizDraft | null;
  draftLost?: boolean;
}) {
  const router = useRouter();
  const { assessment: a, quiz } = data;
  const locked = Boolean(quiz && quiz.attempts > 0) || a.published;

  const [s, setS] = useState({
    instructions: quiz?.instructions ?? '',
    opensAt: toZonedInput(quiz?.opensAt ?? null),
    closesAt: toZonedInput(quiz?.closesAt ?? null),
    durationMinutes: quiz?.durationMinutes ? String(quiz.durationMinutes) : '',
    maxAttempts: String(quiz?.maxAttempts ?? 1),
    shuffleQuestions: quiz?.shuffleQuestions ?? false,
    shuffleOptions: quiz?.shuffleOptions ?? false,
    scoring: quiz?.scoring ?? 'highest',
    showAnswers: quiz?.showAnswers ?? false,
    studentIds: quiz?.assigneeIds ?? [],
  });
  const [qs, setQs] = useState<EQ[]>(() => {
    if (!data.questions.length && draft)
      return draft.questions.map((q) => ({
        ...q,
        ref: newId('q'),
        parentRef: null,
        explanation: '',
        media: null,
      }));
    return data.questions.map((q) => ({
      ref: q.id,
      parentRef: q.parentId,
      type: q.type,
      prompt: q.prompt,
      points: q.points,
      explanation: q.explanation ?? '',
      body: q.body,
      media: q.mediaFileId ? { id: q.mediaFileId, kind: q.mediaKind } : null,
      skill: q.skill ?? '',
    }));
  });
  const [adding, setAdding] = useState<QType>('mcq');
  const [note, setNote] = useState<{ ok: boolean; text: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [previewAnswers, setPreviewAnswers] = useState<Record<string, unknown>>({});
  const [bank, setBank] = useState<
    | {
        id: string;
        type: QType;
        prompt: string;
        body: Body;
        points: number;
        explanation: string | null;
        mediaFileId: string | null;
        mediaKind: string | null;
        skill: string | null;
        mine: boolean;
      }[]
    | null
  >(null);

  const patch = (ref: string, p: Partial<EQ>) =>
    setQs((all) => all.map((q) => (q.ref === ref ? { ...q, ...p } : q)));
  const move = (at: number, by: number) =>
    setQs((all) => {
      const to = at + by;
      if (to < 0 || to >= all.length) return all;
      const next = [...all];
      [next[at], next[to]] = [next[to] as EQ, next[at] as EQ];
      return next;
    });
  const remove = (ref: string) =>
    setQs((all) =>
      all
        .filter((q) => q.ref !== ref)
        .map((q) => (q.parentRef === ref ? { ...q, parentRef: null } : q)),
    );

  async function run(
    fn: () => Promise<{ ok: boolean; data: Record<string, unknown> & { code?: string } }>,
    done: string,
  ) {
    setBusy(true);
    setNote(null);
    const r = await fn();
    setBusy(false);
    if (r.ok) {
      setNote({ ok: true, text: [done] });
      router.refresh();
    } else {
      const list = problems(r.data);
      setNote({ ok: false, text: list.length ? list : [messageFor(r.data.code, OWN)] });
    }
    return r.ok;
  }

  const saveSettings = () =>
    run(
      () =>
        send('PUT', `/quizzes/by-assessment/${a.id}/settings`, {
          instructions: s.instructions.trim() || null,
          opensAt: s.opensAt ? zonedToIso(s.opensAt) : null,
          closesAt: s.closesAt ? zonedToIso(s.closesAt) : null,
          durationMinutes: s.durationMinutes ? Number(s.durationMinutes) : null,
          maxAttempts: Number(s.maxAttempts) || 1,
          shuffleQuestions: s.shuffleQuestions,
          shuffleOptions: s.shuffleOptions,
          scoring: s.scoring,
          showAnswers: s.showAnswers,
          studentIds: s.studentIds,
        }),
      'Settings saved.',
    );

  const saveQuestions = () =>
    run(
      () =>
        send('PUT', `/quizzes/by-assessment/${a.id}/questions`, {
          questions: qs.map((q) => ({
            ref: q.ref,
            parentRef: q.parentRef,
            type: q.type,
            prompt: q.prompt,
            body: cleanBody(q.type, q.body),
            points: q.type === 'passage' ? 0 : q.points,
            explanation: q.explanation.trim() || null,
            mediaFileId: q.media?.id ?? null,
            skill: q.skill.trim() || null,
          })),
        }),
      'Questions saved.',
    );

  async function openBank() {
    if (bank) return setBank(null);
    try {
      const res = await fetch('/api/quizzes/bank', { credentials: 'same-origin' });
      setBank(res.ok ? await res.json() : []);
    } catch {
      setBank([]);
    }
  }

  const total = qs.reduce((n, q) => n + (q.type === 'passage' ? 0 : q.points), 0);
  const passages = qs.filter((q) => q.type === 'passage');
  let n = 0;

  return (
    <div className="stack quiz-form">
      {draft && data.questions.length === 0 && (
        <p role="status" className="notice-ok">
          {draft.questions.length} questions from your AI draft are below, not saved yet. Check
          them, create the quiz, then save the questions.
        </p>
      )}
      {draftLost && (
        <p role="alert" className="alert">
          The AI draft could not be opened. Open it again from Saved Generations.
        </p>
      )}
      <section className="card">
        <div className="card-body stack-sm">
          <div className="row quiz-status">
            <span className={quiz?.status === 'live' ? 'status ok' : 'status warn'}>
              {!quiz
                ? 'Not set up'
                : quiz.status === 'draft'
                  ? 'Draft'
                  : quiz.status === 'live'
                    ? 'Open to students'
                    : 'Closed'}
            </span>
            {quiz && (
              <span className="muted">
                {quiz.attempts} attempt{quiz.attempts === 1 ? '' : 's'} so far
              </span>
            )}
            <span className="muted">Total {total} marks</span>
          </div>
          {locked && (
            <p className="hint">
              {a.published
                ? 'Results are published, so nothing can change.'
                : 'Students have started this quiz, so its questions are locked. Settings such as the closing time can still change.'}
            </p>
          )}
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <h2>1. Settings</h2>
        </header>
        <div className="card-body stack">
          <label>
            Instructions for students
            <textarea
              rows={3}
              maxLength={4000}
              disabled={a.published}
              value={s.instructions}
              onChange={(e) => setS({ ...s, instructions: e.target.value })}
            />
          </label>
          <div className="grid-2">
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the picker inside is the control */}
            <label>
              Opens (optional)
              <DateTimeInput
                disabled={a.published}
                value={s.opensAt}
                onChange={(opensAt) => setS((old) => ({ ...old, opensAt }))}
              />
            </label>
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the picker inside is the control */}
            <label>
              Closes (optional)
              <DateTimeInput
                disabled={a.published}
                value={s.closesAt}
                onChange={(closesAt) => setS((old) => ({ ...old, closesAt }))}
              />
            </label>
            <label>
              Time limit in minutes (optional)
              <input
                type="number"
                min={1}
                max={600}
                disabled={a.published}
                value={s.durationMinutes}
                onChange={(e) => setS({ ...s, durationMinutes: e.target.value })}
              />
            </label>
            <label>
              Attempts allowed
              <input
                type="number"
                min={1}
                max={20}
                disabled={a.published}
                value={s.maxAttempts}
                onChange={(e) => setS({ ...s, maxAttempts: e.target.value })}
              />
            </label>
            <label>
              Which attempt counts
              <select
                disabled={a.published}
                value={s.scoring}
                onChange={(e) => setS({ ...s, scoring: e.target.value as typeof s.scoring })}
              >
                <option value="highest">The highest score</option>
                <option value="latest">The latest attempt</option>
                <option value="first">The first attempt</option>
              </select>
            </label>
          </div>
          <div className="stack-sm">
            <label className="check">
              <input
                className="switch"
                type="checkbox"
                disabled={a.published}
                checked={s.shuffleQuestions}
                onChange={(e) => setS({ ...s, shuffleQuestions: e.target.checked })}
              />
              Shuffle the order of questions for each student
            </label>
            <label className="check">
              <input
                className="switch"
                type="checkbox"
                disabled={a.published}
                checked={s.shuffleOptions}
                onChange={(e) => setS({ ...s, shuffleOptions: e.target.checked })}
              />
              Shuffle answer choices for each student
            </label>
            <label className="check">
              <input
                className="switch"
                type="checkbox"
                disabled={a.published}
                checked={s.showAnswers}
                onChange={(e) => setS({ ...s, showAnswers: e.target.checked })}
              />
              Show correct answers to students after you publish results
            </label>
          </div>
          <fieldset className="stack-sm" disabled={a.published}>
            <legend>Who can take it</legend>
            <p className="hint">
              {s.studentIds.length
                ? `Only the ${s.studentIds.length} chosen student${s.studentIds.length === 1 ? '' : 's'}.`
                : 'Every student in the course. Tick names to limit it.'}
            </p>
            <div className="checklist">
              {data.students.map((st) => (
                <label key={st.userId} className="check">
                  <input
                    type="checkbox"
                    checked={s.studentIds.includes(st.userId)}
                    onChange={(e) =>
                      setS({
                        ...s,
                        studentIds: e.target.checked
                          ? [...s.studentIds, st.userId]
                          : s.studentIds.filter((x) => x !== st.userId),
                      })
                    }
                  />
                  {st.name}
                </label>
              ))}
              {data.students.length === 0 && (
                <p className="empty-state">No students in this course yet.</p>
              )}
            </div>
          </fieldset>
          <div className="row">
            <button
              type="button"
              className="btn"
              onClick={saveSettings}
              disabled={busy || a.published}
            >
              {quiz ? 'Save settings' : 'Create quiz'}
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <h2>2. Questions</h2>
        </header>
        <div className="card-body stack">
          {!quiz && <p className="muted">Create the quiz above first, then add questions.</p>}
          {qs.map((q, at) => {
            const isPassage = q.type === 'passage';
            if (!isPassage) n += 1;
            const above = passages.filter((p) => qs.indexOf(p) < at);
            return (
              <article key={q.ref} className={q.parentRef ? 'qe qe-child' : 'qe'}>
                <header className="qe-head">
                  <strong>{isPassage ? 'Passage' : `Question ${n}`}</strong>
                  <span className="muted">{typeLabel(q.type)}</span>
                  <span className="row">
                    <button
                      type="button"
                      className="btn secondary small"
                      aria-label="Move up"
                      disabled={locked || at === 0}
                      onClick={() => move(at, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn secondary small"
                      aria-label="Move down"
                      disabled={locked || at === qs.length - 1}
                      onClick={() => move(at, 1)}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="btn secondary small"
                      disabled={locked}
                      onClick={() => remove(q.ref)}
                    >
                      Delete
                    </button>
                  </span>
                </header>
                <label>
                  {isPassage ? 'Heading' : 'Question'}
                  <textarea
                    rows={isPassage ? 1 : 2}
                    maxLength={4000}
                    disabled={locked}
                    value={q.prompt}
                    onChange={(e) => patch(q.ref, { prompt: e.target.value })}
                  />
                </label>
                <BodyEditor
                  qid={q.ref}
                  type={q.type}
                  body={q.body}
                  disabled={locked}
                  onChange={(body) => patch(q.ref, { body })}
                />
                {!isPassage && !locked && (
                  <div className="stack-sm">
                    <strong>Picture or sound (optional)</strong>
                    <UploadField
                      kind={q.type === 'drawing' ? 'image' : 'any'}
                      label={
                        q.type === 'drawing'
                          ? 'Add an image to draw on'
                          : 'Add an image or audio clip'
                      }
                      value={q.media}
                      onChange={(media) => patch(q.ref, { media })}
                    />
                  </div>
                )}
                {!isPassage && locked && q.media && <Media file={q.media} />}
                {!isPassage && (
                  <div className="grid-2">
                    <label>
                      Marks
                      <input
                        type="number"
                        min={1}
                        max={100}
                        disabled={locked}
                        value={q.points}
                        onChange={(e) => patch(q.ref, { points: Number(e.target.value) })}
                      />
                    </label>
                    <label>
                      Part of passage
                      <select
                        disabled={locked}
                        value={q.parentRef ?? ''}
                        onChange={(e) => patch(q.ref, { parentRef: e.target.value || null })}
                      >
                        <option value="">None</option>
                        {above.map((p) => (
                          <option key={p.ref} value={p.ref}>
                            {p.prompt || 'Untitled passage'}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="span-2">
                      Skill this question practises (optional, e.g. “fractions”)
                      <input
                        type="text"
                        maxLength={60}
                        disabled={locked}
                        value={q.skill}
                        onChange={(e) => patch(q.ref, { skill: e.target.value })}
                      />
                    </label>
                    <label className="span-2">
                      Explanation shown with the answer (optional)
                      <input
                        type="text"
                        maxLength={2000}
                        disabled={locked}
                        value={q.explanation}
                        onChange={(e) => patch(q.ref, { explanation: e.target.value })}
                      />
                    </label>
                  </div>
                )}
                {!isPassage && (
                  <div className="row">
                    <button
                      type="button"
                      className="btn secondary small"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () =>
                            send('POST', '/quizzes/bank', {
                              type: q.type,
                              prompt: q.prompt,
                              body: cleanBody(q.type, q.body),
                              points: q.points,
                              explanation: q.explanation.trim() || null,
                              mediaFileId: q.media?.id ?? null,
                              skill: q.skill.trim() || null,
                            }),
                          'Saved to your question bank.',
                        )
                      }
                    >
                      Save to question bank
                    </button>
                  </div>
                )}
              </article>
            );
          })}

          {!locked && quiz && (
            <div className="row qe-add">
              <select
                aria-label="Type of question to add"
                value={adding}
                onChange={(e) => setAdding(e.target.value as QType)}
              >
                {TYPES.map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn secondary"
                onClick={() =>
                  setQs([
                    ...qs,
                    {
                      ref: newId('q'),
                      parentRef: null,
                      type: adding,
                      prompt: '',
                      points: adding === 'passage' ? 0 : 1,
                      explanation: '',
                      body: defaultBody(adding),
                      media: null,
                      skill: '',
                    },
                  ])
                }
              >
                Add question
              </button>
              <button type="button" className="btn secondary" onClick={openBank}>
                {bank ? 'Hide question bank' : 'Add from question bank'}
              </button>
            </div>
          )}

          {bank && !locked && (
            <div className="stack-sm">
              {bank.length === 0 && (
                <p className="muted">
                  Your question bank is empty. Use “Save to question bank” on a question.
                </p>
              )}
              {bank.map((b) => (
                <div key={b.id} className="qe-row">
                  <span>
                    <strong>{b.prompt}</strong>
                    <small className="block muted">
                      {typeLabel(b.type)} · {b.points} mark{b.points === 1 ? '' : 's'}
                    </small>
                  </span>
                  <button
                    type="button"
                    className="btn secondary small"
                    onClick={() =>
                      setQs((all) => [
                        ...all,
                        {
                          ref: newId('q'),
                          parentRef: null,
                          type: b.type,
                          prompt: b.prompt,
                          points: b.points,
                          explanation: b.explanation ?? '',
                          body: structuredClone(b.body),
                          media: b.mediaFileId ? { id: b.mediaFileId, kind: b.mediaKind } : null,
                          skill: b.skill ?? '',
                        },
                      ])
                    }
                  >
                    Add
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="row">
            <button
              type="button"
              className="btn"
              onClick={saveQuestions}
              disabled={busy || locked || !quiz}
            >
              Save questions
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={() => setPreview(!preview)}
              disabled={qs.length === 0}
            >
              {preview ? 'Hide preview' : 'Preview as a student'}
            </button>
          </div>
        </div>
      </section>

      {preview && (
        <section className="card">
          <header className="card-head">
            <h2>Student preview</h2>
            <span className="muted">Nothing here is saved or marked.</span>
          </header>
          <div className="card-body stack">
            {(() => {
              let k = 0;
              return qs.map((q) => {
                const sq = previewView(q);
                if (q.type !== 'passage') k += 1;
                return (
                  <div key={q.ref} className={q.parentRef ? 'quiz-child stack-sm' : 'stack-sm'}>
                    {q.type === 'passage' ? <h3>{q.prompt}</h3> : <strong>Question {k}</strong>}
                    {q.type !== 'passage' && <p className="quiz-prompt">{q.prompt}</p>}
                    <QuestionInput
                      q={sq}
                      value={previewAnswers[q.ref]}
                      onChange={(v) => setPreviewAnswers((all) => ({ ...all, [q.ref]: v }))}
                    />
                  </div>
                );
              });
            })()}
          </div>
        </section>
      )}

      <section className="card">
        <header className="card-head">
          <h2>3. Open it to students</h2>
        </header>
        <div className="card-body stack-sm">
          <p className="muted">
            Opening sends each student a notification. Marks stay private until you publish the
            results from the assessment page.
          </p>
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={busy || !quiz || quiz.status === 'live' || a.published || qs.length === 0}
              onClick={() =>
                run(
                  () => send('POST', `/quizzes/by-assessment/${a.id}/go-live`),
                  'The quiz is open to students.',
                )
              }
            >
              {quiz?.status === 'closed' ? 'Re-open quiz' : 'Open quiz to students'}
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={busy || quiz?.status !== 'live'}
              onClick={() =>
                run(
                  () => send('POST', `/quizzes/by-assessment/${a.id}/close`),
                  'The quiz is closed.',
                )
              }
            >
              Close quiz
            </button>
          </div>
          {quiz && qs.length > 0 && (
            <p className="hint">
              If you changed questions above, save them before opening the quiz.
            </p>
          )}
        </div>
      </section>

      {note && (
        <div role={note.ok ? 'status' : 'alert'} className={note.ok ? 'status ok' : 'alert'}>
          {note.text.length === 1 ? (
            note.text[0]
          ) : (
            <ul className="plain-list">
              {note.text.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
