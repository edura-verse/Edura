'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../lib/client';
import { AutoRefresh } from '../auto-refresh';
import { AiBanner, type Generation, isQuestionKind, StatusPill } from './ai-bits';
import { OutputEditor } from './output-editor';
import { OutputView } from './output-view';

// os-s9: one generation: waiting, failed, or ready to read, edit, rewrite, save to the bank, print.

export function GenerationPanel({
  g,
  removed,
  canQuiz = false,
}: {
  g: Generation;
  removed: number;
  /** May make assessments, and the plan has online quizzes. */
  canQuiz?: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const paper = g.inputs?.paper;
  const questions = isQuestionKind(g.kind);
  const printable = questions || g.kind === 'lesson_plan';

  async function call(what: string, method: 'POST' | 'DELETE', path: string, body?: unknown) {
    setBusy(what);
    setMsg(null);
    const res = await send(method, `/ai-tools/generations/${g.id}${path}`, body);
    setBusy(null);
    if (!res.ok) {
      setMsg({ ok: false, text: messageFor(res.data) });
      return null;
    }
    return res.data;
  }

  const head = (
    <p>
      <StatusPill status={g.status} /> <span className="muted">{g.kindLabel}</span>
    </p>
  );

  if (g.status === 'queued' || g.status === 'running')
    return (
      <div className="stack">
        <AutoRefresh seconds={3} />
        <section className="card card-body" role="status">
          {head}
          <p>
            Your draft is being written. This page updates by itself; you can also leave and come
            back from Saved Generations.
          </p>
        </section>
      </div>
    );

  if (g.status === 'failed')
    return (
      <div className="stack">
        <section className="card card-body stack-sm">
          {head}
          <p role="alert" className="alert">
            {messageFor(g.errorCode ?? undefined)}
          </p>
          <p className="muted">
            Nothing from this run was saved or shown, so there is nothing to check.
          </p>
          {msg && (
            <p role="alert" className="alert">
              {msg.text}
            </p>
          )}
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={busy !== null}
              onClick={async () => {
                if (await call('retry', 'POST', '/retry', {})) router.refresh();
              }}
            >
              {busy === 'retry' ? 'Starting…' : 'Try again'}
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={busy !== null}
              onClick={async () => {
                if (await call('archive', 'DELETE', '')) router.replace('/ai/generations');
              }}
            >
              Delete
            </button>
          </div>
        </section>
      </div>
    );

  if (editing)
    return (
      <OutputEditor
        id={g.id}
        kind={g.kind}
        title={g.title}
        output={g.output}
        onDone={() => {
          setEditing(false);
          router.refresh();
        }}
      />
    );

  const rewrite =
    g.kind === 'lesson_plan' || questions
      ? {
          busy: busy?.startsWith('part:') ? busy.slice(5) : null,
          run: async (part: string) => {
            if (await call(`part:${part}`, 'POST', '/regenerate', { part })) router.refresh();
          },
        }
      : undefined;

  return (
    <div className="stack">
      <AiBanner />
      {removed > 0 && (
        <p className="notice-ok" role="status">
          {removed} {removed === 1 ? 'item' : 'items'} in your inputs (a phone number, an email
          address or a name) {removed === 1 ? 'was' : 'were'} removed before anything was sent.
        </p>
      )}
      <div className="row no-print">
        {head}
        {g.kind === 'quiz' && canQuiz && (
          <Link className="btn small" href={`/assessments/new?generation=${g.id}`}>
            Create online quiz
          </Link>
        )}
        <button type="button" className="btn small" onClick={() => setEditing(true)}>
          Edit
        </button>
        {printable && (
          <Link className="btn small secondary" href={`/ai/generations/${g.id}/print`}>
            Print
          </Link>
        )}
        {questions && (
          <Link className="btn small secondary" href={`/ai/generations/${g.id}/print?key=1`}>
            Print answer key
          </Link>
        )}
        {questions && (
          <button
            type="button"
            className="btn small secondary"
            disabled={busy !== null}
            onClick={async () => {
              const r = (await call('bank', 'POST', '/save-to-bank', {})) as {
                saved: number;
                skipped: unknown[];
              } | null;
              if (r)
                setMsg({
                  ok: true,
                  text: `${r.saved} saved to the question bank${r.skipped.length ? `; ${r.skipped.length} left out because the bank has a very similar question` : ''}.`,
                });
            }}
          >
            {busy === 'bank' ? 'Saving…' : 'Save to question bank'}
          </button>
        )}
        {paper && (
          <Link
            className="btn small"
            href={`/results/papers/${paper.examId}/${paper.subjectId}/add?generation=${g.id}`}
          >
            Add to the exam paper
          </Link>
        )}
        <button
          type="button"
          className="btn small secondary danger-text"
          disabled={busy !== null}
          onClick={async () => {
            if (!window.confirm('Delete this generation from your Saved Generations?')) return;
            if (await call('archive', 'DELETE', '')) router.replace('/ai/generations');
          }}
        >
          Delete
        </button>
      </div>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <section className="card card-body">
        <OutputView kind={g.kind} output={g.output} rewrite={rewrite} />
      </section>
    </div>
  );
}
