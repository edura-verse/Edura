'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { QuestionInput, type SQuestion } from '../../question-input';

export interface TakeData {
  quiz: { id: string; title: string; instructions: string | null };
  attempt: { id: string; dueAt: string | null };
  serverNow: string;
  questions: SQuestion[];
  answers: Record<string, unknown>;
}

const blank = (v: unknown): boolean => {
  if (v === undefined || v === null) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.values(v as object).every(blank);
  return false;
};

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Answers are saved a moment after each change, so a closed tab or a dropped connection loses
 * almost nothing. The time left comes from the server's clock (offset measured once), and the
 * server, not this timer, decides when time is up.
 */
export function Taker({ data }: { data: TakeData }) {
  const router = useRouter();
  const [answers, setAnswers] = useState<Record<string, unknown>>(data.answers);
  const answersRef = useRef(answers);
  const dirty = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [saving, setSaving] = useState<'saved' | 'saving' | 'error'>('saved');
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  const offset = useMemo(() => Date.parse(data.serverNow) - Date.now(), [data.serverNow]);
  const due = data.attempt.dueAt ? Date.parse(data.attempt.dueAt) : null;
  const [left, setLeft] = useState<number | null>(
    due === null ? null : due - (Date.now() + offset),
  );

  const path = `/quizzes/my-attempts/${data.attempt.id}`;

  const save = useCallback(async (): Promise<boolean> => {
    if (!dirty.current.size) return true;
    const keys = [...dirty.current];
    dirty.current = new Set();
    setSaving('saving');
    const body = Object.fromEntries(
      keys.map((k) => [k, blank(answersRef.current[k]) ? null : answersRef.current[k]]),
    );
    const { ok, data: res } = await send('PUT', `${path}/answers`, { answers: body });
    if (ok) {
      setSaving(dirty.current.size ? 'saving' : 'saved');
      return true;
    }
    for (const k of keys) dirty.current.add(k); // try these again
    setSaving('error');
    if (res.code === 'QUIZ_ATTEMPT_CLOSED') router.refresh();
    else setError(messageFor(res.code));
    return false;
  }, [path, router]);

  function change(id: string, value: unknown) {
    answersRef.current = { ...answersRef.current, [id]: value };
    setAnswers(answersRef.current);
    dirty.current.add(id);
    setSaving('saving');
    setError(null);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 1200);
  }

  const submit = useCallback(async () => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    if (timer.current) clearTimeout(timer.current);
    await save();
    const { ok, data: res } = await send('POST', `${path}/submit`);
    if (ok) {
      router.refresh();
      return;
    }
    submitting.current = false;
    setBusy(false);
    setAsking(false);
    setError(messageFor(res.code));
  }, [path, router, save]);

  // The countdown. Reaching zero submits what the student has.
  useEffect(() => {
    if (due === null) return;
    const tick = () => {
      const ms = due - (Date.now() + offset);
      setLeft(ms);
      if (ms <= 0) void submit();
    };
    const id = setInterval(tick, 1000);
    tick();
    return () => clearInterval(id);
  }, [due, offset, submit]);

  // Warn before leaving with unsaved answers.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current.size) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const scorable = data.questions.filter((q) => q.type !== 'passage');
  const unanswered = scorable.filter((q) => blank(answers[q.id])).length;
  let n = 0;

  return (
    <div className="stack narrow-page">
      <div className="quiz-bar" role="status">
        <strong>{data.quiz.title}</strong>
        <span className="row">
          <span className={saving === 'error' ? 'status warn' : 'muted'}>
            {saving === 'saving'
              ? 'Saving…'
              : saving === 'error'
                ? 'Not saved'
                : 'All answers saved'}
          </span>
          {left !== null && (
            <span className={left < 60_000 ? 'status warn quiz-clock' : 'status quiz-clock'}>
              {clock(left)} left
            </span>
          )}
        </span>
      </div>
      {data.quiz.instructions && (
        <p className="quiz-instructions card card-body">{data.quiz.instructions}</p>
      )}

      {data.questions.map((q) => {
        if (q.type === 'passage') {
          return (
            <section key={q.id} className="card quiz-q">
              <div className="card-body stack-sm">
                <h2>{q.prompt}</h2>
                <QuestionInput q={q} value={undefined} onChange={() => {}} />
              </div>
            </section>
          );
        }
        n += 1;
        return (
          <section key={q.id} className={q.parentId ? 'card quiz-q quiz-child' : 'card quiz-q'}>
            <div className="card-body stack-sm">
              <header className="quiz-qhead">
                <strong>Question {n}</strong>
                <span className="muted">
                  {q.points} mark{q.points === 1 ? '' : 's'}
                </span>
              </header>
              <p className="quiz-prompt">{q.prompt}</p>
              <QuestionInput q={q} value={answers[q.id]} onChange={(v) => change(q.id, v)} />
            </div>
          </section>
        );
      })}

      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="toolbar foot card">
        {asking ? (
          <div className="row">
            <span>
              {unanswered
                ? `${unanswered} question${unanswered === 1 ? ' is' : 's are'} still unanswered. `
                : ''}
              Submit your answers? You cannot change them afterwards.
            </span>
            <button type="button" className="btn small" onClick={submit} disabled={busy}>
              {busy ? 'Submitting…' : 'Yes, submit'}
            </button>
            <button
              type="button"
              className="btn secondary small"
              onClick={() => setAsking(false)}
              disabled={busy}
            >
              Keep working
            </button>
          </div>
        ) : (
          <>
            <span className="muted">
              {scorable.length - unanswered} of {scorable.length} answered
            </span>
            <button type="button" className="btn" onClick={() => setAsking(true)} disabled={busy}>
              Submit quiz
            </button>
          </>
        )}
      </div>
    </div>
  );
}
